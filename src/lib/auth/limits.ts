/**
 * Limits on guessing passwords and codes, kept in the database so a restart or a second server doesn't
 * reset them. Each try is counted before it is checked, so many at once can't slip through. Once a key
 * has had its tries, every further one waits: 1 minute, then 2, 4, 8… up to an hour. An hour without a
 * try starts afresh. Server-only.
 */
import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { signInLimits } from '@/lib/db/schema';

/** Wrong passwords for one account, from browsers it hasn't been used in. */
export const ACCOUNT_TRIES = 10;
/** From one address: an office shares one, so this is higher. */
export const ADDRESS_TRIES = 100;
export const CODE_TRIES = 5;
export const RESET_TRIES = 5;
const MAX_WAIT_MINUTES = 60;

/** Emails and addresses are kept as fingerprints only. */
export const limitKey = (kind: 'account' | 'device' | 'ip' | 'code' | 'password' | 'reset' | 'reset-code' | 'confirm', who: string) => `${kind}:${createHash('sha256').update(who).digest('base64url').slice(0, 32)}`;

/** Counts a try. Returns the seconds to wait when it isn't allowed now, else 0. */
export async function take(key: string, tries: number): Promise<number> {
  const db = await getDb();
  const t = signInLimits;
  const fresh = sql`coalesce(${t.blockedUntil}, ${t.updatedAt}) < now() - interval '1 hour'`;
  const [counted] = await db
    .insert(t)
    .values({ key, tries: 1 })
    .onConflictDoUpdate({
      target: t.key,
      set: {
        tries: sql`case when ${fresh} then 1 else ${t.tries} + 1 end`,
        blockedUntil: sql`case when not (${fresh}) and ${t.tries} + 1 >= ${tries}::int then now() + least(power(2, least(${t.tries} + 1 - ${tries}::int, 10)), ${MAX_WAIT_MINUTES}::int) * interval '1 minute' end`,
        updatedAt: sql`now()`,
      },
      setWhere: sql`${t.blockedUntil} is null or ${t.blockedUntil} <= now()`,
    })
    .returning({ tries: t.tries });
  if (counted) return 0;
  const [row] = await db.select({ wait: sql<number>`ceil(extract(epoch from ${t.blockedUntil} - now()))::int` }).from(t).where(eq(t.key, key)).limit(1);
  return Math.max(1, row?.wait ?? 1);
}

/** The try was right: forget the wrong ones before it. */
export async function clearLimit(key: string) {
  await (await getDb()).delete(signInLimits).where(eq(signInLimits.key, key));
}

/** The try was right, but others may share the key (one office's address): only it is taken back. */
export async function giveBack(key: string, tries: number) {
  const t = signInLimits;
  await (await getDb())
    .update(t)
    .set({ tries: sql`greatest(${t.tries} - 1, 0)`, blockedUntil: sql`case when ${t.tries} - 1 >= ${tries}::int then ${t.blockedUntil} end` })
    .where(eq(t.key, key));
}

/** "2 minutes" */
export const waitText = (seconds: number) => {
  const m = Math.ceil(seconds / 60);
  return m <= 1 ? 'a minute' : `${m} minutes`;
};
