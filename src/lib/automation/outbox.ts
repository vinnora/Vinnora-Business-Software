/**
 * Messages that go out because of a change: email, WhatsApp, SMS and webhooks. They are written in the
 * same transaction as the change, so a change that is undone sends nothing and a saved one never loses
 * its message. They are sent right after the save; the scheduled job tries again what failed. Server-only.
 */
import { and, asc, desc, eq, isNotNull, isNull, lte, lt, sql } from 'drizzle-orm';
import { after } from 'next/server';
import { afterCommit, getDb, inTransactionNow } from '@/lib/db';
import { automationRuns, orgs, outbox, webhooks, type AutomationStepResult, type OutboxMessage } from '@/lib/db/schema';
import { reportError } from '@/lib/ops/report';
import { emailConfigured, sendEmail, type Outcome } from './senders';

type Row = typeof outbox.$inferSelect;

/** Minutes until the next try, after each failed one. */
const RETRY_MINUTES = [1, 10, 60];
/** A webhook's server may be down for most of a day: about 24 hours in all. */
const WEBHOOK_RETRY_MINUTES = [1, 10, 60, 360, 1000];
/** A message put off by a limit is too late to be of use after this. */
const LATE_DAYS = 3;
/** A try that never reported back is taken over after this long. */
const TAKEN_MINUTES = 5;
const KEEP_FAILED_DAYS = 30;

/** Writes a message with the change under way; it is sent once that is saved. */
export async function queueMessage(orgId: string, m: OutboxMessage, run?: { id: string; step: number }) {
  const db = await getDb();
  const [row] = await db.insert(outbox).values({ orgId, kind: m.kind, payload: m.payload, runId: run?.id, step: run?.step }).returning({ id: outbox.id });
  await afterCommit(() => {
    const job = () => deliverMessage(row.id).catch((e) => reportError('outbox', e));
    try {
      after(job);
    } catch {
      void job();
    }
  });
}

/** Sends now and says how it went; inside a save, the message waits until that is saved. */
export async function sendOrQueue(orgId: string, m: Exclude<OutboxMessage, { kind: 'webhook' }>): Promise<Outcome> {
  const ready = m.kind === 'email' ? emailConfigured() : m.kind === 'whatsapp' ? await (await import('@/lib/marketing/whatsapp')).defaultAccount(orgId) : true;
  if (!inTransactionNow() || !ready) return send({ id: crypto.randomUUID(), orgId, kind: m.kind, payload: m.payload });
  await queueMessage(orgId, m);
  return { status: 'done', message: 'Being sent' };
}

async function send(row: Pick<Row, 'id' | 'orgId' | 'kind' | 'payload'>): Promise<Outcome> {
  const m = { kind: row.kind, payload: row.payload } as OutboxMessage;
  if (m.kind === 'email') return sendEmail({ ...m.payload, org: row.orgId, key: row.id });
  if (m.kind === 'whatsapp') return (await import('@/lib/marketing/whatsapp')).sendMessage(row.orgId, m.payload.to, m.payload.text);
  const db = await getDb();
  if (m.kind === 'sms') {
    const [org] = await db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, row.orgId)).limit(1);
    const { sendSms } = await import('@/lib/marketing/senders');
    return sendSms(row.orgId, org?.settings?.marketing ?? {}, m.payload.to, m.payload.text);
  }
  if (m.kind !== 'webhook') return { status: 'failed', message: 'Unknown message' };
  const [hook] = await db.select().from(webhooks).where(and(eq(webhooks.id, m.payload.hook), eq(webhooks.isActive, true))).limit(1);
  if (!hook) return { status: 'skipped', message: 'The webhook is off' };
  const { deliver } = await import('@/lib/crm/webhooks');
  const status = await deliver(hook, m.payload.body, row.id);
  return { status: / OK$/.test(status) ? 'done' : 'failed', message: status };
}

