/**
 * Outgoing webhooks. After a record is created, updated or deleted, every matching webhook gets a
 * POST with the record as JSON, signed with the webhook's secret:
 *
 *   X-Vinnora-Signature: sha256=<hex HMAC-SHA256 of the raw body>
 *
 * Deliveries go through the outbox (src/lib/automation/outbox.ts): only for what was really saved, after
 * the response, tried again for about a day when the address does not answer, then listed in Settings →
 * API & Webhooks to send again. X-Vinnora-Delivery is the same each time.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { webhooks } from '@/lib/db/schema';
import { queueMessage } from '@/lib/automation/outbox';
import { safeFetch } from '@/lib/net/safe-fetch';
import type { ObjectDef } from '@/lib/metadata/describe';

export type WebhookEvent = 'created' | 'updated' | 'deleted';
export const WEBHOOK_EVENTS: WebhookEvent[] = ['created', 'updated', 'deleted'];
const TIMEOUT_MS = 8000;

export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('hex')}`;
export const sign = (secret: string, body: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

/** Public https addresses only: a first look at the text. Where the name leads is checked at each call (safeFetch). */
export function webhookUrlProblem(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'Enter a full address, starting with https://';
  }
  if (u.protocol !== 'https:') return 'The address must start with https://';
  const h = u.hostname.toLowerCase();
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h.startsWith('[')
  ) {
    return 'The address must be a public website, not a local or private network';
  }
  return null;
}

/** The record as sent: plain values, without encrypted fields. */
function payloadValues(obj: ObjectDef, values: Record<string, unknown> | null) {
  if (!values) return null;
  const out: Record<string, unknown> = {};
  for (const f of obj.fields) {
    if (f.type === 'encrypted') continue;
    if (values[f.apiName] !== undefined) out[f.apiName] = values[f.apiName];
  }
  return out;
}

export async function deliver(hook: { id: string; url: string; secret: string }, body: string, delivery?: string) {
  const db = await getDb();
  let status: string;
  try {
    const res = await safeFetch(hook.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Vinnora-Webhooks/1.0', 'X-Vinnora-Signature': sign(hook.secret, body), ...(delivery ? { 'X-Vinnora-Delivery': delivery } : {}) },
      body,
      timeoutMs: TIMEOUT_MS,
      maxBytes: 10_000,
    });
    status = res.ok ? `${res.status} OK` : `${res.status} ${res.statusText || 'error'}`.trim();
  } catch (e) {
    status = `Failed: ${(e instanceof Error ? e.message : String(e)).slice(0, 120)}`;
  }
  await db.update(webhooks).set({ lastStatus: status, lastDeliveredAt: new Date() }).where(eq(webhooks.id, hook.id));
  return status;
}

export async function fireWebhooks(orgId: string, obj: ObjectDef, event: WebhookEvent, id: string, values: Record<string, unknown> | null) {
  const db = await getDb();
  const hooks = (await db.select().from(webhooks).where(and(eq(webhooks.orgId, orgId), eq(webhooks.isActive, true)))).filter(
    (h) => h.events.includes(event) && (!h.objects.length || h.objects.includes(obj.apiName)),
  );
  if (!hooks.length) return;
  const body = JSON.stringify({ event, object: obj.apiName, id, record: payloadValues(obj, values), occurredAt: new Date().toISOString() });
  for (const h of hooks) await queueMessage(orgId, { kind: 'webhook', payload: { hook: h.id, body } });
}
