/** An email is used only once its owner has confirmed it, and a Google account is known by its own id (SEC-08). */
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as googleBack } from '@/app/api/auth/google/callback/route';
import { confirmEmail, login, requestPasswordReset, resetPassword, signup, submitResetCode } from '@/lib/auth/actions';
import { getCurrentUser } from '@/lib/auth/current';
import { confirmToken } from '@/lib/auth/email-confirm';
import { GOOGLE_STATE_COOKIE, pendingGoogleSignup } from '@/lib/auth/google';
import { resetCodeEmail, resetToken } from '@/lib/auth/password-reset';
import { createSession } from '@/lib/auth/session';
import { auditEvents, signInLimits, users } from '@/lib/db/schema';
import { updateMyProfile } from '@/lib/profile/actions';
import { cloneWorkspace } from '@/lib/sandbox/clone';
import { saveUser } from '@/lib/security/actions';
import { workspace } from './helpers';

const web = vi.hoisted(() => ({ jar: new Map<string, string>(), mail: [] as { to: string[]; subject: string; text: string }[], sends: 'done' as 'done' | 'failed' }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (web.jar.has(k) ? { name: k, value: web.jar.get(k)! } : undefined),
    set: (k: string, v: string) => void web.jar.set(k, v),
    delete: (k: string | { name: string }) => void web.jar.delete(typeof k === 'string' ? k : k.name),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '203.0.113.9', 'user-agent': 'Test' }),
}));
vi.mock('next/server', async () => (await import('../node_modules/next/server.js')).default);
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
class Went extends Error {
  constructor(public to: string) {
    super(`Went to ${to}`);
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Went(to);
  },
}));
vi.mock('@/lib/automation/senders', async (original) => ({
  ...(await original<typeof import('@/lib/automation/senders')>()),
  sendEmail: async (m: { to: string[]; subject: string; text: string }) => {
    if (web.sends === 'done') web.mail.push(m);
    return { status: web.sends, message: 'x' };
  },
}));

const PASSWORD = 'Right-password-1';
const HASH = bcrypt.hashSync(PASSWORD, 4);
let w: Awaited<ReturnType<typeof workspace>>;
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const went = async (p: Promise<unknown>) => p.catch((e) => (e instanceof Went ? e.to : Promise.reject(e)));
const signIn = (email: string, password = PASSWORD) => went(login(undefined, form({ email, password, next: '/app/crm' })));
const signedIn = async () => (await getCurrentUser())?.user.email ?? null;
const confirm = (token: string) => went(confirmEmail(undefined, form({ token })));
const address = () => `${crypto.randomUUID()}@example.test`;
const row = async (id: string) => (await w.db.select().from(users).where(eq(users.id, id)))[0];
const byEmail = async (email: string) => (await w.db.select().from(users).where(eq(users.email, email)))[0];
/** The link in the last email to this address. */
const linkTo = (email: string) => {
  const m = web.mail.filter((x) => x.to.includes(email)).at(-1);
  return decodeURIComponent(/confirm-email\?token=(\S+)/.exec(m?.text ?? '')?.[1] ?? '');
};
const person = async (profile = 'Standard User') => {
  const cu = await w.person(profile);
  await w.db.update(users).set({ passwordHash: HASH }).where(eq(users.id, cu.user.id));
  return row(cu.user.id);
};
const signUp = (email: string) => went(signup(undefined, form({ name: 'Asha Rao', email, password: PASSWORD, company: 'Asha Works', state: 'Karnataka', industry: 'other', sells: 'goods', apps: 'crm', plan: 'standard', months: '12', users: '1' })));

