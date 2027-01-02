'use server';

import bcrypt from 'bcryptjs';
import { subscribedApps } from '@/lib/pricing';
import { objectInApp, PAGE_LABELS, pageInApp } from '@/lib/app-scope';
import { sendConfirmLink } from '@/lib/auth/email-confirm';
import { ACCOUNT_TRIES, clearLimit, limitKey, take, waitText } from '@/lib/auth/limits';
import { endSessions, readSession } from '@/lib/auth/session';
import { passwordProblem } from '@/lib/auth/sharing';
import { and, eq, ne, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { audit, changes } from '@/lib/audit/log';
import { hasSystemPermission, managesPlan, requireUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { apps, objects, orgs, users } from '@/lib/db/schema';
import { isValidGSTIN, isValidIndianMobile, isValidPAN, isValidPIN, stateCodeOf } from '@/lib/india';
import { INDUSTRY_KEYS } from '@/lib/industries';
import { installIndustryPack, MAX_TABS } from '@/lib/metadata/seed';
import { TIMEZONES } from './options';

export type Result = { ok: true; message?: string } | { ok: false; error: string };

const clean = (s: unknown, max = 255) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fail = (error: string): Result => ({ ok: false, error });

async function requireAdmin() {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication')) throw new Error('forbidden');
  return cu;
}

/* ------------------------------------------------------------------ */
/* My profile                                                          */
/* ------------------------------------------------------------------ */

export interface MyProfileInput {
  name: string;
  email: string;
  phone: string;
  title: string;
  /** Needed to change the email. */
  password?: string;
}

/** Checks the signed-in user's own password. Returns what is wrong, or their row. */
async function ownPassword(userId: string, password: unknown) {
  const key = limitKey('password', userId);
  const wait = await take(key, ACCOUNT_TRIES);
  if (wait) return `Too many wrong passwords. Wait ${waitText(wait)} and try again.`;
  const [u] = await (await getDb()).select().from(users).where(eq(users.id, userId)).limit(1);
  if (!u || !(await bcrypt.compare(String(password ?? ''), u.passwordHash))) return 'Your current password is incorrect';
  await clearLimit(key);
  return u;
}

/** Saves your details. A new email is used only once the link sent to it has been opened. */
export async function updateMyProfile(input: MyProfileInput): Promise<Result> {
  const cu = await requireUser({ whileLocked: true });
  const name = clean(input.name, 80);
  const email = clean(input.email, 254).toLowerCase();
  const phone = clean(input.phone, 20);
  const title = clean(input.title, 80);
  if (name.length < 2) return fail('Enter your name');
  if (!EMAIL_RE.test(email)) return fail('Enter a valid email address');
  if (phone && !isValidIndianMobile(phone)) return fail('Enter a valid 10-digit mobile number');
  const db = await getDb();
  const [dup] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(sql`lower(${users.email})`, email), ne(users.id, cu.user.id)))
    .limit(1);
  if (dup) return fail('Another account already uses this email');
  const moving = email !== cu.user.email.toLowerCase();
  const me = moving ? await ownPassword(cu.user.id, input.password) : null;
  if (typeof me === 'string') return fail(me);
  await db.update(users).set({ name, phone: phone || null, title: title || null }).where(eq(users.id, cu.user.id));
  await audit(cu, { category: 'users', action: 'user.own-profile-updated', summary: `${name} updated their own details`, href: '/profile', details: changes(cu.user, { name, phone: phone || null, title: title || null }) });
  revalidatePath('/', 'layout');
  if (!me) return { ok: true, message: 'Your details are saved.' };
  const problem = await sendConfirmLink(me, email);
  if (problem) return fail(`Your email has not changed. ${problem}`);
  await audit(cu, { category: 'users', action: 'user.email-change-asked', summary: `${name} asked to change their email to ${email}`, href: '/profile', details: { to: email } });
  return { ok: true, message: `Saved. We sent a link to ${email}: open it to start using that address. Until then you sign in with ${cu.user.email}.` };
}

