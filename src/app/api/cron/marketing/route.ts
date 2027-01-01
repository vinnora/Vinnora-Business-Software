/**
 * One round of the scheduled work (src/lib/ops/scheduler.ts), daily jobs included. The server does this by
 * itself every five minutes; calling it from outside as well is harmless. Needs
 * "Authorization: Bearer <CRON_SECRET>".
 */
import { NextResponse, type NextRequest } from 'next/server';
import { isCronCall } from '@/lib/ops/cron-auth';
import { runDailyJobs } from '@/lib/ops/daily';
import { frequentRound } from '@/lib/ops/scheduler';

export async function GET(req: NextRequest) {
  if (!isCronCall(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const round = await frequentRound(req.nextUrl.origin);
  return NextResponse.json({ ok: true, ...(round ?? { busy: true }), daily: await runDailyJobs() });
}
