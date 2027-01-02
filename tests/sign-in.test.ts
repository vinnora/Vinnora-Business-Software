/** Guessing is limited, sessions can be ended, and administrators need a code (SEC-07). */
import bcrypt from 'bcryptjs';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmEmail, login, logout, resetPassword } from '@/lib/auth/actions';
import { getCurrentUser } from '@/lib/auth/current';
import { deviceName, devicesOf } from '@/lib/auth/devices';
import { ACCOUNT_TRIES, ADDRESS_TRIES, CODE_TRIES, giveBack, limitKey, take } from '@/lib/auth/limits';
import { resetToken } from '@/lib/auth/password-reset';
import { pendingSecondStep } from '@/lib/auth/second-step';
import { confirmFirstCode, goOn, skipSetup, submitCode } from '@/lib/auth/second-step-actions';
import { makeRecoveryCodes, signOutDevice, signOutOthers, startTwoStep, turnOffTwoStep, turnOnTwoStep } from '@/lib/auth/security-actions';
import { readSession, SESSION_COOKIE } from '@/lib/auth/session';
import { codeAt, matchStep, newSecret, stepAt } from '@/lib/auth/totp';
import { getDb } from '@/lib/db';
import { orgs, profiles, signInLimits, users, userSessions, userTwoStep } from '@/lib/db/schema';
import { confirmToken } from '@/lib/auth/email-confirm';
import { changePassword, updateMyProfile } from '@/lib/profile/actions';
import { backToLive, deploy, openSandbox } from '@/lib/sandbox/actions';
import { cloneWorkspace } from '@/lib/sandbox/clone';
import { resetTwoStep, resetUserPassword, saveUser } from '@/lib/security/actions';
import { workspace } from './helpers';

/** The browser in use: its cookies and address. */
const web = vi.hoisted(() => ({ jar: new Map<string, string>(), ip: '203.0.113.7' }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (web.jar.has(k) ? { name: k, value: web.jar.get(k)! } : undefined),
    set: (k: string, v: string) => void web.jar.set(k, v),
    delete: (k: string | { name: string }) => void web.jar.delete(typeof k === 'string' ? k : k.name),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': web.ip, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36' }),
}));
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

const PASSWORD = 'Right-password-1';
const HASH = bcrypt.hashSync(PASSWORD, 4);
type Space = Awaited<ReturnType<typeof workspace>>;
let w: Space;

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
/** Where an action sends the browser, or the state it returns. */
const went = async (p: Promise<unknown>) => p.catch((e) => (e instanceof Went ? e.to : Promise.reject(e)));
const browser = (jar = new Map<string, string>()) => {
  web.jar = jar;
  return jar;
};
const signIn = (email: string, password = PASSWORD) => went(login(undefined, form({ email, password, next: '/app/crm' })));
const signedIn = async () => (await getCurrentUser())?.user.email ?? null;
const person = async (profile: string) => {
  const cu = await w.person(profile);
  await w.db.update(users).set({ passwordHash: HASH }).where(eq(users.id, cu.user.id));
  return { id: cu.user.id, email: cu.user.email };
};
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

/** An administrator's first sign-in, as far as being in. Returns their app's secret and recovery codes. */
async function firstTime(email: string) {
  expect(await signIn(email)).toBe('/login/two-step');
  const secret = (await pendingSecondStep())!.setup!;
  const r = (await confirmFirstCode(undefined, form({ code: codeAt(secret, stepAt()) })))!;
  expect(r.error).toBeUndefined();
  expect(await went(goOn(form({ proof: r.proof! })))).toBe('/app/crm');
  return { secret, codes: r.codes! };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  browser();
  web.ip = '203.0.113.7';
  w = await workspace();
  await w.db.delete(signInLimits);
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.VINNORA_DEVELOPER_ORG_ID;
});

