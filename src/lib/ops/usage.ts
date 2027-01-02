/**
 * What workspaces use of Vinnora's own accounts: email sent from the shared address, and AI. Every message
 * of a workspace asks here first, whichever feature sends it, so these hold everywhere:
 *
 * - a suspended or unpaid workspace sends nothing;
 * - a sandbox holds copies of real customers, so it emails its own team only;
 * - each workspace has a daily and a monthly limit, lower on the free plan and in the trial;
 * - email pauses by itself when too much of it bounces or is marked as spam, as all share one address.
 *
 * The counting is one statement that only succeeds within the limit, so many at once can't slip through.
 * Server-only.
 */
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { billingBlocked, billingState } from '@/lib/billing';
import { getDb } from '@/lib/db';
import { orgs, usageCounters, users, type Subscription, type UsageKind } from '@/lib/db/schema';
import { istDay } from '@/lib/india';
import { CONTACT_EMAIL } from '@/lib/pricing';

/** Emails from the shared address (each address counts), those of campaigns among them, and AI readings. */
export const USAGE_LIMITS = {
  free: { emailDay: 100, emailMonth: 1000, bulkDay: 50, aiMonth: 25 },
  paid: { emailDay: 1000, emailMonth: 15000, bulkDay: 500, aiMonth: 300 },
};

/** Over the last 7 days: this many, and this share of what was sent. */
const PAUSE = { bounced: { from: 10, share: 0.08 }, complained: { from: 3, share: 0.003 } };
const KEEP_DAYS = 60;

interface Org {
  /** The live workspace, which pays for its sandboxes. */
  id: string;
  sandbox: string | null;
  suspended: boolean;
  subscription: Subscription | null;
}

async function orgOf(orgId: string): Promise<Org | null> {
  const db = await getDb();
  const find = async (id: string) => (await db.select({ id: orgs.id, parentOrgId: orgs.parentOrgId, sandboxName: orgs.sandboxName, platform: orgs.platform, subscription: orgs.subscription }).from(orgs).where(eq(orgs.id, id)).limit(1))[0];
  const o = await find(orgId);
  const live = o?.parentOrgId ? await find(o.parentOrgId) : o;
  return o && live ? { id: live.id, sandbox: o.parentOrgId ? (o.sandboxName ?? 'sandbox') : null, suspended: Boolean(live.platform?.suspended), subscription: live.subscription } : null;
}

const stopped = (o: Org) => (o.suspended ? 'The workspace is suspended' : billingBlocked(o.subscription) ? 'The plan is not paid' : null);

/** Work that runs without anyone asking for it: not in a sandbox, nor in a workspace at a standstill. */
export async function runsByItself(orgId: string): Promise<boolean> {
  const o = await orgOf(orgId);
  return Boolean(o && !o.sandbox && !stopped(o));
}

export function limitsOf(org: { id: string; subscription: Subscription | null }) {
  const own = org.id === process.env.VINNORA_DEVELOPER_ORG_ID;
  return own || ['active', 'due', 'legacy'].includes(billingState(org.subscription).kind) ? USAGE_LIMITS.paid : USAGE_LIMITS.free;
}

const today = () => istDay();
const thisMonth = () => istDay().slice(0, 7);

/** Adds to a counter; false, and nothing added, when that goes over the limit. */
async function add(orgId: string, kind: UsageKind, period: string, n: number, limit?: number): Promise<boolean> {
  if (limit !== undefined && n > limit) return false;
  const db = await getDb();
  const t = usageCounters;
  const rows = await db
    .insert(t)
    .values({ orgId, kind, period, used: n })
    .onConflictDoUpdate({ target: [t.orgId, t.kind, t.period], set: { used: sql`${t.used} + ${n}` }, ...(limit === undefined ? {} : { setWhere: sql`${t.used} + ${n} <= ${limit}` }) })
    .returning({ used: t.used });
  return rows.length > 0;
}

const addDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
/** Ten past midnight in India on that day. */
const earlyOn = (day: string) => new Date(`${day}T00:10:00+05:30`);