export async function changePassword(current: string, next: string): Promise<Result> {
  const cu = await requireUser({ whileLocked: true });
  if (typeof next !== 'string') return fail('Enter a new password');
  const problem = passwordProblem(next, cu.org.settings?.security);
  if (problem) return fail(problem);
  const u = await ownPassword(cu.user.id, current);
  if (typeof u === 'string') return fail(u);
  const db = await getDb();
  if (await bcrypt.compare(next, u.passwordHash)) return fail('Choose a password different from the current one');
  await db.update(users).set({ passwordHash: await bcrypt.hash(next, 12) }).where(eq(users.id, cu.user.id));
  await endSessions(cu.user.id, (await readSession())?.id);
  await audit(cu, { category: 'security', action: 'password.changed', summary: `${cu.user.name} changed their password`, href: '/profile' });
  return { ok: true, message: 'Password changed. Your other devices were signed out.' };
}

/* ------------------------------------------------------------------ */
/* Company                                                             */
/* ------------------------------------------------------------------ */

export interface CompanyInput {
  name: string;
  legalName: string;
  gstin: string;
  pan: string;
  state: string;
  address: string;
  city: string;
  pincode: string;
  fiscalYearStartMonth: number;
  timezone: string;
  /** The company logo as a small image data URL; empty removes it. */
  logo: string;
  /** Bank and UPI details printed on quotations and invoices. */
  payment: { upiId: string; payeeName: string; bankName: string; accountName: string; accountNumber: string; ifsc: string; branch: string };
}

const LOGO_DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const LOGO_MAX = 270_000;

export async function updateCompany(input: CompanyInput): Promise<Result> {
  // Also while the plan is not paid: the next tax invoice is made out to these details.
  const cu = await requireUser({ whileLocked: true });
  if (!managesPlan(cu)) return fail('Only administrators can change company details');
  const name = clean(input.name, 120);
  const gstin = clean(input.gstin, 15).toUpperCase().replace(/\s/g, '');
  let pan = clean(input.pan, 10).toUpperCase().replace(/\s/g, '');
  const pincode = clean(input.pincode, 6).replace(/\s/g, '');
  const stateCode = stateCodeOf(clean(input.state, 60));
  const month = Math.round(Number(input.fiscalYearStartMonth));
  if (name.length < 2) return fail('Enter the company name');
  if (!stateCode) return fail('Choose the state of your registered address');
  if (gstin) {
    if (!isValidGSTIN(gstin)) return fail('That GSTIN is not valid');
    if (gstin.slice(0, 2) !== stateCode) return fail('The GSTIN belongs to a different state than the one chosen');
    if (!pan) pan = gstin.slice(2, 12);
    if (pan !== gstin.slice(2, 12)) return fail('The PAN does not match the GSTIN');
  }
  if (pan && !isValidPAN(pan)) return fail('Enter a valid PAN (e.g. ABCDE1234F)');
  if (pincode && !isValidPIN(pincode)) return fail('Enter a valid 6-digit PIN code');
  if (!(month >= 1 && month <= 12)) return fail('Choose the month your financial year starts');
  const timezone = TIMEZONES.includes(input.timezone) ? input.timezone : 'Asia/Kolkata';
  const p = input.payment ?? ({} as CompanyInput['payment']);
  const payment = {
    upiId: clean(p.upiId, 100).replace(/\s/g, ''),
    payeeName: clean(p.payeeName, 100),
    bankName: clean(p.bankName, 100),
    accountName: clean(p.accountName, 120),
    accountNumber: clean(p.accountNumber, 20).replace(/\s/g, ''),
    ifsc: clean(p.ifsc, 11).toUpperCase().replace(/\s/g, ''),
    branch: clean(p.branch, 100),
  };
  if (payment.upiId && !/^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9]{1,63}$/.test(payment.upiId)) return fail('Enter a valid UPI ID, e.g. business@okhdfcbank');
  if (payment.accountNumber && !/^\d{9,18}$/.test(payment.accountNumber)) return fail('A bank account number has 9 to 18 digits');
  if (payment.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(payment.ifsc)) return fail('Enter a valid IFSC, e.g. HDFC0001234');
  const logo = typeof input.logo === 'string' ? input.logo : '';
  if (logo && !(LOGO_DATA_URL.test(logo) && logo.length <= LOGO_MAX)) return fail('The logo must be a PNG, JPEG or WebP image under 200 KB');
  const db = await getDb();
  const fields = {
    name,
    legalName: clean(input.legalName, 160) || null,
    gstin: gstin || null,
    pan: pan || null,
    stateCode,
    address: clean(input.address, 500) || null,
    city: clean(input.city, 80) || null,
    pincode: pincode || null,
    fiscalYearStartMonth: month,
    timezone,
  };
  await db
    .update(orgs)
    .set({ ...fields, settings: sql`coalesce(${orgs.settings}, '{}'::jsonb) || ${JSON.stringify({ payment, logo: logo || null })}::jsonb` })
    .where(eq(orgs.id, cu.org.id));
  const was = cu.org as unknown as Record<string, unknown>;
  const ws = (cu.org.settings ?? {}) as { payment?: unknown; logo?: string | null };
  await audit(cu, {
    category: 'settings',
    action: 'company.updated',
    summary: `Updated the company details of ${name}`,
    href: '/profile/company',
    details: changes({ ...was, payment: ws.payment ?? null, logo: Boolean(ws.logo) }, { ...fields, payment, logo: Boolean(logo) }),
  });
  revalidatePath('/', 'layout');
  return { ok: true, message: 'Company details saved.' };
}

