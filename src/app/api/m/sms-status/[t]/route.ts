/** SMS delivery reports: Twilio's status callback (form) or the SMS webhook's (JSON { status, error }). */
import { NextResponse } from 'next/server';
import { providerEvent, traceOf } from '@/lib/marketing/tracking';

export async function POST(req: Request, ctx: RouteContext<'/api/m/sms-status/[t]'>) {
  const t = await traceOf((await ctx.params).t);
  if (!t) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  let status = '';
  let why = '';
  if ((req.headers.get('content-type') ?? '').includes('json')) {
    const b = (await req.json().catch(() => ({}))) as { status?: string; error?: string };
    status = String(b.status ?? '');
    why = String(b.error ?? '');
  } else {
    const f = await req.formData().catch(() => null);
    status = String(f?.get('MessageStatus') ?? f?.get('status') ?? '');
    why = [f?.get('ErrorCode'), f?.get('ErrorMessage')].filter(Boolean).join(' ');
  }
  const s = status.toLowerCase();
  if (s === 'delivered') await providerEvent({ trace: t }, 'delivered');
  else if (['undelivered', 'failed', 'rejected', 'expired'].includes(s)) await providerEvent({ trace: t }, 'failed', why || s);
  return NextResponse.json({ ok: true });
}