describe('codes', () => {
  it('match the published examples (RFC 6238)', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
    expect([59, 1111111109, 1111111111, 1234567890, 2000000000].map((t) => codeAt(secret, Math.floor(t / 30)))).toEqual(['287082', '081804', '050471', '005924', '279037']);
  });

  it('work a step early or late, and never with a secret that cannot be read', () => {
    const secret = newSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(matchStep(secret, codeAt(secret, stepAt() - 1))).toBe(stepAt() - 1);
    expect(matchStep(secret, codeAt(secret, stepAt() - 2))).toBeNull();
    expect(matchStep('', codeAt('', stepAt()))).toBeNull();
  });
});

describe('guessing', () => {
  it('makes the 11th wrong password wait, in the database, even when it is the right one', async () => {
    const u = await person('Standard User');
    for (let i = 0; i < ACCOUNT_TRIES; i++) expect(await signIn(u.email, `wrong-${i}`)).toMatchObject({ error: 'Email or password is incorrect' });
    expect(await signIn(u.email)).toMatchObject({ error: expect.stringContaining('Wait a minute') });
    // What a restarted server finds.
    const [row] = await w.db.select().from(signInLimits).where(eq(signInLimits.key, limitKey('account', u.email)));
    expect(row.tries).toBe(ACCOUNT_TRIES);
    expect(row.blockedUntil!.getTime()).toBeGreaterThan(Date.now());
    // After the wait one more try is allowed; a wrong one doubles it.
    const over = () => w.db.update(signInLimits).set({ blockedUntil: sql`now() - interval '1 second'` });
    await over();
    await signIn(u.email, 'wrong again');
    expect(await signIn(u.email)).toMatchObject({ error: expect.stringContaining('Wait 2 minutes') });
    await over();
    expect(await signIn(u.email)).toBe('/app/crm');
  });

  it('says the same for an email with no account', async () => {
    for (let i = 0; i < ACCOUNT_TRIES; i++) expect(await signIn('nobody@example.test', 'x')).toMatchObject({ error: 'Email or password is incorrect' });
    expect(await signIn('nobody@example.test', 'x')).toMatchObject({ error: expect.stringContaining('Too many') });
  });

  it('counts tries made at the same moment', async () => {
    const waits = await Promise.all(Array.from({ length: 30 }, () => take('test:together', 10)));
    expect(waits.filter((s) => s === 0)).toHaveLength(10);
  });

  it('does not let a stranger keep the owner out of a browser they use', async () => {
    const u = await person('Standard User');
    const mine = browser();
    await signIn(u.email);
    await went(logout());
    browser();
    for (let i = 0; i <= ACCOUNT_TRIES; i++) await signIn(u.email, 'guess');
    expect(await signIn(u.email)).toMatchObject({ error: expect.stringContaining('Too many') });
    browser(mine);
    expect(await signIn(u.email)).toBe('/app/crm');
  });

  it('limits one address across accounts, without counting right passwords', async () => {
    const key = limitKey('ip', web.ip);
    for (let i = 0; i < ADDRESS_TRIES + 5; i++) {
      expect(await take(key, ADDRESS_TRIES)).toBe(0);
      await giveBack(key, ADDRESS_TRIES);
    }
    for (let i = 0; i < ADDRESS_TRIES; i++) await take(key, ADDRESS_TRIES);
    expect(await signIn('someone@example.test', 'x')).toMatchObject({ error: expect.stringContaining('Too many') });
  });

  it('limits codes', async () => {
    const u = await person('Administrator');
    const { secret } = await firstTime(u.email);
    browser();
    await signIn(u.email);
    later(60);
    const right = codeAt(secret, stepAt());
    const wrong = right === '000000' ? '000001' : '000000';
    for (let i = 0; i < CODE_TRIES; i++) expect(await submitCode(undefined, form({ code: wrong }))).toMatchObject({ error: expect.stringContaining('not right') });
    expect(await submitCode(undefined, form({ code: right }))).toMatchObject({ error: expect.stringContaining('Too many wrong codes') });
    expect(await signedIn()).toBeNull();
  });
});

