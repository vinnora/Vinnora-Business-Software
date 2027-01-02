/** Running the service: someone is told when it breaks, and bounced addresses are left alone. */
import { createHmac } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as cron } from '@/app/api/cron/marketing/route';
import { GET as health } from '@/app/api/health/route';
import { POST as resend } from '@/app/api/m/resend/route';
import { signup } from '@/lib/auth/actions';
import { mayCreateWorkspace } from '@/lib/auth/invitation';
import { sendEmail } from '@/lib/automation/senders';
import { getDb, inTransaction } from '@/lib/db';
import { emailBlocks, serviceErrors, serviceState } from '@/lib/db/schema';
import { sendMail } from '@/lib/marketing/senders';
import { checkService } from '@/lib/ops/health';
import { reportError, withoutPersonalData } from '@/lib/ops/report';
import { watcher } from '@/lib/ops/watch';

interface Sent {
  url: string;
  body: string;
}
let sent: Sent[] = [];
const alerts = () => sent.filter((s) => s.url === 'https://ntfy.sh/test-topic');
const mails = () => sent.filter((s) => s.url.includes('api.resend.com')).map((s) => JSON.parse(s.body));
const req = (path: string, auth?: string) => Object.assign(new Request(`http://localhost${path}`, { headers: auth ? { authorization: `Bearer ${auth}` } : {} }), { nextUrl: new URL(`http://localhost${path}`) }) as never;

beforeEach(async () => {
  sent = [];
  (globalThis as { __vinnoraAlerts?: number[] }).__vinnoraAlerts = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: String(init.body) });
    return new Response('{"id":"mail-1"}');
  });
  vi.stubEnv('ALERT_WEBHOOK_URL', 'https://ntfy.sh/test-topic');
  vi.stubEnv('CRON_SECRET', 'cron-secret');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const db = await getDb();
  for (const t of [serviceErrors, serviceState, emailBlocks]) await db.delete(t);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const rows = async () => (await getDb()).select().from(serviceErrors);

