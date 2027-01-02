'use server';

import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { parseApps } from '@/lib/app-catalog';
import { audit } from '@/lib/audit/log';
import { sendEmail } from '@/lib/automation/senders';
import { siteOrigin } from '@/lib/crm/share-link';
import { getDb } from '@/lib/db';
import { orgs, users } from '@/lib/db/schema';
import { INDUSTRY_KEYS } from '@/lib/industries';
import { isPlanKey, quote, TERM_MONTHS, TRIAL_DAYS } from '@/lib/pricing';
import { trialEnd } from '@/lib/billing';
import { foundingOfferOpen } from '@/lib/platform/offer';
import { seedWorkspace } from '@/lib/metadata/seed';
import { publicLimit } from '@/lib/ops/rate-limit';
import { reportError } from '@/lib/ops/report';
import { isBusinessType } from '@/lib/crm/business-type';
import { applyBusinessType } from '@/lib/crm/business-type-apply';
import { isValidGSTIN, stateCodeOf } from '@/lib/india';
import { getCurrentUser } from './current';
import { sendConfirmLink, acceptConfirmToken } from './email-confirm';
import { connectWaitingGoogle, forgetGoogleSignup, pendingGoogleSignup, userByGoogle } from './google';
import { checkResetToken, forgetResetCode, resetToken, startResetCode, tradeResetCode } from './password-reset';
import { ACCOUNT_TRIES, ADDRESS_TRIES, clearLimit, giveBack, limitKey, RESET_TRIES, take, waitText } from './limits';
import { knownDevice } from './known-device';
import { destroySession, endSessions } from './session';
import { mayCreateWorkspace } from './invitation';
import { clientIp, passwordProblem } from './sharing';
import { auditSignIn, safeNext, startSession, userByEmail } from './sign-in';

/** `step`: the sign-up step (0 account, 1 business, 2 apps and plan) the error belongs to. */
export type AuthState = { error?: string; message?: string; fields?: Record<string, string>; step?: number } | undefined;

const accountSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(80),
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
});
const businessSchema = z.object({
  company: z.string().trim().min(2, 'Enter your company name').max(120),
  state: z.string().trim().min(1, 'Choose your state'),
  gstin: z.string().trim().toUpperCase().optional(),
});

export async function signup(_prev: AuthState, form: FormData): Promise<AuthState> {
  const raw = Object.fromEntries(['company', 'name', 'email', 'password', 'state', 'gstin'].map((k) => [k, String(form.get(k) ?? '')]));
  const keep = { company: raw.company, name: raw.name, email: raw.email, state: raw.state, gstin: raw.gstin };
  const fail = (error: string, step: number): AuthState => ({ error, fields: keep, step });

  if (!mayCreateWorkspace(String(form.get('invite') ?? ''))) return fail('Vinnora is open by invitation only for now. Ask us for an invitation code.', 0);
  // Signed up with Google: the email is the verified Google one, and there is no password to set.
  const google = await pendingGoogleSignup();
  const account = accountSchema.safeParse({ name: raw.name || google?.name || '', email: google?.email ?? raw.email });
  if (!account.success) return fail(account.error.issues[0].message, 0);
  if (!google) {
    const weak = passwordProblem(raw.password, undefined);
    if (weak) return fail(weak, 0);
  }
  const biz = businessSchema.safeParse(raw);
  if (!biz.success) return fail(biz.error.issues[0].message, 1);
  const d = { ...account.data, ...biz.data };
  if (d.gstin && !isValidGSTIN(d.gstin)) return fail('That GSTIN is not valid. Check it or leave it blank for now.', 1);
  const stateCode = stateCodeOf(d.state);
  if (!stateCode) return fail('Choose your state from the list', 1);
  if (d.gstin && d.gstin.slice(0, 2) !== stateCode) return fail('The GSTIN belongs to a different state than the one chosen.', 1);

  const industry = String(form.get('industry') ?? '');
  const sells = String(form.get('sells') ?? '');
  if (!isBusinessType(sells)) return fail('Choose what you sell: goods or services', 1);
  if (!INDUSTRY_KEYS.includes(industry)) return fail('Choose the industry your business is in', 1);
  const apps = parseApps(String(form.get('apps') ?? ''));
  if (!apps.length) return fail('Choose at least one app', 2);
  const months = Number(form.get('months'));
  if (!TERM_MONTHS.includes(months)) return fail('Choose how often you want to be billed', 2);
  const plan = String(form.get('plan') ?? '');
  if (!isPlanKey(plan)) return fail('Choose the free plan or a paid one', 2);
  const logins = Math.floor(Number(form.get('users') || 1));
  if (!(logins >= 1 && logins <= 500)) return fail('Enter how many people will sign in', 2);
  const q = quote({ apps, plan, months, users: logins });
  if (plan === 'starter' && apps.length > 1) return fail('The free plan has one app. Choose one, or a paid plan for more.', 2);

  const wait = await publicLimit('signup', 'all');
  if (wait) return fail(wait, 0);
  if ((await userByEmail(d.email)) || (google && (await userByGoogle(google.sub)))) return fail('An account with this email already exists. Sign in instead.', 0);

  // Google users get an unusable random password; "Forgot password" can set a real one later.
  const passwordHash = await bcrypt.hash(google ? randomBytes(32).toString('hex') : raw.password, 12);
  const db = await getDb();
  const now = new Date();
  const founding = await foundingOfferOpen();
  const admin = await db.transaction(async (tx) => {
    const [org] = await tx
      .insert(orgs)
      .values({
        name: d.company,
        legalName: d.company,
        gstin: d.gstin || null,
        pan: d.gstin ? d.gstin.slice(2, 12) : null,
        stateCode,
        industry,
        // A paid plan is free for TRIAL_DAYS, then locks until paid (src/lib/billing.ts).
        subscription: {
          plan,
          apps: q.apps,
          users: plan === 'starter' ? 2 : q.users,
          months,
          pricePerMonth: q.perMonth,
          startedAt: now.toISOString(),
          ...(q.list > 0 ? { status: 'trial' as const, trialEnds: trialEnd(now, TRIAL_DAYS).toISOString() } : {}),
          ...(founding ? { offer: { kind: 'founding' as const } } : {}),
        },
      })
      .returning({ id: orgs.id });
    const { adminProfileId } = await seedWorkspace(tx as never, org.id, industry);
    await applyBusinessType(tx as never, org.id, sells);
    const [u] = await tx.insert(users).values({ orgId: org.id, name: d.name, email: d.email, passwordHash, emailUnconfirmed: !google, googleSub: google?.sub ?? null, profileId: adminProfileId, title: 'Administrator' }).returning({ id: users.id });
    return { orgId: org.id, userId: u.id, name: d.name, email: d.email };
  });
  await audit(admin, {
    category: 'sign-in',
    action: 'workspace.created',
    summary: `Created the workspace ${d.company}${google ? ' (signed up with Google)' : ''}`,
    details: { company: d.company, industry, apps, plan, months, method: google ? 'google' : 'password' },
  });

  if (google) {
    await forgetGoogleSignup();
    redirect('/login?created=google');
  }
  const problem = await sendConfirmLink({ id: admin.userId, name: d.name, email: d.email, passwordHash });
  redirect(`/login?created=${problem ? 'unsent' : '1'}`);
}

