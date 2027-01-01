/**
 * Runs the marketing runner for every workspace (queued messages, scheduled campaigns, journeys,
 * social streams) and sends messages that are still waiting, for servers where nobody keeps the app open. Once an hour it also compares what
 * subscribers paid with Razorpay's list (src/lib/billing/settle.ts). Call it every few minutes with
 * "Authorization: Bearer <CRON_SECRET>".
 */
import { NextResponse, type NextRequest } from 'next/server';
import { sendWaiting } from '@/lib/automation/outbox';
import { reconcileIfDue } from '@/lib/billing/settle';
import { forgetOldRequests } from '@/lib/data/once';
import { getDb } from '@/lib/db';
import { orgs } from '@/lib/db/schema';
import { isCronCall } from '@/lib/ops/cron-auth';
import { markRun } from '@/lib/ops/health';
import { runMarketingIfDue } from '@/lib/marketing/runner';
import { runServiceIfDue } from '@/lib/service/runner';
import { forgetOldErrors, reportError } from '@/lib/ops/report';

export async function GET(req: NextRequest) {
  if (!isCronCall(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const failed = new Set<string>();
  const oops = (area: string, what = '', org?: string) => (e: unknown) => {
    failed.add(area);
    reportError(area, e, what, { org });
  };
  const messages = await sendWaiting().catch((e) => {
    oops('outbox')(e);
    return 0;
  });
  await forgetOldRequests().catch(oops('request keys'));
  await forgetOldErrors().catch(oops('error log'));
  const db = await getDb();
  const all = await db.select({ id: orgs.id }).from(orgs);
  const out: Record<string, string[]> = {};
  for (const o of all) {
    const log = [
      ...((await runMarketingIfDue(o.id, req.nextUrl.origin).catch((e) => (oops('marketing', '', o.id)(e), ['failed']))) ?? []),
      ...(await runServiceIfDue(o.id).catch((e) => (oops('service', '', o.id)(e), ['service failed']))),
    ];
    if (log.length) out[o.id] = log;
  }
  const billing = await reconcileIfDue().catch((e) => {
    oops('billing', 'hourly check')(e);
    return { error: 'The payment check failed; see the server log.' };
  });
  await markRun('scheduler', failed.size ? `Failed: ${[...failed].join(', ')}` : null);
  return NextResponse.json({ ok: true, ran: all.length, log: out, billing, messages });
}
