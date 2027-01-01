/**
 * Outgoing marketing messages. Email goes through Resend: the workspace's own key and address when a
 * dedicated mail server is set in Settings → Marketing, else the server's RESEND_API_KEY and
 * EMAIL_FROM. SMS goes through Twilio, or any gateway that takes a webhook. WhatsApp goes through the
 * Meta Cloud API of the chosen account. When a channel isn't set up the message is marked "skipped".
 * Server-only.
 */
import { blockedAmong, blockedNote } from '@/lib/automation/blocked';
import type { MarketingSettings } from '@/lib/db/schema';
import { str, type RawRecord } from '@/lib/finance/system';
import { EMAIL_RE, recordSecret, unseal } from './common';

export interface Sent {
  status: 'done' | 'skipped' | 'failed';
  message: string;
  providerId?: string;
}
const TIMEOUT = 15_000;

/* Email --------------------------------------------------------------- */

export function mailFrom(m: MarketingSettings) {
  const key = m.mailServer?.apiKey ? unseal(m.mailServer.apiKey) : process.env.RESEND_API_KEY;
  const from = m.mailServer?.apiKey ? m.mailServer.from : process.env.EMAIL_FROM;
  return key && from ? { key, from } : null;
}

export async function sendMail(
  m: MarketingSettings,
  mail: { fromName: string; fromEmail?: string; replyTo?: string; to: string; subject: string; html: string; text: string; unsubscribeUrl?: string },
): Promise<Sent> {
  const server = mailFrom(m);
  if (!server) return { status: 'skipped', message: `Email is not set up: would have sent “${mail.subject}” to ${mail.to}` };
  // Our own sending address is shared by every workspace; a workspace's own mail server is its own business.
  if (!m.mailServer?.apiKey && (await blockedAmong([mail.to])).size) return { status: 'failed', message: blockedNote([mail.to]) };
  // A "Send From" alias only when it is one of the workspace's sending addresses.
  const alias = (m.aliases ?? []).find((a) => a.email.toLowerCase() === str(mail.fromEmail).toLowerCase());
  const fromAddress = alias?.email || server.from;
  const fromName = (alias?.name || mail.fromName).replace(/["<>\r\n]/g, '');
  const replyTo = EMAIL_RE.test(str(mail.replyTo)) ? mail.replyTo : alias?.replyTo || undefined;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${server.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: `${fromName} <${fromAddress}>`,
        to: [mail.to],
        reply_to: replyTo,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        // One-click unsubscribe (RFC 8058) posts to the API twin of the page.
        headers: mail.unsubscribeUrl ? { 'List-Unsubscribe': `<${mail.unsubscribeUrl.replace('/m/unsubscribe/', '/api/m/unsubscribe/')}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined,
      }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const body = await res.text();
    if (!res.ok) return { status: 'failed', message: `Email provider error ${res.status}: ${body.slice(0, 200)}` };
    let id = '';
    try {
      id = str((JSON.parse(body) as { id?: string }).id);
    } catch {
      // The id is only for delivery reports.
    }
    return { status: 'done', message: `Emailed ${mail.to}`, providerId: id || undefined };
  } catch (e) {
    return { status: 'failed', message: `Email could not be sent: ${(e as Error).message}` };
  }
}

/* SMS ----------------------------------------------------------------- */

export const smsReady = (m: MarketingSettings) =>
  m.sms?.provider === 'twilio' ? Boolean(m.sms.accountSid && m.sms.authToken && m.sms.from) : m.sms?.provider === 'webhook' ? Boolean(m.sms.webhookUrl) : false;

/** One SMS to a number with its country code (digits only). */
export async function sendSms(m: MarketingSettings, to: string, text: string, o: { senderId?: string; dltTemplateId?: string; category?: string; statusUrl?: string } = {}): Promise<Sent> {
  const s = m.sms;
  if (!s || !smsReady(m)) return { status: 'skipped', message: `SMS is not set up: would have sent to +${to}` };
  try {
    if (s.provider === 'twilio') {
      const sid = s.accountSid!;
      const form = new URLSearchParams({ To: `+${to}`, From: s.from!, Body: text });
      if (o.statusUrl) form.set('StatusCallback', o.statusUrl);
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${sid}:${unseal(s.authToken)}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
        signal: AbortSignal.timeout(TIMEOUT),
      });
      const j = (await res.json().catch(() => ({}))) as { sid?: string; message?: string };
      if (!res.ok) return { status: 'failed', message: `SMS error ${res.status}: ${str(j.message).slice(0, 200)}` };
      return { status: 'done', message: `SMS sent to +${to}`, providerId: j.sid };
    }
    const res = await fetch(s.webhookUrl!, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(s.webhookToken ? { Authorization: `Bearer ${unseal(s.webhookToken)}` } : {}) },
      body: JSON.stringify({ to, text, senderId: o.senderId, dltTemplateId: o.dltTemplateId, category: o.category, statusUrl: o.statusUrl }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const j = (await res.json().catch(() => ({}))) as { id?: string; messageId?: string; error?: string };
    if (!res.ok) return { status: 'failed', message: `SMS gateway error ${res.status}: ${str(j.error).slice(0, 200)}` };
    return { status: 'done', message: `SMS sent to +${to}`, providerId: str(j.id || j.messageId) || undefined };
  } catch (e) {
    return { status: 'failed', message: `SMS could not be sent: ${(e as Error).message}` };
  }
}

/* WhatsApp ------------------------------------------------------------ */

const GRAPH = 'https://graph.facebook.com/v21.0';

export async function graph(token: string, path: string, init: { method?: string; body?: unknown; query?: Record<string, string> } = {}) {
  const q = init.query ? `?${new URLSearchParams(init.query)}` : '';
  const res = await fetch(`${GRAPH}/${path}${q}`, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string } };
  return { ok: res.ok, status: res.status, json: j, error: res.ok ? '' : str(j.error?.message) || `Error ${res.status}` };
}

/** A message from a WhatsApp account: text, template, image, document, video or location. */
export async function sendWa(account: RawRecord | null, to: string, payload: Record<string, unknown>): Promise<Sent> {
  const token = recordSecret(account);
  const phoneId = str(account?.data.phoneNumberId);
  if (!account || !token || !phoneId) return { status: 'skipped', message: `WhatsApp is not connected: would have messaged +${to}` };
  try {
    const r = await graph(token, `${encodeURIComponent(phoneId)}/messages`, { body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...payload } });
    if (!r.ok) return { status: 'failed', message: `WhatsApp: ${r.error.slice(0, 200)}` };
    const id = str((r.json.messages as { id?: string }[] | undefined)?.[0]?.id);
    return { status: 'done', message: `WhatsApp sent to +${to}`, providerId: id || undefined };
  } catch (e) {
    return { status: 'failed', message: `WhatsApp could not be sent: ${(e as Error).message}` };
  }
}