/** The button on /confirm-email. */
export async function confirmEmail(_prev: AuthState, form: FormData): Promise<AuthState> {
  const r = await acceptConfirmToken(form.get('token'));
  if (!r.ok) return { error: r.error };
  redirect(`/login?confirmed=${r.changed ? 'changed' : '1'}`);
}

/** Compared when the email is unknown, so that takes as long as a wrong password. Of a random password nobody has. */
const NOBODY = '$2b$12$8TZx8RqTkmCc4TRaBk5JXOUeDSolYScFd/EydVOEUiekNWXeAMs46';

export async function login(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const password = String(form.get('password') ?? '');
  if (!email || !password) return { error: 'Enter your email and password', fields: { email } };

  const user = await userByEmail(email);
  // The limits are the same whether or not the email has an account.
  const device = user && (await knownDevice(user.id));
  const ip = clientIp(await headers());
  const account = device ? limitKey('device', device) : limitKey('account', email);
  const address = ip && limitKey('ip', ip);
  const wait = (address && (await take(address, ADDRESS_TRIES))) || (await take(account, ACCOUNT_TRIES));
  if (wait) return { error: `Too many wrong passwords. Wait ${waitText(wait)} and try again, or use “Forgot password?”.`, fields: { email } };
  // Same message (and a hash comparison either way) whether the email or the password is wrong.
  const ok = await bcrypt.compare(password, user?.passwordHash ?? NOBODY);
  if (!user || !ok) {
    // Unknown emails belong to no workspace, so only a wrong password for a real user is recorded.
    if (user) await auditSignIn(user, 'password', { reason: 'wrong-password', message: 'Wrong password' });
    return { error: 'Email or password is incorrect', fields: { email } };
  }
  await clearLimit(account);
  if (address) await giveBack(address, ADDRESS_TRIES);
  const r = await startSession(user, 'password', safeNext(String(form.get('next') ?? '')));
  if ('error' in r) return { error: r.error, fields: { email } };
  if (await connectWaitingGoogle(user)) await audit({ orgId: user.orgId, userId: user.id, name: user.name, email: user.email }, { category: 'sign-in', action: 'google.connected', summary: 'Connected their Google account', href: '/profile' });
  redirect(r.go);
}