/* ------------------------------------------------------------------ */
/* App manager                                                         */
/* ------------------------------------------------------------------ */

export interface AppInput {
  label: string;
  description: string;
  /** Tabs in order: "home", "reports" or object api names. */
  navItems: string[];
}

export async function saveApp(apiName: string, input: AppInput): Promise<Result> {
  let cu;
  try {
    cu = await requireAdmin();
  } catch {
    return fail('Only administrators can change apps');
  }
  const label = clean(input.label, 40);
  if (label.length < 2) return fail('Give the app a name');
  const db = await getDb();
  const [app] = await db.select().from(apps).where(and(eq(apps.orgId, cu.org.id), eq(apps.apiName, apiName))).limit(1);
  if (!app) return fail('App not found');
  const objs = new Map((await db.select({ apiName: objects.apiName, element: objects.element, isCustom: objects.isCustom }).from(objects).where(eq(objects.orgId, cu.org.id))).map((o) => [o.apiName, o]));
  // Only tabs that belong in this app (see app-scope); tabs it already had are kept.
  const fits = (k: string) => (k in PAGE_LABELS ? pageInApp(app, k, subscribedApps(cu.org.subscription)) : objs.has(k) && objectInApp(app, objs.get(k)!, subscribedApps(cu.org.subscription)));
  const navItems = [...new Set((input.navItems || []).filter(fits))].slice(0, MAX_TABS);
  if (!navItems.length) return fail('Add at least one tab');
  const [row] = await db
    .update(apps)
    .set({ label, description: clean(input.description, 300) || null, navItems })
    .where(and(eq(apps.orgId, cu.org.id), eq(apps.apiName, apiName)))
    .returning({ id: apps.id });
  if (!row) return fail('App not found');
  const description = clean(input.description, 300) || null;
  await audit(cu, { category: 'settings', action: 'app.saved', summary: `Changed the ${label} app`, href: '/setup/navigation', details: changes({ label: app.label, description: app.description, navItems: app.navItems }, { label, description, navItems }) });
  revalidatePath('/', 'layout');
  return { ok: true, message: 'App saved.' };
}

/* ------------------------------------------------------------------ */
/* Plan & industry                                                     */
/* ------------------------------------------------------------------ */

/** Set the industry; installs its industry pack (e.g. Bank Accounts and Transactions) if the workspace doesn't have it. */
export async function updateIndustry(industry: string): Promise<Result> {
  let cu;
  try {
    cu = await requireAdmin();
  } catch {
    return fail('Only administrators can change the industry');
  }
  if (!INDUSTRY_KEYS.includes(industry)) return fail('Choose an industry');
  const db = await getDb();
  const added = await db.transaction(async (tx) => {
    await tx.update(orgs).set({ industry }).where(eq(orgs.id, cu.org.id));
    return installIndustryPack(tx as never, cu.org.id, industry);
  });
  await audit(cu, { category: 'settings', action: 'industry.changed', summary: `Changed the industry from ${cu.org.industry ?? 'none'} to ${industry}`, href: '/profile/plan', details: { from: cu.org.industry ?? null, to: industry, added } });
  revalidatePath('/', 'layout');
  return { ok: true, message: added.length ? `Industry saved. Added ${added.join(' and ')} to your workspace.` : 'Industry saved.' };
}
