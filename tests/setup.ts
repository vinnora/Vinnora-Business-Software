/** Every test file gets its own empty in-memory database. Set before anything asks for the real one. */
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from '@/lib/db/schema';

process.env.AUTH_SECRET = 'test-secret-used-only-by-the-automated-tests';
// Nothing leaves the machine: no email, payment, WhatsApp or AI keys.
for (const k of ['RESEND_API_KEY', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'WHATSAPP_TOKEN', 'ANTHROPIC_API_KEY', 'DATABASE_URL', 'APP_URL']) delete process.env[k];

(globalThis as unknown as { __vinnoraDb: Promise<unknown> }).__vinnoraDb = (async () => {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: path.join(process.cwd(), 'drizzle') });
  return db;
})();
