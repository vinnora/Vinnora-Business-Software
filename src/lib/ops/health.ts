/** Is the service well? Used by /api/health, the watcher that sends alerts, and Settings → Service Status. Server-only. */
import { readFile, statfs } from 'node:fs/promises';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { emailConfigured } from '@/lib/automation/senders';
import { getDb } from '@/lib/db';
import { serviceState } from '@/lib/db/schema';
import { alertsConfigured } from './alert';
import { dailyProblems, MAX_TRIES } from './daily';

export interface Check {
  name: 'database' | 'updates' | 'disk' | 'scheduler' | 'daily' | 'backup' | 'email' | 'alerts';
  label: string;
  ok: boolean;
  /** What is wrong, or how it stands. No secrets or customer data. */
  note: string;
  /** People can't work while this is wrong. */
  critical?: boolean;
}

const DB_TIMEOUT_MS = 4000;
const DISK_LIMIT = 80;
const SCHEDULER_MINUTES = 15;
const BACKUP_HOURS = 26;

/** The commit this server was built from (next.config.ts); "-changed" when files differed from it. */
export const COMMIT = process.env.VINNORA_COMMIT || 'unknown';

const within = <T>(p: Promise<T>, ms: number) => {
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error('No answer')), ms)))]).finally(() => clearTimeout(t));
};
const ago = (d: Date, now: number) => {
  const m = Math.max(0, Math.round((now - d.getTime()) / 60_000));
  return m < 120 ? `${m} minute${m === 1 ? '' : 's'} ago` : m < 2880 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`;
};

/** Notes how a job that runs on its own went. The backup script writes the "backup" row itself. */
export async function markRun(name: 'scheduler', problem?: string | null) {
  const db = await getDb();
  const now = new Date();
  const set = problem ? { failedAt: now, error: problem.slice(0, 500) } : { okAt: now, error: null };
  await db.insert(serviceState).values({ name, ...set }).onConflictDoUpdate({ target: serviceState.name, set });
}

async function database(): Promise<Check> {
  const c = { name: 'database', label: 'Database', critical: true } as const;
  try {
    const t = Date.now();
    await within(getDb().then((db) => db.execute(sql`select 1`)), DB_TIMEOUT_MS);
    return { ...c, ok: true, note: `Answers in ${Date.now() - t} ms` };
  } catch {
    return { ...c, ok: false, note: 'The database does not answer' };
  }
}

async function updates(): Promise<Check> {
  const c = { name: 'updates', label: 'Database updates', critical: true } as const;
  const journal = JSON.parse(await readFile(path.join(process.cwd(), 'drizzle', 'meta', '_journal.json'), 'utf8')) as { entries: unknown[] };
  const db = await getDb();
  const r = (await db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`)) as unknown as { rows: { n: number }[] };
  const done = Number(r.rows[0]?.n ?? 0);
  const want = journal.entries.length;
  return { ...c, ok: done >= want, note: done >= want ? `All ${want} applied` : `${want - done} of ${want} not applied` };
}

async function disk(): Promise<Check> {
  const s = await statfs(process.cwd());
  const used = Math.round((1 - s.bavail / s.blocks) * 100);
  return { name: 'disk', label: 'Disk space', ok: used <= DISK_LIMIT, note: `${used}% full` };
}

async function lastRun(name: 'scheduler' | 'backup', label: string, maxMinutes: number): Promise<Check> {
  const db = await getDb();
  const [row] = await db.select().from(serviceState).where(eq(serviceState.name, name)).limit(1);
  const now = Date.now();
  if (!row?.okAt) return { name, label, ok: false, note: row?.error ? `Never worked: ${row.error}` : 'Has never run' };
  const late = now - row.okAt.getTime() > maxMinutes * 60_000;
  const failedSince = row.failedAt && row.failedAt > row.okAt ? `. Last try failed: ${row.error ?? 'no reason given'}` : '';
  // A job that fails inside the scheduler reports itself; a backup has nobody else to say so.
  return { name, label, ok: !late && !(name === 'backup' && failedSince), note: `Last worked ${ago(row.okAt, now)}${failedSince}` };
}

async function daily(): Promise<Check> {
  const bad = await dailyProblems();
  return { name: 'daily', label: 'Daily jobs', ok: !bad.length, note: bad.length ? `Given up after ${MAX_TRIES} tries: ${bad.map((b) => `${b.job} in ${b.workspaces} workspace${b.workspaces === 1 ? '' : 's'}`).join(', ')}. They start again tomorrow` : 'None given up' };
}

const soft = (name: Check['name'], label: string, fn: () => Promise<Check>) => fn().catch((): Check => ({ name, label, ok: false, note: 'Could not be checked' }));

export async function checkService(): Promise<Check[]> {
  const db = await database();
  const rest: Check[] = [
    await soft('disk', 'Disk space', disk),
    { name: 'email', label: 'Email', ok: emailConfigured(), note: emailConfigured() ? 'Set up' : 'Off: set RESEND_API_KEY and EMAIL_FROM' },
    { name: 'alerts', label: 'Alerts', ok: alertsConfigured(), note: alertsConfigured() ? 'Set up' : 'Nobody is told when something breaks: set ALERT_WEBHOOK_URL or ALERT_EMAIL' },
  ];
  // Without a database the others would only wait and fail too.
  if (!db.ok) return [db, ...rest];
  return [
    db,
    { ...(await soft('updates', 'Database updates', updates)), critical: true },
    await soft('scheduler', 'Scheduled jobs', () => lastRun('scheduler', 'Scheduled jobs', SCHEDULER_MINUTES)),
    await soft('daily', 'Daily jobs', daily),
    ...(process.env.BACKUP_CHECK === 'off' ? [] : [await soft('backup', 'Backup', () => lastRun('backup', 'Backup', BACKUP_HOURS * 60))]),
    ...rest,
  ];
}

let last: { at: number; checks: Promise<Check[]> } | null = null;
/** For the public address: however often it is asked, the checks run once in five seconds. */
export function recentChecks(): Promise<Check[]> {
  if (!last || Date.now() - last.at > 5000) last = { at: Date.now(), checks: checkService() };
  return last.checks;
}