/* ------------------------------------------------------------------ */
/* Messages                                                             */
/* ------------------------------------------------------------------ */

export type Gate =
  /** keep: which of these addresses to send to. undo: it wasn't sent after all. */
  | { ok: true; keep: (addresses: string[]) => string[]; undo: () => Promise<void> }
  /** until: when it may be sent after all. skip: never; it isn't a fault. */
  | { ok: false; message: string; until?: Date; skip?: boolean };

/**
 * Asks whether a workspace may send a message, and counts it. `shared`: it goes out through Vinnora's own
 * account; a workspace's own mail server or WhatsApp number has no limit here. `bulk`: part of a campaign.
 */
export async function allowMessage(orgId: string, ask: { channel: 'email' | 'sms' | 'whatsapp'; to: string[]; shared?: boolean; bulk?: boolean }): Promise<Gate> {
  const o = await orgOf(orgId);
  const why = o ? stopped(o) : 'The workspace is gone';
  if (!o || why) return { ok: false, message: `Not sent: ${(why ?? '').toLowerCase()}`, skip: true };
  let keep = (list: string[]) => list;
  if (o.sandbox) {
    if (ask.channel !== 'email') return { ok: false, message: 'Not sent: a sandbox sends no SMS or WhatsApp', skip: true };
    const team = await (await getDb()).select({ email: users.email }).from(users).where(and(eq(users.orgId, o.id), eq(users.isActive, true)));
    const known = new Set(team.map((u) => u.email.toLowerCase()));
    const suffix = `.${o.sandbox}`;
    // Sandbox users have their own email with the sandbox's name behind it.
    keep = (list) => [...new Set(list.map((a) => a.toLowerCase()).map((a) => (a.endsWith(suffix) ? a.slice(0, -suffix.length) : a)))].filter((a) => known.has(a));
    if (!keep(ask.to).length) return { ok: false, message: `Not sent to ${ask.to.join(', ')}: a sandbox emails your own team only`, skip: true };
  }
  if (ask.channel !== 'email' || !ask.shared) return { ok: true, keep, undo: async () => {} };

  const day = today();
  const tomorrow = earlyOn(addDay(day, 1));
  const paused = await emailPaused(o.id);
  if (paused) return { ok: false, message: paused, until: tomorrow };
  const n = keep(ask.to).length;
  const max = limitsOf(o);
  const month = thisMonth();
  const steps: { kind: UsageKind; period: string; limit: number; message: string; until: Date }[] = [
    ...(ask.bulk ? [{ kind: 'bulk' as const, period: day, limit: max.bulkDay, message: `Today’s ${max.bulkDay} campaign emails from Vinnora’s address are used up. The rest go out tomorrow. To send more, add your own mail server in Settings → Marketing.`, until: tomorrow }] : []),
    { kind: 'email', period: day, limit: max.emailDay, message: `Today’s limit of ${max.emailDay} emails is used up. It starts again at midnight. For more, write to ${CONTACT_EMAIL}.`, until: tomorrow },
    { kind: 'email', period: month, limit: max.emailMonth, message: `This month’s limit of ${max.emailMonth.toLocaleString('en-IN')} emails is used up. For more, write to ${CONTACT_EMAIL}.`, until: earlyOn(`${addDay(`${month}-01`, 32).slice(0, 7)}-01`) },
  ];
  const done: typeof steps = [];
  const undo = async () => {
    for (const s of done) await add(o.id, s.kind, s.period, -n);
  };
  for (const s of steps) {
    if (!(await add(o.id, s.kind, s.period, n, s.limit))) {
      await undo();
      return { ok: false, message: s.message, until: s.until };
    }
    done.push(s);
  }
  return { ok: true, keep, undo };
}

