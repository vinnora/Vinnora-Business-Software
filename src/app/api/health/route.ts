/**
 * For uptime monitors. 200 when people can work, 503 when they can't. With ?all=1 also 503 when something
 * behind the scenes needs attention (scheduled jobs, backup, disk, email): point the monitor there.
 * Anyone sees only the names of what is wrong; "Authorization: Bearer <CRON_SECRET>" adds the details.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { isCronCall } from '@/lib/ops/cron-auth';
import { COMMIT, recentChecks } from '@/lib/ops/health';

export async function GET(req: NextRequest) {
  const all = new URL(req.url).searchParams.get('all') === '1';
  const checks = await recentChecks();
  const wrong = checks.filter((c) => !c.ok && (all || c.critical));
  return NextResponse.json(
    { ok: !wrong.length, commit: COMMIT, problems: wrong.map((c) => c.name), ...(isCronCall(req) ? { checks } : {}) },
    { status: wrong.length ? 503 : 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
