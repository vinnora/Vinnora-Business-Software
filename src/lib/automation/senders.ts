/**
 * Outgoing email from the server's own address: RESEND_API_KEY + EMAIL_FROM (e.g. "crm@yourcompany.in", a
 * domain verified with Resend). Without them an email is logged as "skipped", so admins can see what would
 * have gone out. Email of a workspace is counted and limited (src/lib/ops/usage.ts). Server-only.
 */
import type { AutomationStepResult } from '@/lib/db/schema';
import { allowMessage } from '@/lib/ops/usage';
import { blockedAmong, blockedNote } from './blocked';

/** `later`: refused for now; it may go out from then on. */
export type Outcome = Pick<AutomationStepResult, 'status' | 'message'> & { later?: Date };

const TIMEOUT_MS = 10_000;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Which workspace an email went out for, so its bounces and complaints can be told apart. */
export const mailTags = (org: string) => [{ name: 'workspace', value: org }];

/**
 * `org`: the workspace it is sent for; null for Vinnora's own (sign-in, billing, alerts), which goes from
 * ACCOUNT_EMAIL_FROM when set, so a customer's mail can't spoil its reputation.
 * `fromAddress`: a sending address the caller has checked is the workspace's own (else EMAIL_FROM).
 */
export async function sendEmail(m: { org: string | null; fromName: string; fromAddress?: string; replyTo?: string | null; to: string[]; cc?: string[]; bcc?: string[]; subject: string; text: string; /** Sent once per key, even when tried twice. */ key?: string; /** About the person's own account (a password reset): a spam report doesn't stop it. */ account?: boolean; /** Alerts to our own staff: sent without asking the database. */ evenIfBlocked?: boolean }): Promise<Outcome> {
  const key = process.env.RESEND_API_KEY;
  const from = (m.org === null && process.env.ACCOUNT_EMAIL_FROM) || process.env.EMAIL_FROM;
  if (!key || !from) return { status: 'skipped', message: `Email is not set up on this server yet. Would have sent “${m.subject}” to ${m.to.join(', ')}.` };
  const all = [...m.to, ...(m.cc ?? []), ...(m.bcc ?? [])];
  const blocked = m.evenIfBlocked ? new Set<string>() : await blockedAmong(all, { account: m.account });
  const left = (list: string[] = []) => list.filter((a) => !blocked.has(a));
  let to = left(m.to);
  if (!to.length) return { status: 'skipped', message: blockedNote(m.to) };
  let cc = left(m.cc);
  let bcc = left(m.bcc);
  const gate = m.org ? await allowMessage(m.org, { channel: 'email', to: [...to, ...cc, ...bcc], shared: true }) : null;
  if (gate && !gate.ok) return { status: gate.skip ? 'skipped' : 'failed', message: gate.message, later: gate.until };
  if (gate) {
    [to, cc, bcc] = [gate.keep(to), gate.keep(cc), gate.keep(bcc)];
    if (!to.length) [to, cc] = [cc.length ? cc : bcc, []];
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(m.key ? { 'Idempotency-Key': m.key } : {}) },
    body: JSON.stringify({
      from: `${m.fromName.replace(/["<>\r\n]/g, '')} <${m.fromAddress || from}>`,
      to,
      cc: cc.length ? cc : undefined,
      bcc: bcc.length ? bcc : undefined,
      reply_to: m.replyTo || undefined,
      subject: m.subject,
      text: m.text,
      html: `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5">${escapeHtml(m.text).replace(/\n/g, '<br>')}</div>`,
      tags: m.org ? mailTags(m.org) : undefined,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(async (e) => {
    await gate?.undo();
    throw e;
  });
  if (!res.ok) await gate?.undo();
  if (!res.ok) return { status: 'failed', message: `Email provider error ${res.status}: ${(await res.text()).slice(0, 200)}` };
  return { status: 'done', message: `Emailed ${to.join(', ')}${blocked.size ? `. ${blockedNote([...blocked])}` : ''}` };
}

/** Indian 10-digit mobiles get the 91 country code; other numbers must already include it. */
export function normalizeMobile(raw: string): string | null {
  let d = raw.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10 && /^[6-9]/.test(d)) d = `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

/** Whether outgoing email is set up on this server. */
export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
