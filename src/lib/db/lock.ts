/**
 * A named lock shared by every server of the app, for work that must not run twice at once: moving the
 * stock of a product, posting a document to the ledger, changing a workspace's subscription. Held as a
 * row (not a database session), so it works with connection pools and the embedded database, and a
 * server that dies holding one only delays the next caller until it expires. Server-only.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { appLocks } from '@/lib/db/schema';

const held = new AsyncLocalStorage<ReadonlySet<string>>();
const g = globalThis as unknown as { __vinnoraLocks?: Map<string, Promise<void>> };
const queue = (g.__vinnoraLocks ??= new Map());

const HOLD_SECONDS = 60;
const WAIT_MS = 30_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function take(key: string, token: string) {
  const db = await getDb();
  const until = sql`now() + ${`${HOLD_SECONDS} seconds`}::interval`;
  const rows = await db
    .insert(appLocks)
    .values({ key, token, until: until as never })
    .onConflictDoUpdate({ target: appLocks.key, set: { token, until: until as never }, setWhere: sql`${appLocks.until} < now()` })
    .returning({ key: appLocks.key });
  return rows.length > 0;
}

/** Runs `fn` while holding the lock; waits for its turn. A lock already held by this work is not taken again. */
export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const mine = held.getStore();
  if (mine?.has(key)) return fn();
  // Callers in this process wait in line, so only one of them asks the database.
  const before = queue.get(key) ?? Promise.resolve();
  let done!: () => void;
  const turn = new Promise<void>((r) => (done = r));
  const tail = before.then(() => turn);
  queue.set(key, tail);
  await before;
  const token = crypto.randomUUID();
  let renew: ReturnType<typeof setInterval> | undefined;
  try {
    const giveUp = Date.now() + WAIT_MS;
    for (let wait = 20; !(await take(key, token)); wait = Math.min(250, wait * 2)) {
      if (Date.now() > giveUp) throw new Error('Someone else is changing this right now. Please try again in a moment.');
      await sleep(wait);
    }
    const mineOnly = and(eq(appLocks.key, key), eq(appLocks.token, token));
    // Long work keeps its lock.
    renew = setInterval(() => {
      void getDb()
        .then((db) => db.update(appLocks).set({ until: sql`now() + ${`${HOLD_SECONDS} seconds`}::interval` as never }).where(mineOnly))
        .catch(() => {});
    }, (HOLD_SECONDS * 1000) / 3);
    renew.unref?.();
    try {
      return await held.run(new Set([...(mine ?? []), key]), fn);
    } finally {
      await (await getDb()).delete(appLocks).where(mineOnly);
    }
  } finally {
    clearInterval(renew);
    done();
    if (queue.get(key) === tail) queue.delete(key);
  }
}
