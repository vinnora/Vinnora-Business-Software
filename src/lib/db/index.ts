/**
 * Database connection. Uses Postgres from DATABASE_URL when set (Neon, Supabase, RDS…); otherwise an
 * embedded PGlite database stored under ./data/pglite, so development needs no database server.
 * Migrations in ./drizzle run once per process before the first query.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema';

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

const g = globalThis as unknown as { __vinnoraDb?: Promise<DB> };

async function connect(): Promise<DB> {
  const migrationsFolder = path.join(process.cwd(), 'drizzle');
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    const db = drizzle(new Pool({ connectionString: url, max: 10 }), { schema });
    await migrate(db, { migrationsFolder });
    return db as unknown as DB;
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

/** The shared database handle (connects and migrates on first use). */
export function getDb(): Promise<DB> {
  if (!g.__vinnoraDb) {
    g.__vinnoraDb = connect().catch((e) => {
      g.__vinnoraDb = undefined;
      throw e;
    });
  }
  return g.__vinnoraDb;
}

export { schema };
