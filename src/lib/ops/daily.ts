/**
 * The daily jobs of every workspace, on the workspace's own calendar, whether or not anyone signs in. Each
 * run is a row in job_runs (workspace, job, day): one server takes it, it counts as done only once the work
 * is, and a run that failed or was cut off is taken up again. Started by src/lib/ops/scheduler.ts. Server-only.
 */
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { billingBlocked } from '@/lib/billing';
import { getDb } from '@/lib/db';
import { jobRuns, orgs, signInLimits, userSessions } from '@/lib/db/schema';
import { appUrl } from '@/lib/env';
import { adminContext, patchFinance, rawRecords, type CU } from '@/lib/finance/system';
import { addDays } from '@/lib/inventory/stock';
import { listApps } from '@/lib/metadata/queries';
import { workspaceSuspended } from '@/lib/platform/suspension';
import { appSubscribed } from '@/lib/pricing';
import { reportError } from './report';
import { forgetOldLimits } from './rate-limit';
import { Unfinished } from './tasks';
import { forgetOldUsage } from './usage';
import { istDay } from '@/lib/india';

interface Job {
  key: string;
  /** Hours of the workspace's day in which it may start; finance sends reminders to customers. */
  from: number;
  until: number;
  wanted(cu: CU): Promise<boolean>;
  /** `since`: the last day that was done. Work due on a single day also covers the days after it. */
  run(cu: CU, day: string, since: string): Promise<unknown>;
}

const has = (object: string) => async (cu: CU) => (await rawRecords(cu.org.id, object, undefined, 1)).length > 0;

const JOBS: Job[] = [
  {
    key: 'finance',
    from: 8,
    until: 21,
    wanted: async (cu) => (await listApps(cu.org.id)).some((a) => a.apiName !== 'crm' && a.navItems.includes('Invoice') && appSubscribed(cu.org.subscription, a.apiName)),
    run: async (cu, day) => {
      const r = await (await import('@/lib/finance/daily')).runDaily(cu, day, appUrl() ?? '');
      if (r.unfinished) throw new Unfinished(r.unfinished);
      await patchFinance(cu.org.id, { lastDailyRun: day });
    },
  },
  { key: 'sales', from: 6, until: 24, wanted: async () => true, run: async (cu, day) => (await import('@/lib/sales/renewals')).renewals(cu, day) },
  { key: 'inventory', from: 6, until: 24, wanted: has('Warehouse'), run: async (cu, day) => (await import('@/lib/inventory/daily')).inventoryDaily(cu, day) },
  { key: 'people', from: 6, until: 24, wanted: has('Employee'), run: async (cu, day, since) => (await import('@/lib/hr/daily')).hrDaily(cu, day, since) },
  { key: 'fleet', from: 6, until: 24, wanted: has('Vehicle'), run: async (cu, day, since) => (await import('@/lib/fleet/core')).fleetDaily(cu, day, since) },
];

export const MAX_TRIES = 5;
const MINUTE = 60_000;
/** A run that stopped giving signs of life belongs to a server that is gone. */
const LEASE_MS = 5 * MINUTE;
const KEEP_DAYS = 90;
/** Days of missed work to catch up on; shorter than the week `firstTime` remembers. */
const CATCH_UP_DAYS = 6;
/** 15, 30, 60 and 120 minutes after a failure. */
const waitAfter = (tries: number) => 15 * MINUTE * 2 ** (tries - 1);

/** The day and hour it is in a time zone. */
export function localTime(timeZone: string | null, now = new Date()): { day: string; hour: number } {
  const at = (zone: string) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
  };
  try {
    return at(timeZone || 'Asia/Kolkata');
  } catch {
    return at('Asia/Kolkata');
  }
}

/** Takes the run for this server; the number of the try, or null when it is done, under way, or not due again yet. */
async function take(orgId: string, job: string, day: string): Promise<number | null> {
  const db = await getDb();
  const now = new Date();
  const [row] = await db
    .insert(jobRuns)
    .values({ orgId, job, day, status: 'running', attempts: 1, startedAt: now, beatAt: now })
    .onConflictDoUpdate({
      target: [jobRuns.orgId, jobRuns.job, jobRuns.day],
      set: { status: 'running', attempts: sql`${jobRuns.attempts} + 1`, startedAt: now, beatAt: now, nextAt: null },
      setWhere: sql`${jobRuns.attempts} < ${MAX_TRIES} and ((${jobRuns.status} = 'failed' and ${jobRuns.nextAt} <= ${now.toISOString()}::timestamptz) or (${jobRuns.status} = 'running' and ${jobRuns.beatAt} < ${new Date(now.getTime() - LEASE_MS).toISOString()}::timestamptz))`,
    })
    .returning({ attempts: jobRuns.attempts });
  return row?.attempts ?? null;
}