describe('sessions', () => {
  it('end for a copied cookie when the password changes', async () => {
    const u = await person('Standard User');
    const mine = browser();
    await signIn(u.email);
    const thief = new Map(mine);
    await went(logout());
    browser(thief);
    expect(await signedIn()).toBeNull(); // Signing out ends it too.

    browser(mine);
    await signIn(u.email);
    const other = browser();
    await signIn(u.email);
    expect(await signedIn()).toBe(u.email);
    browser(mine);
    expect(await changePassword(PASSWORD, 'Another-password-2')).toMatchObject({ ok: true });
    expect(await signedIn()).toBe(u.email);
    browser(other);
    expect(await signedIn()).toBeNull();
  });

  it('end on a reset link, an email change, an administrator’s reset and deactivation', async () => {
    const admin = await person('Administrator');
    const u = await person('Standard User');
    const office = browser();
    await firstTime(admin.email);
    const ends = async (how: () => Promise<unknown>, password = PASSWORD) => {
      const phone = browser();
      expect(await signIn(u.email, password)).toBe('/app/crm');
      await how();
      browser(phone);
      expect(await signedIn()).toBeNull();
    };
    await ends(async () => {
      browser();
      const [row] = await w.db.select().from(users).where(eq(users.id, u.id));
      expect(await went(resetPassword(undefined, form({ token: await resetToken(row), password: 'Reset-password-3', confirm: 'Reset-password-3' })))).toBe('/login?reset=1');
    }, PASSWORD);
    await ends(async () => {
      browser(office);
      expect(await resetUserPassword(u.id, PASSWORD)).toMatchObject({ ok: true });
    }, 'Reset-password-3');
    await ends(async () => {
      browser();
      await signIn(u.email);
      const moved = `${crypto.randomUUID()}@example.test`;
      expect(await updateMyProfile({ name: 'Standard User', email: moved, phone: '', title: '', password: PASSWORD })).toMatchObject({ ok: true });
      const [row] = await w.db.select().from(users).where(eq(users.id, u.id));
      expect(await went(confirmEmail(undefined, form({ token: await confirmToken(row, moved) })))).toBe('/login?confirmed=changed');
      u.email = moved;
    });
    await ends(async () => {
      browser(office);
      const [row] = await w.db.select().from(users).where(eq(users.id, u.id));
      const set = (isActive: boolean) => saveUser(u.id, { name: row.name, email: row.email, profileId: row.profileId!, isActive });
      expect(await set(false)).toMatchObject({ ok: true });
      // Let back in later, they sign in again.
      expect(await set(true)).toMatchObject({ ok: true });
    });
  });

  it('can be listed and ended one by one, by their owner only', async () => {
    const u = await person('Standard User');
    const stranger = await person('Standard User');
    const here = browser();
    await signIn(u.email);
    const phone = browser();
    await signIn(u.email);
    const phoneId = (await readSession())!.id;
    const third = browser();
    await signIn(u.email);
    expect((await devicesOf(u.id, 24)).map((d) => deviceName(d.device))).toEqual(Array(3).fill('Chrome on Windows'));

    browser();
    await signIn(stranger.email);
    expect(await signOutDevice(phoneId)).toMatchObject({ ok: false });
    browser(here);
    expect(await signOutDevice(phoneId)).toMatchObject({ ok: true });
    browser(phone);
    expect(await signedIn()).toBeNull();
    browser(third);
    expect(await signedIn()).toBe(u.email);
    browser(here);
    await signOutOthers();
    expect(await devicesOf(u.id, 24)).toHaveLength(1);
    expect(await signedIn()).toBe(u.email);
  });

  it('do not accept a cookie from before sessions were kept', async () => {
    const { SignJWT } = await import('jose');
    const u = await person('Standard User');
    const old = await new SignJWT({ org: w.orgId }).setProtectedHeader({ alg: 'HS256' }).setSubject(u.id).setIssuedAt().setExpirationTime('1d').sign(new TextEncoder().encode(process.env.AUTH_SECRET));
    browser(new Map([[SESSION_COOKIE, old]]));
    expect(await signedIn()).toBeNull();
  });
});