/** Google sends the browser back with this account. */
async function google(sub: string, email: string) {
  vi.stubGlobal('fetch', async (url: string) => Response.json(String(url).includes('token') ? { access_token: 't' } : { sub, email, email_verified: true, name: 'Asha Rao' }));
  try {
    const state = encodeURIComponent(JSON.stringify({ nonce: 'n', next: '/app/crm' }));
    const res = await googleBack(new NextRequest('http://localhost/api/auth/google/callback?code=c&state=n', { headers: { cookie: `${GOOGLE_STATE_COOKIE}=${state}` } }));
    const to = new URL(res.headers.get('location')!);
    return to.pathname + to.search;
  } finally {
    vi.unstubAllGlobals();
  }
}

beforeEach(async () => {
  web.jar = new Map();
  web.mail = [];
  web.sends = 'done';
  vi.stubEnv('GOOGLE_CLIENT_ID', 'x');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'x');
  w = await workspace();
  await w.db.delete(signInLimits);
});
afterEach(() => vi.unstubAllEnvs());

describe('signing up', () => {
  it('lets nobody in until the emailed link is used', async () => {
    const email = address();
    expect(await signUp(email)).toBe('/login?created=1');
    const first = linkTo(email);
    expect(first).toBeTruthy();
    expect(await signIn(email)).toMatchObject({ error: expect.stringContaining('Confirm your email first') });
    expect(await signedIn()).toBeNull();
    expect(web.mail).toHaveLength(2);
    expect(await confirm('made up')).toMatchObject({ error: expect.stringContaining('expired') });
    expect(await confirm(first)).toBe('/login?confirmed=1');
    // Its owner is an administrator, so a code comes next.
    expect(await signIn(email)).toBe('/login/two-step');
  });

  it('sends only a few links', async () => {
    const email = address();
    await signUp(email);
    for (let i = 0; i < 6; i++) await signIn(email);
    expect(await signIn(email)).toMatchObject({ error: expect.stringContaining('several links') });
    expect(web.mail.length).toBeLessThanOrEqual(5);
  });

  it('says so when the email could not be sent', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_URL', 'https://crm.example.test');
    web.sends = 'failed';
    const email = address();
    expect(await signUp(email)).toBe('/login?created=unsent');
    expect(await signIn(email)).toMatchObject({ error: expect.stringContaining('could not be sent') });
  });

  it('with someone else’s email gives way to its owner, who resets the password', async () => {
    const email = address();
    await signUp(email);
    const theirs = linkTo(email);
    expect(await went(resetPassword(undefined, form({ token: await resetToken(await byEmail(email)), password: 'Owners-password-2', confirm: 'Owners-password-2' })))).toBe('/login?reset=1');
    expect(await signIn(email)).toMatchObject({ error: 'Email or password is incorrect' });
    expect(await confirm(theirs)).toMatchObject({ error: expect.any(String) });
    expect(await signIn(email, 'Owners-password-2')).toBe('/login/two-step');
  });
});

