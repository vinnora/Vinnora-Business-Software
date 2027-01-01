/**
 * Every test file gets its own empty database: in memory, or on the Postgres server of TEST_DATABASE_URL
 * (as in CI, since that is what runs live). Set before anything asks for the real one.
 */
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll } from 'vitest';
import * as schema from '@/lib/db/schema';

process.env.AUTH_SECRET = 'test-secret-used-only-by-the-automated-tests';
// Nothing leaves the machine: no email, payment, WhatsApp or AI keys.
for (const k of ['RESEND_API_KEY', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'WHATSAPP_TOKEN', 'ANTHROPIC_API_KEY', 'DATABASE_URL', 'APP_URL', 'ALERT_WEBHOOK_URL', 'ALERT_EMAIL', 'SIGNUP_INVITE_CODES']) delete process.env[k];

let tidy: (() => Promise<void>) | undefined;
afterAll(() => tidy?.());

(globalThis as unknown as { __vinnoraDb: Promise<unknown> }).__vinnoraDb = (async () => {
  const server = process.env.TEST_DATABASE_URL;
  if (server) {
    const { Client, Pool } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    const name = `test_${crypto.randomUUID().replaceAll('-', '')}`;
    const admin = new Client({ connectionString: server });
    await admin.connect();
    await admin.query(`create database ${name}`);
    await admin.end();
    const url = new URL(server);
    url.pathname = `/${name}`;
    const pool = new Pool({ connectionString: url.href, max: 10 });
    pool.on('error', () => {});
    tidy = async () => {
      await pool.end();
      const again = new Client({ connectionString: server });
      await again.connect();
      await again.query(`drop database if exists ${name} with (force)`);
      await again.end();
    };
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: path.join(process.cwd(), 'drizzle') });
    return db;
  }
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: path.join(process.cwd(), 'drizzle') });
  return db;
})();