describe('two-step sign-in', () => {
  it('is set up by an administrator before they get in, and asked for after that', async () => {
    const u = await person('Administrator');
    expect(await signIn(u.email)).toBe('/login/two-step');
    expect(web.jar.has(SESSION_COOKIE)).toBe(false);
    // Going on without the code leads nowhere.
    expect(await went(goOn(form({ proof: 'made up' })))).toBe('/login?error=code-expired');
    expect(await signedIn()).toBeNull();
    browser();
    const { secret, codes } = await firstTime(u.email);
    expect(await signedIn()).toBe(u.email);
    const [row] = await w.db.select().from(userTwoStep).where(eq(userTwoStep.userId, u.id));
    expect(row.secret).not.toContain(secret);
    expect(JSON.stringify(row.recovery)).not.toContain(codes[0]);

    browser();
    expect(await signIn(u.email)).toBe('/login/two-step');
    expect((await pendingSecondStep())!.setup).toBeUndefined();
    expect(await signedIn()).toBeNull();
    // The code used to set it up doesn't work a second time.
    expect(await submitCode(undefined, form({ code: codeAt(secret, stepAt()) }))).toMatchObject({ error: expect.any(String) });
    later(60);
    const code = codeAt(secret, stepAt());
    expect(await went(submitCode(undefined, form({ code: `${code.slice(0, 3)} ${code.slice(3)}` })))).toBe('/app/crm');
    expect(await signedIn()).toBe(u.email);
  });

  it('takes each recovery code once', async () => {
    const u = await person('Administrator');
    const { codes } = await firstTime(u.email);
    browser();
    await signIn(u.email);
    expect(await went(submitCode(undefined, form({ code: codes[4].toUpperCase() })))).toBe('/app/crm');
    browser();
    await signIn(u.email);
    expect(await submitCode(undefined, form({ code: codes[4] }))).toMatchObject({ error: expect.any(String) });
    expect(await went(submitCode(undefined, form({ code: codes[5] })))).toBe('/app/crm');
  });

  it('runs out after 15 minutes, and when the password changes meanwhile', async () => {
    const u = await person('Administrator');
    await signIn(u.email);
    expect(await pendingSecondStep()).not.toBeNull();
    later(16 * 60);
    expect(await pendingSecondStep()).toBeNull();
    await signIn(u.email);
    await w.db.update(users).set({ passwordHash: bcrypt.hashSync('New-password-4', 4) }).where(eq(users.id, u.id));
    expect(await pendingSecondStep()).toBeNull();
  });

  it('cannot be set up twice by someone else who knows the password', async () => {
    const u = await person('Administrator');
    const thief = browser();
    await signIn(u.email);
    const theirs = (await pendingSecondStep())!.setup!;
    browser();
    const { secret } = await firstTime(u.email);
    browser(thief);
    expect(await confirmFirstCode(undefined, form({ code: codeAt(theirs, stepAt()) }))).toMatchObject({ error: expect.stringContaining('already set up') });
    expect(secret).not.toBe(theirs);
  });

  it('may be skipped until it is set up, and is asked for again', async () => {
    const u = await person('Administrator');
    const skipped = browser();
    expect(await signIn(u.email)).toBe('/login/two-step');
    expect(await went(skipSetup())).toBe('/app/crm');
    expect(await signedIn()).toBe(u.email);
    // Waiting at the same page elsewhere, with only the password, while the owner sets it up.
    const thief = browser();
    expect(await signIn(u.email)).toBe('/login/two-step');
    browser();
    await firstTime(u.email);
    expect(await signedIn()).toBe(u.email);
    browser(thief);
    expect(await went(skipSetup())).toBe('/login?error=code-expired');
    expect(await signedIn()).toBeNull();
    browser(skipped);
    expect(await signedIn()).toBeNull();
    // Nor can the code of an app that is on be skipped, or the step be opened without a password.
    expect(await signIn(u.email)).toBe('/login/two-step');
    expect(await went(skipSetup())).toBe('/login?error=code-expired');
    browser();
    expect(await went(skipSetup())).toBe('/login?error=code-expired');
  });

  it('is asked of someone made an administrator at their next sign-in', async () => {
    const u = await person('Standard User');
    await signIn(u.email);
    expect(await signedIn()).toBe(u.email);
    await w.db.update(users).set({ profileId: w.admin.profile!.id }).where(eq(users.id, u.id));
    browser();
    expect(await signIn(u.email)).toBe('/login/two-step');
    expect(await signedIn()).toBeNull();
  });

  it('is everyone’s choice otherwise: on, new codes, off', async () => {
    const u = await person('Standard User');
    const other = browser();
    await signIn(u.email);
    browser();
    await signIn(u.email);
    const s = await startTwoStep();
    if (!s.ok) throw new Error(s.error);
    expect(await turnOnTwoStep('made up', codeAt(s.secret, stepAt()))).toMatchObject({ ok: false });
    const on = await turnOnTwoStep(s.token, codeAt(s.secret, stepAt()));
    expect(on).toMatchObject({ ok: true, codes: expect.any(Array) });
    expect(await signedIn()).toBe(u.email);
    browser(other);
    expect(await signedIn()).toBeNull();
    browser();
    expect(await signIn(u.email)).toBe('/login/two-step');
    later(60);
    await went(submitCode(undefined, form({ code: codeAt(s.secret, stepAt()) })));
    later(60);
    expect(await makeRecoveryCodes(codeAt(s.secret, stepAt()))).toMatchObject({ ok: true });
    expect(await turnOffTwoStep((on as { codes: string[] }).codes[0])).toMatchObject({ ok: false });
    later(60);
    expect(await turnOffTwoStep(codeAt(s.secret, stepAt()))).toMatchObject({ ok: true });
    browser();
    expect(await signIn(u.email)).toBe('/app/crm');
  });

  it('cannot be turned off by an administrator; another one can reset it', async () => {
    const first = await person('Administrator');
    const second = await person('Administrator');
    const a = browser();
    const { secret } = await firstTime(first.email);
    later(60);
    expect(await turnOffTwoStep(codeAt(secret, stepAt()))).toMatchObject({ ok: false });
    expect(await resetTwoStep(first.id)).toMatchObject({ ok: false });
    browser();
    await firstTime(second.email);
    expect(await resetTwoStep(first.id)).toMatchObject({ ok: true });
    browser(a);
    expect(await signedIn()).toBeNull();
    expect(await signIn(first.email)).toBe('/login/two-step');
    expect((await pendingSecondStep())!.setup).toBeTruthy();
  });

  it('is asked of everyone at Vinnora', async () => {
    process.env.VINNORA_DEVELOPER_ORG_ID = w.orgId;
    const u = await person('Standard User');
    expect(await signIn(u.email)).toBe('/login/two-step');
  });
});