describe('a forgotten password', () => {
  const ask = (email: string) => requestPasswordReset(undefined, form({ email }));
  const type = (code: string) => went(submitResetCode(undefined, form({ code })));
  const codeIn = (i = -1) => /code is (\d{6})/.exec(web.mail.at(i)!.text)![1];
  const choose = (to: unknown) => went(resetPassword(undefined, form({ token: decodeURIComponent(String(to).split('token=')[1]), password: 'New-password-5', confirm: 'New-password-5' })));
  const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

  it('is reset with the code or the link from one email, once', async () => {
    const u = await person();
    await ask(u.email);
    expect(web.mail).toMatchObject([{ to: [u.email], text: expect.stringContaining('/reset-password?token=') }]);
    const code = codeIn();
    expect(await type(wrong(code))).toMatchObject({ error: expect.stringContaining('not right') });
    const to = await type(`${code.slice(0, 3)} ${code.slice(3)}`);
    expect(to).toMatch(/^\/reset-password\?token=/);
    expect(await type(code)).toMatchObject({ error: expect.stringContaining('expired') });
    expect(await choose(to)).toBe('/login?reset=1');
    expect(await signIn(u.email, 'New-password-5')).toBe('/app/crm');
    // The link in the same email is used up too.
    expect(await choose(/reset-password\?token=\S+/.exec(web.mail[0].text)![0])).toMatchObject({ error: expect.stringContaining('expired') });
  });

  it('takes the code only in the browser that asked, a few times, and only the newest', async () => {
    const u = await person();
    await ask(u.email);
    const mine = web.jar;
    const first = codeIn();
    web.jar = new Map();
    expect(await type(first)).toMatchObject({ error: expect.stringContaining('expired') });
    web.jar = mine;
    await ask(u.email);
    if (codeIn() !== first) expect(await type(first)).toMatchObject({ error: expect.stringContaining('not right') });
    for (let i = 0; i < 5; i++) await type(wrong(codeIn()));
    expect(await type(codeIn())).toMatchObject({ error: expect.stringContaining('Too many wrong codes') });
  });

  it('does not take a code after 10 minutes, or once the password changed', async () => {
    const u = await person();
    await ask(u.email);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 });
    try {
      expect(await type(codeIn())).toMatchObject({ error: expect.stringContaining('expired') });
    } finally {
      vi.useRealTimers();
    }
    await ask(u.email);
    await w.db.update(users).set({ passwordHash: bcrypt.hashSync('Changed-6', 4) }).where(eq(users.id, u.id));
    expect(await type(codeIn())).toMatchObject({ error: expect.stringContaining('expired') });
  });

  it('looks the same for an email nobody has, and sends only a few emails', async () => {
    const u = await person();
    const nobody = address();
    expect(await ask(nobody)).toEqual({ message: 'Sent', fields: { email: nobody } });
    expect(await resetCodeEmail()).toBe(nobody);
    expect(web.mail).toHaveLength(0);
    expect(await type('123456')).toMatchObject({ error: expect.stringContaining('not right') });
    for (let i = 0; i < 5; i++) expect(await ask(u.email)).toMatchObject({ message: 'Sent' });
    expect(await ask(u.email)).toMatchObject({ error: expect.stringContaining('several emails') });
    expect(web.mail).toHaveLength(5);
  });
});

describe('changing your email', () => {
  const details = { name: 'Asha Rao', phone: '', title: 'Buyer' };

  it('needs the password, and the new address to confirm', async () => {
    const u = await person();
    const to = address();
    await signIn(u.email);
    expect(await updateMyProfile({ ...details, email: to })).toMatchObject({ ok: false, error: expect.stringContaining('password') });
    expect(await updateMyProfile({ ...details, email: to, password: 'wrong' })).toMatchObject({ ok: false });
    expect(web.mail).toHaveLength(0);
    expect(await updateMyProfile({ ...details, email: to, password: PASSWORD })).toMatchObject({ ok: true, message: expect.stringContaining(to) });
    expect(await row(u.id)).toMatchObject({ email: u.email, title: 'Buyer' });
    expect(await signedIn()).toBe(u.email);

    const link = linkTo(to);
    expect(await confirm(link)).toBe('/login?confirmed=changed');
    expect((await row(u.id)).email).toBe(to);
    expect(await signedIn()).toBeNull();
    expect(web.mail.at(-1)).toMatchObject({ to: [u.email], text: expect.stringContaining(to) });
    expect(await confirm(link)).toMatchObject({ error: expect.any(String) });
    expect(await signIn(to)).toBe('/app/crm');
  });

  it('is refused when someone took the address meanwhile, or the password changed', async () => {
    const u = await person();
    const to = address();
    const link = await confirmToken(u, to);
    const other = await person();
    await w.db.update(users).set({ email: to }).where(eq(users.id, other.id));
    expect(await confirm(link)).toMatchObject({ error: expect.stringContaining('already uses') });
    const second = await confirmToken(u, address());
    await w.db.update(users).set({ passwordHash: bcrypt.hashSync('New-password-3', 4) }).where(eq(users.id, u.id));
    expect(await confirm(second)).toMatchObject({ error: expect.stringContaining('expired') });
    expect((await row(u.id)).email).toBe(u.email);
  });

  it('is not involved in saving the other details', async () => {
    const u = await person();
    await signIn(u.email);
    expect(await updateMyProfile({ ...details, email: u.email.toUpperCase() })).toMatchObject({ ok: true });
    expect(web.mail).toHaveLength(0);
  });

  it('by an administrator tells the old address, and is not a way round for their own', async () => {
    const admin = await person('Administrator');
    const u = await person();
    await w.db.update(users).set({ googleSub: `g-${u.id}` }).where(eq(users.id, u.id));
    // As if they had given their code.
    const { enrol } = await import('@/lib/auth/two-step');
    const { codeAt, newSecret, stepAt } = await import('@/lib/auth/totp');
    const secret = newSecret();
    await enrol(admin, secret, codeAt(secret, stepAt()));
    await createSession({ userId: admin.id, orgId: w.orgId, twoStep: true });
    const to = address();
    expect(await saveUser(u.id, { name: u.name, email: to, profileId: u.profileId! })).toMatchObject({ ok: true });
    expect(await row(u.id)).toMatchObject({ email: to, googleSub: null });
    expect(web.mail).toMatchObject([{ to: [u.email], text: expect.stringContaining(to) }]);
    expect(await saveUser(admin.id, { name: admin.name, email: address(), profileId: admin.profileId! })).toMatchObject({ ok: false, error: expect.stringContaining('your profile') });
  });
});