async function week(orgId: string) {
  const rows = await (await getDb())
    .select({ kind: usageCounters.kind, n: sql<number>`sum(${usageCounters.used})::int` })
    .from(usageCounters)
    .where(and(eq(usageCounters.orgId, orgId), gte(usageCounters.period, addDay(today(), -6)), sql`length(${usageCounters.period}) = 10`, inArray(usageCounters.kind, ['email', 'bounced', 'complained'])))
    .groupBy(usageCounters.kind);
  const of = (k: UsageKind) => rows.find((r) => r.kind === k)?.n ?? 0;
  return { sent: of('email'), bounced: of('bounced'), complained: of('complained') };
}

/** Why a workspace's email is paused, or null. It starts again once the bad days are a week ago, or staff allow it. */
async function emailPaused(orgId: string): Promise<string | null> {
  const w = await week(orgId);
  const over = (k: 'bounced' | 'complained') => w[k] >= PAUSE[k].from && w[k] > w.sent * PAUSE[k].share;
  if (!over('bounced') && !over('complained')) return null;
  return `Email is paused: too many of this week’s emails ${over('complained') ? 'were marked as spam' : 'came back'}. Check your addresses, then write to ${CONTACT_EMAIL}.`;
}

/** An email of a workspace came back for good, or was marked as spam. */
export async function noteBadEmail(orgId: string, kind: 'bounced' | 'complained') {
  const o = await orgOf(orgId);
  if (o) await add(o.id, kind, today(), 1);
}

/** Staff looked into it: forget the bounces and complaints, so email goes out again. */
export async function resumeEmail(orgId: string) {
  await (await getDb()).delete(usageCounters).where(and(eq(usageCounters.orgId, orgId), inArray(usageCounters.kind, ['bounced', 'complained'])));
}

/* ------------------------------------------------------------------ */
/* AI                                                                   */
/* ------------------------------------------------------------------ */

/** The workspace may not use AI now; the message says why. */
export class AiLimit extends Error {}

/** One paid AI call, within the workspace's month, with the tokens it took noted. One that fails isn't counted. */
export async function withAi<T extends { usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } }>(orgId: string, call: () => Promise<T>): Promise<T> {
  const o = await orgOf(orgId);
  const why = o ? stopped(o) : 'The workspace is gone';
  if (!o || why) throw new AiLimit(`AI is off: ${(why ?? '').toLowerCase()}.`);
  const month = thisMonth();
  const max = limitsOf(o).aiMonth;
  if (!(await add(o.id, 'ai', month, 1, max))) throw new AiLimit(`This month’s ${max} AI readings and answers are used up. They start again on the 1st. For more, write to ${CONTACT_EMAIL}.`);
  let r: T;
  try {
    r = await call();
  } catch (e) {
    await add(o.id, 'ai', month, -1);
    throw e;
  }
  await add(o.id, 'ai-in', month, r.usage.input_tokens + (r.usage.cache_read_input_tokens ?? 0) + (r.usage.cache_creation_input_tokens ?? 0));
  await add(o.id, 'ai-out', month, r.usage.output_tokens);
  return r;
}

/* ------------------------------------------------------------------ */
/* For the subscriber console                                           */
/* ------------------------------------------------------------------ */

export async function usageOf(org: { id: string; subscription: Subscription | null }) {
  const day = today();
  const month = thisMonth();
  const rows = await (await getDb()).select().from(usageCounters).where(and(eq(usageCounters.orgId, org.id), inArray(usageCounters.period, [day, month])));
  const of = (kind: UsageKind, period: string) => rows.find((r) => r.kind === kind && r.period === period)?.used ?? 0;
  return {
    limits: limitsOf(org),
    emailToday: of('email', day),
    emailMonth: of('email', month),
    ai: of('ai', month),
    tokensIn: of('ai-in', month),
    tokensOut: of('ai-out', month),
    week: await week(org.id),
    paused: await emailPaused(org.id),
  };
}

/** Days go after two months; months stay. */
export async function forgetOldUsage() {
  await (await getDb()).delete(usageCounters).where(and(sql`length(${usageCounters.period}) = 10`, lt(usageCounters.period, addDay(today(), -KEEP_DAYS))));
}