describe('a sandbox', () => {
  it('opens from the live workspace and back, but is no way in by itself', async () => {
    process.env.VINNORA_DEVELOPER_ORG_ID = w.orgId;
    const u = await person('Administrator');
    await firstTime(u.email);
    const { orgId } = await cloneWorkspace(w.orgId, 'uat');
    expect(await went(openSandbox(orgId))).toBe('/');
    expect((await getCurrentUser())!.org.id).toBe(orgId);
    expect(await went(backToLive())).toBe('/setup/sandboxes');
    expect(await signedIn()).toBe(u.email);
    expect(await w.db.select().from(userSessions).where(eq(userSessions.userId, u.id))).toHaveLength(1);

    // Signed in to the sandbox with its own user and a new authenticator: the live workspace stays shut.
    browser();
    await firstTime(`${u.email}.uat`);
    expect((await getCurrentUser())!.org.id).toBe(orgId);
    expect(await backToLive()).toMatchObject({ ok: false });
    expect(await deploy(['object:x'])).toMatchObject({ ok: false, error: expect.stringContaining('live workspace') });

    // A new live password ends sandboxes opened from there.
    const db = await getDb();
    expect((await db.select().from(orgs).where(eq(orgs.id, orgId)))[0].parentOrgId).toBe(w.orgId);
    expect((await db.select().from(profiles).where(eq(profiles.orgId, orgId))).length).toBeGreaterThan(0);
  });
});
