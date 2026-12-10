'use server';
/**
 * Actions on pages opened without signing in: the unsubscribe page and the SMS stop page. The
 * signed token in the link is the only key.
 */
import { redirect } from 'next/navigation';
import { smsStop, unsubscribe } from './tracking';

export async function saveSubscriptions(token: string, form: FormData) {
  const everything = form.get('everything') === 'on';
  const keep = form.getAll('keep').map(String).slice(0, 200);
  const reason = String(form.get('reason') ?? '').slice(0, 250) || undefined;
  const r = await unsubscribe(token, { keep, everything, reason });
  redirect(`/m/unsubscribe/${encodeURIComponent(token)}?done=${r.ok ? (everything ? 'all' : 'saved') : 'invalid'}`);
}

export async function stopSms(code: string) {
  const t = await smsStop(code);
  redirect(`/m/s/${encodeURIComponent(code)}?done=${t ? '1' : 'invalid'}`);
}
