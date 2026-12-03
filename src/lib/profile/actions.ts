'use server';

import bcrypt from 'bcryptjs';
import { and, eq, ne, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { apps, objects, orgs, profiles, users } from '@/lib/db/schema';
import { isValidGSTIN, isValidIndianMobile, isValidPAN, isValidPIN, stateCodeOf } from '@/lib/india';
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
}

export async function updateMyProfile(input: MyProfileInput): Promise<Result> {
  const cu = await requireUser();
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
  await db.update(users).set({ name, email, phone: phone || null, title: title || null }).where(eq(users.id, cu.user.id));
  revalidatePath('/', 'layout');
  return { ok: true, message: 'Your details are saved.' };
}

export async function changePassword(current: string, next: string): Promise<Result> {
  const cu = await requireUser();
  if (typeof next !== 'string' || next.length < 8) return fail('Use at least 8 characters for the new password');
  if (next.length > 128) return fail('The new password is too long');
  const db = await getDb();
  const [u] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, cu.user.id)).limit(1);
  if (!u || !(await bcrypt.compare(String(current ?? ''), u.hash))) return fail('Your current password is incorrect');
  if (await bcrypt.compare(next, u.hash)) return fail('Choose a password different from the current one');
  await db.update(users).set({ passwordHash: await bcrypt.hash(next, 12) }).where(eq(users.id, cu.user.id));
  return { ok: true, message: 'Password changed.' };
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
}

export async function updateCompany(input: CompanyInput): Promise<Result> {
  let cu;
  try {
    cu = await requireAdmin();
  } catch {
    return fail('Only administrators can change company details');
  }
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
  const db = await getDb();
  await db
    .update(orgs)
    .set({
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
    })
    .where(eq(orgs.id, cu.org.id));
  revalidatePath('/', 'layout');
  return { ok: true, message: 'Company details saved.' };
}

/* ------------------------------------------------------------------ */
/* App manager                                                         */
/* ------------------------------------------------------------------ */

export interface AppInput {
  label: string;
  description: string;
  /** Colour theme: one of the five elements, or core. */
  element: string;
  /** Tabs in order: "home", "reports" or object api names. */
  navItems: string[];
}

const THEMES = new Set(['fire', 'water', 'air', 'earth', 'sky', 'core']);

/** URL-safe app name from its label: "Field Sales" → "field-sales" (unique in the workspace). */
async function appApiName(orgId: string, label: string) {
  const base =
    label
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'app';
  const db = await getDb();
  // "new" is the Create New App page's address.
  const taken = new Set(['new', ...(await db.select({ api: apps.apiName }).from(apps).where(eq(apps.orgId, orgId))).map((a) => a.api)]);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

export interface NewAppInput {
  label: string;
  description: string;
  element: string;
  /** everyone: every profile can open it; admins: only profiles that can customise the application. */
  access: 'everyone' | 'admins';
}

/** Create an empty custom app (Home + Reports). Objects are added afterwards. */
export async function createApp(input: NewAppInput): Promise<Result & { apiName?: string }> {
  let cu;
  try {
    cu = await requireAdmin();
  } catch {
    return fail('Only administrators can create apps');
  }
  const label = clean(input.label, 40);
  if (label.length < 2) return fail('Give the app a name');
  const element = THEMES.has(input.element) ? input.element : 'core';
  const db = await getDb();
  const [dup] = await db
    .select({ id: apps.id })
    .from(apps)
    .where(and(eq(apps.orgId, cu.org.id), eq(sql`lower(${apps.label})`, label.toLowerCase())))
    .limit(1);
  if (dup) return fail(`An app called “${label}” already exists`);
  const apiName = await appApiName(cu.org.id, label);
  const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${apps.sortOrder}), 0)` }).from(apps).where(eq(apps.orgId, cu.org.id));
  await db.transaction(async (tx) => {
    await tx.insert(apps).values({
      orgId: cu.org.id,
      apiName,
      label,
      description: clean(input.description, 300) || null,
      element,
      navItems: ['home', 'reports'],
      isStandard: false,
      sortOrder: Number(max) + 1,
    });
    // Give access: every profile, or only admin profiles. The creator's profile always gets it.
    for (const p of await tx.select().from(profiles).where(eq(profiles.orgId, cu.org.id))) {
      const admin = Boolean(p.systemPermissions?.customizeApplication);
      if (input.access === 'everyone' || admin || p.id === cu.profile?.id) {
        await tx.update(profiles).set({ appAccess: [...new Set([...p.appAccess, apiName])] }).where(eq(profiles.id, p.id));
      }
    }
  });
  revalidatePath('/', 'layout');
  return { ok: true, message: 'App created.', apiName };
}

/** Delete a custom app. Its objects and records stay; only the app (and its tabs) goes. */
export async function deleteApp(apiName: string): Promise<Result> {
  let cu;
  try {
    cu = await requireAdmin();
  } catch {
    return fail('Only administrators can delete apps');
  }
  const db = await getDb();
  const [app] = await db.select().from(apps).where(and(eq(apps.orgId, cu.org.id), eq(apps.apiName, apiName))).limit(1);
  if (!app) return fail('App not found');
  if (app.isStandard) return fail('Standard apps can’t be deleted');
  await db.transaction(async (tx) => {
    for (const p of await tx.select().from(profiles).where(eq(profiles.orgId, cu.org.id))) {
      if (p.appAccess.includes(apiName)) await tx.update(profiles).set({ appAccess: p.appAccess.filter((a) => a !== apiName) }).where(eq(profiles.id, p.id));
    }
    await tx.delete(apps).where(eq(apps.id, app.id));
  });
  revalidatePath('/', 'layout');
  return { ok: true, message: 'App deleted.' };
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
  const objs = new Set((await db.select({ api: objects.apiName }).from(objects).where(eq(objects.orgId, cu.org.id))).map((o) => o.api));
  const navItems = [...new Set((input.navItems || []).filter((k) => k === 'home' || k === 'reports' || objs.has(k)))].slice(0, 25);
  if (!navItems.length) return fail('Add at least one tab');
  const [row] = await db
    .update(apps)
    .set({ label, description: clean(input.description, 300) || null, navItems, ...(THEMES.has(input.element) ? { element: input.element } : {}) })
    .where(and(eq(apps.orgId, cu.org.id), eq(apps.apiName, apiName)))
    .returning({ id: apps.id });
  if (!row) return fail('App not found');
  revalidatePath('/', 'layout');
  return { ok: true, message: 'App saved.' };
}