describe('Google', () => {
  it('does not let a new Google account with the same email in without the password once', async () => {
    const u = await person();
    const [mine, next] = [crypto.randomUUID(), crypto.randomUUID()];
    expect(await google(mine, u.email)).toBe('/login?error=google-connect');
    expect(await signedIn()).toBeNull();
    expect(await signIn(u.email)).toBe('/app/crm');
    expect((await row(u.id)).googleSub).toBe(mine);
    web.jar = new Map();
    expect(await google(mine, u.email)).toBe('/app/crm');
    // The address passes to someone else, who opens a Google account with it.
    web.jar = new Map();
    expect(await google(next, u.email)).toBe('/login?error=google-connect');
    expect(await signedIn()).toBeNull();
  });

  it('only connects to the user whose email it has', async () => {
    const a = await person();
    const b = await person();
    expect(await google(crypto.randomUUID(), a.email)).toBe('/login?error=google-connect');
    await signIn(b.email);
    expect((await row(b.id)).googleSub).toBeNull();
    expect((await row(a.id)).googleSub).toBeNull();
  });

  it('still lets in people who signed in with Google before accounts were kept', async () => {
    const u = await person();
    const sub = crypto.randomUUID();
    await w.db.insert(auditEvents).values({ orgId: w.orgId, category: 'sign-in', action: 'sign-in.succeeded', summary: 'x', details: { method: 'google' }, actorId: u.id, actorName: u.name, actorEmail: u.email });
    expect(await google(sub, u.email)).toBe('/app/crm');
    expect((await row(u.id)).googleSub).toBe(sub);
  });

  it('signs up without a confirmation email, and its account is kept', async () => {
    const email = address();
    const sub = crypto.randomUUID();
    expect(await google(sub, email)).toBe('/signup?google=1');
    expect(await pendingGoogleSignup()).toMatchObject({ sub });
    expect(await signUp(email)).toBe('/login?created=google');
    expect(await byEmail(email)).toMatchObject({ emailUnconfirmed: false, googleSub: sub });
    expect(web.mail).toHaveLength(0);
    expect(await google(sub, email)).toBe('/login/two-step');
  });

  it('accounts stay out of a sandbox copy', async () => {
    const u = await person();
    await w.db.update(users).set({ googleSub: crypto.randomUUID() }).where(eq(users.id, u.id));
    const { orgId } = await cloneWorkspace(w.orgId, 'uat');
    expect((await w.db.select().from(users).where(eq(users.orgId, orgId))).every((x) => x.googleSub === null)).toBe(true);
  });
});