async function runJob(job: Job, orgId: string, day: string, since: string): Promise<'done' | 'failed' | null> {
  const attempt = await take(orgId, job.key, day);
  if (!attempt) return null;
  const db = await getDb();
  const mine = and(eq(jobRuns.orgId, orgId), eq(jobRuns.job, job.key), eq(jobRuns.day, day), eq(jobRuns.attempts, attempt));
  const beat = setInterval(() => void db.update(jobRuns).set({ beatAt: new Date() }).where(mine).catch(() => {}), MINUTE);
  beat.unref();
  try {
    const cu = await adminContext(orgId);
    if (cu && (await job.wanted(cu))) await job.run(cu, day, since);
    await db.update(jobRuns).set({ status: 'done', finishedAt: new Date(), error: null }).where(mine);
    return 'done';
  } catch (e) {
    if (!(e instanceof Unfinished)) reportError(`${job.key} daily`, e, '', { org: orgId });
    // The reason itself is in Service Status, without personal data.
    const error = e instanceof Unfinished ? e.message.slice(0, 500) : 'Stopped by an error';
    await db.update(jobRuns).set({ status: 'failed', error, nextAt: new Date(Date.now() + waitAfter(attempt)) }).where(mine);
    return 'failed';
  } finally {
    clearInterval(beat);
  }
}

const g = globalThis as unknown as { __vinnoraDaily?: boolean };

/** Runs what is due now in every workspace in use. Call it as often as you like. */
export async function runDailyJobs(): Promise<{ done: number; failed: number }> {
  const out = { done: 0, failed: 0 };
  if (g.__vinnoraDaily) return out;
  g.__vinnoraDaily = true;
  try {
    const db = await getDb();
    const recent = addDays(istDay(), -CATCH_UP_DAYS - 2);
    await db.delete(jobRuns).where(lt(jobRuns.day, addDays(recent, -KEEP_DAYS)));
    await db.delete(signInLimits).where(lt(signInLimits.updatedAt, sql`now() - interval '1 day'`));
    await forgetOldLimits();
    await forgetOldUsage();
    await db.delete(userSessions).where(lt(userSessions.createdAt, sql`now() - interval '30 days'`));
    const lastDone = new Map<string, string>();
    for (const r of await db.select({ orgId: jobRuns.orgId, job: jobRuns.job, day: sql<string>`max(${jobRuns.day})` }).from(jobRuns).where(and(eq(jobRuns.status, 'done'), gte(jobRuns.day, recent))).groupBy(jobRuns.orgId, jobRuns.job)) lastDone.set(`${r.orgId} ${r.job}`, r.day);
    const all = await db.select({ id: orgs.id, timezone: orgs.timezone, subscription: orgs.subscription, platform: orgs.platform, parentOrgId: orgs.parentOrgId }).from(orgs);
    for (const org of all) {
      // A sandbox holds copies of real customers: nothing is sent or made there by itself.
      if (org.parentOrgId || billingBlocked(org.subscription) || (await workspaceSuspended(org))) continue;
      for (const job of JOBS) {
        const { day, hour } = localTime(org.timezone);
        const last = lastDone.get(`${org.id} ${job.key}`);
        if (hour < job.from || hour >= job.until || (last && last >= day)) continue;
        const oldest = addDays(day, -CATCH_UP_DAYS);
        const since = !last ? addDays(day, -1) : last < oldest ? oldest : last;
        const r = await runJob(job, org.id, day, since).catch((e) => {
          reportError(`${job.key} daily`, e, 'starting', { org: org.id });
          return 'failed' as const;
        });
        if (r) out[r]++;
      }
    }
  } finally {
    g.__vinnoraDaily = false;
  }
  return out;
}

/** Runs of the last days that were given up, unless a later day went well. */
export async function dailyProblems(): Promise<{ job: string; workspaces: number }[]> {
  const db = await getDb();
  const r = (await db.execute(sql`
    select j.job, count(distinct j.org_id)::int as workspaces from job_runs j
    where j.day >= ${addDays(istDay(), -3)} and j.attempts >= ${MAX_TRIES}
      and (j.status = 'failed' or (j.status = 'running' and j.beat_at < ${new Date(Date.now() - LEASE_MS).toISOString()}::timestamptz))
      and not exists (select 1 from job_runs l where l.org_id = j.org_id and l.job = j.job and l.day > j.day and l.status = 'done')
    group by j.job order by j.job`)) as unknown as { rows: { job: string; workspaces: number }[] };
  return r.rows;
}
