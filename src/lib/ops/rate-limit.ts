/**
 * How often something may be done in a stretch of time, for forms anyone can open. Counted in the
 * database, so a restart or a second server doesn't start the count again. Server-only.
 */
import { createHash } from 'node:crypto';
import { eq, lt, sql } from 'drizzle-orm';
import { headers } from 'next/headers';
import { clientIp } from '@/lib/auth/sharing';
import { getDb } from '@/lib/db';
import { rateLimits } from '@/lib/db/schema';

/** Counts a try; false once there were `max` in `minutes` from the first. */
export async function within(key: string, max: number, minutes: number): Promise<boolean> {
  const t = rateLimits;
  const gone = sql`${t.expiresAt} <= now()`;
  const ends = sql`now() + ${`${minutes} minutes`}::interval`;
  const [row] = await (await getDb())
    .insert(t)
    .values({ key, used: 1, expiresAt: ends as never })
    .onConflictDoUpdate({ target: t.key, set: { used: sql`case when ${gone} then 1 else ${t.used} + 1 end`, expiresAt: sql`case when ${gone} then ${ends} else ${t.expiresAt} end` } })
    .returning({ used: t.used });
  return row.used <= max;
}

/** That try doesn't count after all. */
export async function uncount(key: string) {
  await (await getDb()).update(rateLimits).set({ used: sql`greatest(${rateLimits.used} - 1, 0)` }).where(eq(rateLimits.key, key));
}

export async function forgetOldLimits() {
  await (await getDb()).delete(rateLimits).where(lt(rateLimits.expiresAt, sql`now()`));
}

/** Addresses are kept as fingerprints only. */
const mark = (s: string) => createHash('sha256').update(s.trim().toLowerCase()).digest('base64url').slice(0, 24);

const WAIT = 'Too many tries from your connection. Please wait a few minutes and try again.';

/** Per connection in 10 minutes, per address written to in an hour, and per workspace in an hour. */
const PER_IP = 10;
const PER_ADDRESS = 5;
const PER_WORKSPACE = 200;

/**
 * Counts a try at a public form. Returns what to tell the person when there were too many, else null.
 * `address`: the email the form will write to, so it can't be used to flood somebody's inbox.
 */
export async function publicLimit(form: string, orgId: string, o: { address?: string; perIp?: number; perWorkspace?: number; ip?: string | null } = {}): Promise<string | null> {
  const ip = o.ip !== undefined ? o.ip : clientIp(await headers());
  if (ip && !(await within(`${form}:${orgId}:ip:${mark(ip)}`, o.perIp ?? PER_IP, 10))) return WAIT;
  if (o.address && !(await within(`to:${mark(o.address)}`, PER_ADDRESS, 60))) return 'We have written to this address several times already. Please try again in an hour.';
  if (!(await within(`${form}:${orgId}`, o.perWorkspace ?? PER_WORKSPACE, 60))) return 'This page is very busy. Please try again later.';
  return null;
}
