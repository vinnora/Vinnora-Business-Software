/**
 * Outgoing email and WhatsApp for automations. Server-only.
 *
 * Email:    RESEND_API_KEY + EMAIL_FROM (e.g. "crm@yourcompany.in", a domain verified with Resend).
 * WhatsApp: WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID (Meta WhatsApp Cloud API).
 * When a channel isn't configured the step is logged as "skipped" so admins can see what would have gone out.
 */
import type { AutomationStepResult } from '@/lib/db/schema';
import { blockedAmong, blockedNote } from './blocked';

type Outcome = Pick<AutomationStepResult, 'status' | 'message'>;

const TIMEOUT_MS = 10_000;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** `fromAddress`: a sending address the caller has checked is the workspace's own (else EMAIL_FROM). */
export async function sendEmail(m: { fromName: string; fromAddress?: string; replyTo?: string | null; to: string[]; cc?: string[]; bcc?: string[]; subject: string; text: string; /** Sent once per key, even when tried twice. */ key?: string; /** About the person's own account (a password reset): a spam report doesn't stop it. */ account?: boolean; /** Alerts to our own staff: sent without asking the database. */ evenIfBlocked?: boolean }): Promise<Outcome> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return { status: 'skipped', message: `Email is not set up on this server yet. Would have sent “${m.subject}” to ${m.to.join(', ')}.` };
  const all = [...m.to, ...(m.cc ?? []), ...(m.bcc ?? [])];
  const blocked = m.evenIfBlocked ? new Set<string>() : await blockedAmong(all, { account: m.account });
  const left = (list: string[] = []) => list.filter((a) => !blocked.has(a));
  const to = left(m.to);
  if (!to.length) return { status: 'skipped', message: blockedNote(m.to) };
  const cc = left(m.cc);
  const bcc = left(m.bcc);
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
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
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

export async function sendWhatsApp(to: string, text: string): Promise<Outcome> {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) return { status: 'skipped', message: `WhatsApp is not set up on this server yet. Would have messaged +${to}.` };
  const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body: text.slice(0, 4096) } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return { status: 'failed', message: `WhatsApp error ${res.status}: ${(await res.text()).slice(0, 200)}` };
  return { status: 'done', message: `WhatsApp sent to +${to}` };
}

export const whatsAppConfigured = () => Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);

/** Whether outgoing email is set up on this server. */
export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