export async function logout() {
  const cu = await getCurrentUser();
  if (cu) await audit(cu, { category: 'sign-in', action: 'sign-out', summary: 'Signed out' });
  await destroySession();
  redirect('/login');
}

/* ------------------------------------------------------------------ */
/* Forgot password                                                     */
/* ------------------------------------------------------------------ */

/** Emails a reset link and a code. Says the same whether or not the email has an account. */
export async function requestPasswordReset(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  if (!z.string().email().safeParse(email).success) return { error: 'Enter the email you sign in with', fields: { email } };
  // A few an hour for one address: enough for a slow inbox, too few to flood it.
  const wait = await take(limitKey('reset', email), RESET_TRIES);
  if (wait) return { error: `We have sent several emails already. Look in your inbox and spam folder, or wait ${waitText(wait)} for another.`, fields: { email } };
  const found = await userByEmail(email);
  const user = found?.isActive ? found : null;
  const code = await startResetCode(email, user);
  if (user) {
    const link = `${await siteOrigin()}/reset-password?token=${encodeURIComponent(await resetToken(user))}`;
    const r = await sendEmail({
      org: null,
      fromName: 'Vinnora',
      account: true,
      to: [user.email],
      subject: 'Reset your Vinnora password',
      text: `Hello ${user.name.split(' ')[0]},\n\nSomeone (hopefully you) asked to reset the password for ${user.email}.\n\nYour code is ${code}\nType it on the page where you asked for it. It works for 10 minutes.\n\nOr choose a new password with this link, which works for one hour, once:\n${link}\n\nNobody at Vinnora will ask you for this code. If you didn't ask for this, ignore this email; your password stays the same.\n\nVinnora`,
    }).catch((e: Error) => ({ status: 'failed' as const, message: e.message }));
    // Without an email service in development, the link goes to the server log instead.
    if (r.status !== 'done' && process.env.NODE_ENV !== 'production') console.info(`[password reset] ${user.email}: ${code} or ${link}`);
    if (r.status === 'failed') reportError('password reset', r.message);
    await audit(
      { orgId: user.orgId, userId: user.id, name: user.name, email: user.email },
      { category: 'sign-in', action: 'password.reset-requested', summary: 'Asked to reset the password by email', details: { emailSent: r.status === 'done' } },
    );
  }
  return { message: 'Sent', fields: { email } };
}

/** The code from the email, typed on /forgot-password. */
export async function submitResetCode(_prev: AuthState, form: FormData): Promise<AuthState> {
  const r = await tradeResetCode(String(form.get('code') ?? ''), async (id) => {
    const [u] = await (await getDb()).select({ id: users.id, passwordHash: users.passwordHash }).from(users).where(eq(users.id, id)).limit(1);
    return u ?? null;
  });
  if ('wait' in r) return { error: `Too many wrong codes. Ask for a new one, or wait ${waitText(r.wait)}.` };
  if ('error' in r) return { error: r.error === 'wrong' ? 'That code is not right. Use the newest email.' : 'This code has expired. Ask for a new one.' };
  redirect(`/reset-password?token=${encodeURIComponent(r.token)}`);
}

/** "Use another email" on /forgot-password. */
export async function otherResetEmail() {
  await forgetResetCode();
  redirect('/forgot-password');
}

async function hashOf(userId: string) {
  const db = await getDb();
  const [u] = await db.select({ h: users.passwordHash }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.h ?? null;
}

/** Sets the new password from a reset link, then sends the person to sign in. */
export async function resetPassword(_prev: AuthState, form: FormData): Promise<AuthState> {
  const token = String(form.get('token') ?? '');
  const password = String(form.get('password') ?? '');
  const confirm = String(form.get('confirm') ?? '');
  const userId = await checkResetToken(token, hashOf);
  if (!userId) return { error: 'This link has expired or was already used. Ask for a new one.' };
  const db = await getDb();
  const [row] = await db.select({ isActive: users.isActive, orgId: users.orgId, name: users.name, email: users.email, settings: orgs.settings }).from(users).innerJoin(orgs, eq(orgs.id, users.orgId)).where(eq(users.id, userId)).limit(1);
  if (!row?.isActive) return { error: 'Your user has been deactivated. Ask your administrator.' };
  const weak = passwordProblem(password, row.settings?.security);
  if (weak) return { error: weak };
  if (password !== confirm) return { error: 'The two passwords are not the same' };
  await db
    .update(users)
    // The link came by email, so the address is theirs.
    .set({ passwordHash: await bcrypt.hash(password, 12), emailUnconfirmed: false })
    .where(eq(users.id, userId));
  await endSessions(userId);
  await clearLimit(limitKey('account', row.email.toLowerCase()));
  await audit({ orgId: row.orgId, userId, name: row.name, email: row.email }, { category: 'sign-in', action: 'password.reset', summary: 'Reset the password by email' });
  redirect('/login?reset=1');
}
