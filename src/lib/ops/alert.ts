/**
 * Alerts to the people who run this server: to a chat or phone app (ALERT_WEBHOOK_URL) and by email
 * (ALERT_EMAIL). They don't need the database, so they still go out when that is what broke. Server-only.
 */
import { sendEmail } from '@/lib/automation/senders';
import { appUrl } from '@/lib/env';

const TIMEOUT_MS = 10_000;
/** A failure that hits everything at once must not send hundreds of messages. */
const MAX_PER_HOUR = 12;
const g = globalThis as unknown as { __vinnoraAlerts?: number[] };

export const alertsConfigured = () => Boolean(process.env.ALERT_WEBHOOK_URL?.trim() || process.env.ALERT_EMAIL?.trim());

/** Slack, Google Chat and Discord want JSON; ntfy and most others take the text as it is. */
function webhookRequest(url: string, title: string, text: string): RequestInit {
  const host = new URL(url).hostname;
  const json = (body: object) => ({ body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  const both = `${title}\n${text}`;
  if (/(^|\.)(slack\.com|chat\.googleapis\.com)$/.test(host)) return json({ text: both });
  if (/(^|\.)discord(app)?\.com$/.test(host)) return json({ content: both.slice(0, 1900) });
  return { body: both, headers: { 'Content-Type': 'text/plain; charset=utf-8' } };
}

/** Sends to every channel that is set up; says which ones failed. Never throws. */
export async function sendAlert(title: string, text: string, o: { always?: boolean } = {}): Promise<{ sent: number; failed: string[] }> {
  const recent = (g.__vinnoraAlerts ?? []).filter((t) => t > Date.now() - 3600_000);
  g.__vinnoraAlerts = recent;
  if (!o.always && recent.length >= MAX_PER_HOUR) return { sent: 0, failed: [] };
  recent.push(Date.now());
  const head = `Vinnora${appUrl() ? ` (${new URL(appUrl()!).host})` : ''}: ${title}`;
  const failed: string[] = [];
  let sent = 0;
  const run = async (name: string, fn: () => Promise<string | null>) => {
    const problem = await fn().catch((e: Error) => e.message);
    if (problem) failed.push(`${name}: ${problem}`);
    else sent++;
  };
  const url = process.env.ALERT_WEBHOOK_URL?.trim();
  const to = (process.env.ALERT_EMAIL ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  await Promise.all([
    url &&
      run('webhook', async () => {
        const res = await fetch(url, { method: 'POST', ...webhookRequest(url, head, text), signal: AbortSignal.timeout(TIMEOUT_MS) });
        return res.ok ? null : `answered ${res.status}`;
      }),
    to.length &&
      run('email', async () => {
        const r = await sendEmail({ org: null, fromName: 'Vinnora service', to, subject: head, text, evenIfBlocked: true });
        return r.status === 'done' ? null : r.message;
      }),
  ]);
  // Not reportError: a failing alert would report itself.
  for (const f of failed) console.error('[alert]', f);
  return { sent, failed };
}
