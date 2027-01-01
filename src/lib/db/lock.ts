/**
 * A named lock shared by every server of the app, for work that must not run twice at once: moving the
 * stock of a product, posting a document to the ledger. The work runs in a transaction, and the lock is
 * held until that transaction ends, so whoever is next sees all of it. Server-only.
 */
import { sql } from 'drizzle-orm';
import { getDb, inTransaction } from '@/lib/db';

/** Runs `fn` while holding the lock; waits for its turn. Work that already holds it just goes on. */
export function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  return inTransaction(async () => {
    await (await getDb()).execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    return fn();
  });
}
