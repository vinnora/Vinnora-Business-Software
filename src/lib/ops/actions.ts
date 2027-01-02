'use server';

/** Buttons on Settings → Service Status. Only administrators of Vinnora's own workspace. */
import { revalidatePath } from 'next/cache';
import { audit } from '@/lib/audit/log';
import { unblockAddress } from '@/lib/automation/blocked';
import { sendEmail } from '@/lib/automation/senders';
import { platformAdmin } from '@/lib/platform/access';
import { alertsConfigured, sendAlert } from './alert';

type Result = { ok: boolean; message: string };

export async function sendTestAlert(): Promise<Result> {
  await platformAdmin();
  if (!alertsConfigured()) return { ok: false, message: 'Set ALERT_WEBHOOK_URL or ALERT_EMAIL on the server first.' };
  const r = await sendAlert('test alert', 'If you can read this on your phone, alerts work.', { always: true });
  return r.failed.length ? { ok: false, message: r.failed.join(' · ') } : { ok: true, message: 'Sent. Check your phone and inbox.' };
}

export async function sendTestEmail(): Promise<Result> {
  const cu = await platformAdmin();
  const r = await sendEmail({ org: null, fromName: 'Vinnora', to: [cu.user.email], subject: 'Vinnora test email', text: 'This is a test. Open "Show original" in your mail app: SPF, DKIM and DMARC should all say PASS.' }).catch((e: Error) => ({ status: 'failed', message: e.message }));
  return { ok: r.status === 'done', message: r.message };
}

export async function allowAddress(email: string): Promise<Result> {
  const cu = await platformAdmin();
  await unblockAddress(String(email));
  await audit(cu, { category: 'settings', action: 'email.unblocked', summary: 'Allowed email to an address that was blocked', details: { email: String(email) } });
  revalidatePath('/setup/service');
  return { ok: true, message: 'Allowed again' };
}
