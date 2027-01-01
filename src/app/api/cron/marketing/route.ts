/**
 * Runs the marketing runner for every workspace (queued messages, scheduled campaigns, journeys,
 * social streams) and sends messages that are still waiting, for servers where nobody keeps the app open. Once an hour it also compares what
 * subscribers paid with Razorpay's list (src/lib/billing/settle.ts). Call it every few minutes with
 * "Authorization: Bearer <CRON_SECRET>".
 */
import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { sendWaiting } from '@/lib/automation/outbox';
import { reconcileIfDue } from '@/lib/billing/settle';
import { forgetOldRequests } from '@/lib/data/once';
import { getDb } from '@/lib/db';
import { orgs } from '@/lib/db/schema';
import { runMarketingIfDue } from '@/lib/marketing/runner';
import { runServiceIfDue } from '@/lib/service/runner';

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const got = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  if (!secret || got.length !== want.length || !timingSafeEqual(got, want)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const messages = await sendWaiting().catch((e) => {
    console.error('[outbox]', e);
    return 0;
  });
  await forgetOldRequests().catch((e) => console.error('[request keys]', e));
  const db = await getDb();
  const all = await db.select({ id: orgs.id }).from(orgs);
  const out: Record<string, string[]> = {};
  for (const o of all) {
    const log = [
      ...((await runMarketingIfDue(o.id, req.nextUrl.origin).catch((e) => [`error: ${(e as Error).message}`])) ?? []),
      ...(await runServiceIfDue(o.id).catch((e) => [`service error: ${(e as Error).message}`])),
    ];
    if (log.length) out[o.id] = log;
  }
  const billing = await reconcileIfDue().catch((e) => {
    console.error('[billing] hourly check', e);
    return { error: 'The payment check failed; see the server log.' };
  });
  return NextResponse.json({ ok: true, ran: all.length, log: out, billing, messages });
}