/** Sends one waiting message, if nobody else is sending it. */
export async function deliverMessage(id: string): Promise<Outcome | null> {
  const db = await getDb();
  const [row] = await db
    .update(outbox)
    .set({ attempts: sql`${outbox.attempts} + 1`, nextAt: sql`now() + ${`${TAKEN_MINUTES} minutes`}::interval` as never })
    .where(and(eq(outbox.id, id), isNull(outbox.failedAt), lte(outbox.nextAt, sql`now()`)))
    .returning();
  if (!row) return null;
  let again = true;
  const out = await send(row).catch((e): Outcome => {
    // No answer: a WhatsApp or SMS may have gone out, and a second one is worse than none.
    again = row.kind === 'email' || row.kind === 'webhook';
    return { status: 'failed', message: (e instanceof Error ? e.message : String(e)).slice(0, 300) };
  });
  const wait = (row.kind === 'webhook' ? WEBHOOK_RETRY_MINUTES : RETRY_MINUTES)[row.attempts - 1];
  const later = out.later && out.later.getTime() - row.createdAt.getTime() < LATE_DAYS * 86400_000 ? out.later : null;
  const retry = out.status === 'failed' && again && (later !== null || (!out.later && wait !== undefined));
  if (out.status !== 'failed') await db.delete(outbox).where(eq(outbox.id, id));
  else {
    reportError('outbox', out.message, `${row.kind} ${id}`, { org: row.orgId, quiet: retry || row.kind === 'webhook' });
    await db
      .update(outbox)
      .set({ error: out.message.slice(0, 500), ...(later ? { nextAt: later, attempts: row.attempts - 1 } : retry ? { nextAt: sql`now() + ${`${wait} minutes`}::interval` as never } : { failedAt: new Date() }) })
      .where(eq(outbox.id, id));
  }
  if (row.runId && row.step !== null) await report(row.runId, row.step, retry ? { status: 'sending', message: later ? out.message : `${out.message} (trying again)` } : out);
  return out;
}

export function runStatus(steps: { status: AutomationStepResult['status'] }[]) {
  const has = (s: AutomationStepResult['status']) => steps.some((x) => x.status === s);
  if (has('sending')) return 'sending';
  if (has('failed')) return has('done') ? 'partial' : 'failed';
  return has('done') ? 'success' : 'skipped';
}

/** The outcome of a step in the automation's log. */
async function report(runId: string, step: number, out: Outcome) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [run] = await tx.select({ steps: automationRuns.steps }).from(automationRuns).where(eq(automationRuns.id, runId)).for('update').limit(1);
    if (!run?.steps[step]) return;
    const steps = run.steps.map((s, i) => (i === step ? { ...s, status: out.status, message: out.message } : s));
    await tx.update(automationRuns).set({ steps, status: runStatus(steps) }).where(eq(automationRuns.id, runId));
  });
}

/** Webhook deliveries that were given up, newest first. */
export async function failedDeliveries(orgId: string, limit = 50) {
  const db = await getDb();
  const rows = await db.select().from(outbox).where(and(eq(outbox.orgId, orgId), eq(outbox.kind, 'webhook'), isNotNull(outbox.failedAt))).orderBy(desc(outbox.failedAt)).limit(limit);
  return rows.map((r) => {
    const p = r.payload as { hook: string; body: string };
    const b = JSON.parse(p.body) as { event?: string; object?: string; record?: { name?: unknown } | null };
    return { id: r.id, hook: p.hook, event: b.event ?? '', object: b.object ?? '', record: String(b.record?.name ?? ''), failedAt: r.failedAt!.toISOString(), error: r.error ?? '' };
  });
}

/** Tries a given-up webhook delivery again now, and after that as if it were new. */
export async function resendDelivery(orgId: string, id: string): Promise<Outcome | null> {
  const db = await getDb();
  const [row] = await db
    .update(outbox)
    .set({ failedAt: null, attempts: 0, nextAt: sql`now()` as never })
    .where(and(eq(outbox.id, id), eq(outbox.orgId, orgId), eq(outbox.kind, 'webhook'), isNotNull(outbox.failedAt)))
    .returning({ id: outbox.id });
  return row ? deliverMessage(row.id) : null;
}

/** Sends what is still waiting: messages that failed, and those of a server that stopped. */
export async function sendWaiting(limit = 200): Promise<number> {
  const db = await getDb();
  await db.delete(outbox).where(lt(outbox.failedAt, sql`now() - ${`${KEEP_FAILED_DAYS} days`}::interval`));
  const due = await db.select({ id: outbox.id }).from(outbox).where(and(isNull(outbox.failedAt), lte(outbox.nextAt, sql`now()`))).orderBy(asc(outbox.createdAt)).limit(limit);
  let sent = 0;
  for (const { id } of due) if ((await deliverMessage(id))?.status === 'done') sent++;
  return sent;
}
