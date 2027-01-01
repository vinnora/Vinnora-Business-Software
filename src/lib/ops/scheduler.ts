/**
 * What runs without anyone in the app. The server does a round every five minutes by itself;
 * /api/cron/marketing does one too, for a scheduler outside. Server-only.
 */
import { sendWaiting } from '@/lib/automation/outbox';
import { reconcileIfDue } from '@/lib/billing/settle';
import { forgetOldRequests } from '@/lib/data/once';
import { getDb } from '@/lib/db';
import { orgs } from '@/lib/db/schema';
import { appUrl } from '@/lib/env';
import { runMarketingIfDue } from '@/lib/marketing/runner';
import { runServiceIfDue } from '@/lib/service/runner';
import { runDailyJobs } from './daily';
import { markRun } from './health';
import { forgetOldErrors, reportError } from './report';

const EVERY_MS = 5 * 60_000;
const FIRST_MS = 20_000;

const g = globalThis as unknown as { __vinnoraRound?: boolean; __vinnoraScheduler?: NodeJS.Timeout };

/**
 * Waiting messages, campaigns, journeys, social streams, SLAs and reminders of every workspace, and once an
 * hour what subscribers paid compared with Razorpay's list. Null when a round is under way.
 */
export async function frequentRound(origin: string) {
  if (g.__vinnoraRound) return null;
  g.__vinnoraRound = true;
  try {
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
    const log: Record<string, string[]> = {};
    for (const o of all) {
      const did = [
        ...((await runMarketingIfDue(o.id, origin).catch((e) => (oops('marketing', '', o.id)(e), ['failed']))) ?? []),
        ...(await runServiceIfDue(o.id).catch((e) => (oops('service', '', o.id)(e), ['service failed']))),
      ];
      if (did.length) log[o.id] = did;
    }
    const billing = await reconcileIfDue().catch((e) => {
      oops('billing', 'hourly check')(e);
      return { error: 'The payment check failed; see the server log.' };
    });
    await markRun('scheduler', failed.size ? `Failed: ${[...failed].join(', ')}` : null);
    return { ran: all.length, log, billing, messages };
  } finally {
    g.__vinnoraRound = false;
  }
}

export function startScheduler() {
  if (g.__vinnoraScheduler) return;
  const round = () => {
    // Apart from each other: a long daily job doesn't hold up messages.
    void frequentRound(appUrl() ?? '').catch((e) => reportError('scheduler', e, 'round'));
    void runDailyJobs().catch((e) => reportError('scheduler', e, 'daily jobs'));
  };
  setTimeout(round, FIRST_MS).unref();
  g.__vinnoraScheduler = setInterval(round, EVERY_MS);
  g.__vinnoraScheduler.unref();
}