describe('a failure', () => {
  it('is recorded once with a count, and alerts once', async () => {
    for (let i = 0; i < 3; i++) {
      reportError('finance daily', new Error(`Invoice ${i} could not be posted`));
      await vi.waitFor(async () => expect((await rows())[0]?.count).toBe(i + 1));
    }
    expect(await rows()).toHaveLength(1);
    await vi.waitFor(() => expect(alerts()).toHaveLength(1));
    expect(alerts()[0].body).toContain('finance daily failed');
  });

  it('is kept when the save it happened in is undone', async () => {
    await inTransaction(async () => {
      reportError('billing', new Error('No invoice'));
      throw new Error('undo');
    }).catch(() => {});
    await vi.waitFor(async () => expect(await rows()).toHaveLength(1));
  });

  it('that a person has to correct does not alert', async () => {
    reportError('inventory', Object.assign(new Error('Pick a warehouse'), { status: 400 }));
    await vi.waitFor(async () => expect(await rows()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    // Another test's alert may still arrive.
    expect(alerts().filter((a) => a.body.includes('inventory'))).toHaveLength(0);
  });

  it('carries no personal data', async () => {
    const query = Object.assign(new Error('Failed query: insert into x values ($1)\nparams: Asha Rao,9876543210'), { cause: new Error('duplicate key for asha@example.in, PAN ABCDE1234F, phone +91 98765 43210') });
    reportError('records', query);
    await vi.waitFor(async () => expect(await rows()).toHaveLength(1));
    const all = JSON.stringify(await rows());
    for (const x of ['Asha', 'asha@', 'ABCDE1234F', '43210']) expect(all).not.toContain(x);
    expect(withoutPersonalData('postgres://user:pa55@db/x token eyJhbGciOiJIUzI1NiJ9abcdefgh1')).toBe('postgres://[login]@db/x token [key]');
  });

  it('still alerts when the database is what broke', async () => {
    const g = globalThis as unknown as { __vinnoraDb: Promise<unknown> };
    const real = g.__vinnoraDb;
    try {
      g.__vinnoraDb = Promise.resolve({ execute: () => Promise.reject(new Error('ECONNREFUSED')), insert: () => { throw new Error('ECONNREFUSED'); } });
      reportError('request', new Error('ECONNREFUSED'));
      await vi.waitFor(() => expect(alerts()).toHaveLength(1));
      expect((await checkService())[0]).toMatchObject({ name: 'database', ok: false });
    } finally {
      g.__vinnoraDb = real;
    }
  });
});

describe('the health address', () => {
  it('tells strangers only the names of what is wrong', async () => {
    const plain = await health(req('/api/health'));
    expect(plain.status).toBe(200);
    expect(Object.keys(await plain.json()).sort()).toEqual(['commit', 'ok', 'problems']);
    const all = await health(req('/api/health?all=1'));
    expect(all.status).toBe(503);
    expect((await all.json()).problems).toEqual(expect.arrayContaining(['scheduler', 'backup', 'email']));
    expect(JSON.stringify(await (await health(req('/api/health', 'cron-secret'))).json())).toContain('Database updates');
  });

  it('knows when the scheduler and the backup last worked', async () => {
    const find = async (name: string) => (await checkService()).find((c) => c.name === name)!;
    expect((await find('scheduler')).ok).toBe(false);
    expect((await cron(req('/api/cron/marketing'))).status).toBe(401);
    expect((await cron(req('/api/cron/marketing', 'cron-secret'))).status).toBe(200);
    expect((await find('scheduler')).ok).toBe(true);
    const db = await getDb();
    await db.insert(serviceState).values({ name: 'backup', okAt: new Date(Date.now() - 20 * 3600_000) });
    expect((await find('backup')).ok).toBe(true);
    await db.update(serviceState).set({ failedAt: new Date(), error: 'Failed while copying it off this server' }).where(eq(serviceState.name, 'backup'));
    expect(await find('backup')).toMatchObject({ ok: false, note: expect.stringContaining('copying it off') });
    await db.update(serviceState).set({ failedAt: null, okAt: sql`now() - interval '30 hours'` }).where(eq(serviceState.name, 'backup'));
    expect((await find('backup')).ok).toBe(false);
  });

  it('alerts on the second failed look, once, and when it is well again', async () => {
    const told: string[] = [];
    const look = watcher(0, async (title) => told.push(title));
    const at = 10 * 3600_000;
    const db = (ok: boolean) => [{ name: 'database' as const, label: 'Database', ok, note: '' }];
    await look(db(false), at);
    expect(told).toEqual([]);
    for (let i = 1; i < 5; i++) await look(db(false), at + i * 60_000);
    expect(told).toEqual(['Database needs attention']);
    await look(db(true), at + 6 * 60_000);
    expect(told[1]).toBe('Database is well again');
  });
});

describe('an address that bounced', () => {
  const event = (type: string, bounce?: string) => {
    const secret = Buffer.from('signing-secret').toString('base64');
    vi.stubEnv('RESEND_WEBHOOK_SECRET', `whsec_${secret}`);
    const body = JSON.stringify({ type, data: { email_id: 'x', to: ['Gone@Example.test'], bounce: bounce && { type: bounce, message: 'No such user' } } });
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac('sha256', Buffer.from(secret, 'base64')).update(`id.${ts}.${body}`).digest('base64');
    return resend(new Request('http://localhost/', { method: 'POST', body, headers: { 'svix-id': 'id', 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` } }));
  };
  const mail = (to: string[], more = {}) => sendEmail({ org: null, fromName: 'A', to, subject: 's', text: 't', ...more });
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 'test');
    vi.stubEnv('EMAIL_FROM', 'no-reply@example.test');
  });

  it('gets no more email, and the others still do', async () => {
    await event('email.bounced', 'Transient');
    expect((await mail(['gone@example.test'])).status).toBe('done');
    await event('email.bounced', 'Permanent');
    sent = [];
    expect(await mail(['gone@example.test'])).toMatchObject({ status: 'skipped', message: expect.stringContaining('gone@example.test') });
    expect((await sendMail(crypto.randomUUID(), {}, { fromName: 'A', to: 'gone@example.test', subject: 's', html: 'h', text: 't' })).status).toBe('failed');
    expect(mails()).toEqual([]);
    expect((await mail(['gone@example.test', 'here@example.test'])).status).toBe('done');
    expect(mails()[0].to).toEqual(['here@example.test']);
  });

  it('after a spam report still gets a password reset', async () => {
    await event('email.complained');
    expect((await mail(['gone@example.test'])).status).toBe('skipped');
    expect((await mail(['gone@example.test'], { account: true })).status).toBe('done');
  });
});

it('sign-up needs a code while it is by invitation', async () => {
  expect(mayCreateWorkspace('')).toBe(true);
  vi.stubEnv('SIGNUP_INVITE_CODES', 'FRIENDS-1, PILOT-2');
  expect(mayCreateWorkspace(' PILOT-2 ')).toBe(true);
  for (const code of ['', 'PILOT', 'FRIENDS-1, PILOT-2']) expect(mayCreateWorkspace(code)).toBe(false);
  const form = new FormData();
  form.set('invite', 'wrong');
  expect((await signup(undefined, form))?.error).toContain('invitation only');
});
