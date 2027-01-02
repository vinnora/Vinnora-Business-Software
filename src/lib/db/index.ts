/**
 * Database connection. Uses Postgres from DATABASE_URL when set (Neon, Supabase, RDS…); otherwise an
 * embedded PGlite database stored under ./data/pglite, so development needs no database server.
 * Migrations in ./drizzle run once per process before the first query.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { ClientBase } from 'pg';
import { sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { reportError } from '@/lib/ops/report';
import * as schema from './schema';

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

/** A transaction under way, and what to do once it is saved. */
interface Work {
  db: DB;
  open: boolean;
  parent?: Work;
  after: (() => unknown)[];
  /** The step inside it that runs now: steps take turns, as they share one connection. */
  step: Promise<unknown>;
}

const g = globalThis as unknown as { __vinnoraDb?: Promise<DB>; __vinnoraWork?: AsyncLocalStorage<Work | undefined> };
const ambient = (g.__vinnoraWork ??= new AsyncLocalStorage());

/** The transaction this code runs in. Work left running after its transaction ended is in none. */
function current(): Work | undefined {
  let w = ambient.getStore();
  while (w && !w.open) w = w.parent;
  return w;
}

const STATEMENT_TIMEOUT = '2min';
const IDLE_TIMEOUT = '5min';

async function connect(): Promise<DB> {
  const migrationsFolder = path.join(process.cwd(), 'drizzle');
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    // Updating the database may take its time, so it has a connection of its own without the limits below.
    const updates = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10_000 });
    updates.on('error', (e) => console.error('[database] a connection was lost:', e.message));
    await migrate(drizzle(updates, { schema }), { migrationsFolder }).finally(() => updates.end());
    // One stuck query or forgotten transaction must not hold a connection, and its locks, for ever. Set with
    // a query, not as a start-up setting, which the poolers of hosted databases refuse.
    const onConnect = async (c: ClientBase) => void (await c.query(`set statement_timeout = '${STATEMENT_TIMEOUT}'; set idle_in_transaction_session_timeout = '${IDLE_TIMEOUT}'`));
    const pool = new Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 10_000, onConnect });
    // Without this, a database restart ends the whole server: idle connections report it here.
    pool.on('error', (e) => console.error('[database] a connection was lost:', e.message));
    return drizzle(pool, { schema }) as unknown as DB;
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const { migrate } = await import('drizzle-orm/pglite/migrator');
  const dataDir = path.join(process.cwd(), 'data', 'pglite');
  mkdirSync(path.dirname(dataDir), { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  return db as unknown as DB;
}

/**
 * The database handle (connects and migrates on first use). Inside `inTransaction` it is that
 * transaction, so everything a save sets off is saved with it. Ask for it where it is used: a handle
 * kept from outside would write outside the transaction.
 */
export function getDb(): Promise<DB> {
  const w = current();
  return w ? Promise.resolve(w.db) : rootDb();
}

function rootDb(): Promise<DB> {
  if (!g.__vinnoraDb) {
    g.__vinnoraDb = connect().catch((e) => {
      g.__vinnoraDb = undefined;
      throw e;
    });
  }
  return g.__vinnoraDb;
}

const codeOf = (e: unknown): string | undefined => {
  for (let x = e as { code?: unknown; cause?: unknown } | undefined; x; x = x.cause as typeof x) if (typeof x.code === 'string') return x.code;
};
const DEADLOCK = '40P01';
const LOCK_TIMEOUT = '55P03';
const TRIES = 3;

/**
 * Runs `fn` so that all it writes is saved, or none of it. Inside another transaction it is a step of
 * that one: when it fails, only the step is undone, and the caller decides whether the rest goes on.
 * A transaction that got in a knot with another is run again from the start.
 */
export async function inTransaction<T>(fn: () => Promise<T>): Promise<T> {
  const outer = current();
  const run = async (db: DB, before?: (tx: DB) => Promise<unknown>) => {
    const work: Work = { db, open: true, parent: outer, after: [], step: Promise.resolve() };
    const value = await db.transaction(async (tx) => {
      work.db = tx as unknown as DB;
      await before?.(work.db);
      try {
        return await ambient.run(work, fn);
      } finally {
        work.open = false;
      }
    });
    return { value, after: work.after };
  };

  if (outer) {
    const step = outer.step.then(() => run(outer.db));
    outer.step = step.catch(() => {});
    const { value, after } = await step;
    outer.after.push(...after);
    return value;
  }

  const db = await rootDb();
  for (let attempt = 1; ; attempt++) {
    try {
      const { value, after } = await run(db, (tx) => tx.execute(sql`set local lock_timeout = '30s'`));
      for (const job of after) await ambient.run(undefined, async () => job()).catch((e) => reportError('after save', e));
      return value;
    } catch (e) {
      const code = codeOf(e);
      if (code === LOCK_TIMEOUT) throw new Error('Someone else is changing this right now. Please try again in a moment.', { cause: e });
      if (code !== DEADLOCK || attempt >= TRIES) throw e;
      await new Promise((r) => setTimeout(r, 50 * attempt + Math.random() * 100));
    }
  }
}

/** Runs `job` once the transaction under way is saved, and not at all if it is undone. Outside one, now. */
export async function afterCommit(job: () => unknown): Promise<void> {
  const w = current();
  if (w) w.after.push(job);
  else await job();
}

/** Runs `fn` apart from any transaction under way: what it writes stays when that one is undone. */
export const outsideTransaction = <T>(fn: () => Promise<T>): Promise<T> => ambient.run(undefined, fn);

export const inTransactionNow = () => Boolean(current());

/** An extra that may fail without stopping the save: its own writes are undone and the error is logged. */
export async function attempt<T>(what: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await inTransaction(fn);
  } catch (e) {
    reportError('extra step', e, what);
  }
}

export { schema };
