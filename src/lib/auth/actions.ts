'use server';

import bcrypt from 'bcryptjs';
import { eq, sql } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getDb } from '@/lib/db';
import { orgs, users } from '@/lib/db/schema';
import { INDUSTRY_KEYS } from '@/lib/industries';
import { isPlanKey, quote, TERM_MONTHS } from '@/lib/pricing';
import { seedWorkspace } from '@/lib/metadata/seed';
import { isBusinessType } from '@/lib/crm/business-type';
import { applyBusinessType } from '@/lib/crm/business-type-apply';
import { isValidGSTIN, stateCodeOf } from '@/lib/india';
import { createSession, destroySession } from './session';

/** `step`: the sign-up step (0 business, 1 industry, 2 plan) the error belongs to. */
export type AuthState = { error?: string; fields?: Record<string, string>; step?: number } | undefined;

const signupSchema = z.object({
  company: z.string().trim().min(2, 'Enter your company name').max(120),
  name: z.string().trim().min(2, 'Enter your name').max(80),
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  password: z.string().min(8, 'Use at least 8 characters').max(128),
  state: z.string().trim().min(1, 'Choose your state'),
  gstin: z.string().trim().toUpperCase().optional(),
});

export async function signup(_prev: AuthState, form: FormData): Promise<AuthState> {
  const raw = Object.fromEntries(['company', 'name', 'email', 'password', 'state', 'gstin'].map((k) => [k, String(form.get(k) ?? '')]));
  const keep = { company: raw.company, name: raw.name, email: raw.email, state: raw.state, gstin: raw.gstin };
  const fail = (error: string, step: number): AuthState => ({ error, fields: keep, step });
  const parsed = signupSchema.safeParse(raw);
  if (!parsed.success) return fail(parsed.error.issues[0].message, 0);
  const d = parsed.data;
  if (d.gstin && !isValidGSTIN(d.gstin)) return fail('That GSTIN is not valid. Check it or leave it blank for now.', 0);
  const stateCode = stateCodeOf(d.state);
  if (!stateCode) return fail('Choose your state from the list', 0);
  if (d.gstin && d.gstin.slice(0, 2) !== stateCode) return fail('The GSTIN belongs to a different state than the one chosen.', 0);

  const industry = String(form.get('industry') ?? '');
  const sells = String(form.get('sells') ?? '');
  if (!isBusinessType(sells)) return fail('Choose what you sell: goods or services', 1);
  if (!INDUSTRY_KEYS.includes(industry)) return fail('Choose the industry your business is in', 1);
  const months = Number(form.get('months'));
  if (!TERM_MONTHS.includes(months)) return fail('Choose how often you want to be billed', 2);
  const plan = String(form.get('plan') ?? '');
  if (!isPlanKey(plan)) return fail('Choose a plan', 2);
  const q = quote(plan, months);

  const db = await getDb();
  const existing = await db.select({ id: users.id }).from(users).where(eq(sql`lower(${users.email})`, d.email)).limit(1);
  if (existing.length) return fail('An account with this email already exists. Sign in instead.', 0);

  const passwordHash = await bcrypt.hash(d.password, 12);
  const { userId, orgId } = await db.transaction(async (tx) => {
    const [org] = await tx
      .insert(orgs)
      .values({
        name: d.company,
        legalName: d.company,
        gstin: d.gstin || null,
        pan: d.gstin ? d.gstin.slice(2, 12) : null,
        stateCode,
        industry,
        subscription: { plan, months, pricePerMonth: q.perMonth, startedAt: new Date().toISOString() },
      })
      .returning({ id: orgs.id });
    const { adminProfileId } = await seedWorkspace(tx as never, org.id, industry);
    await applyBusinessType(tx as never, org.id, sells);
    const [user] = await tx
      .insert(users)
      .values({ orgId: org.id, name: d.name, email: d.email, passwordHash, profileId: adminProfileId, title: 'Administrator' })
      .returning({ id: users.id });
    return { userId: user.id, orgId: org.id };
  });

  await createSession({ userId, orgId });
  redirect('/');
}

export async function login(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const password = String(form.get('password') ?? '');
  if (!email || !password) return { error: 'Enter your email and password', fields: { email } };

  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(sql`lower(${users.email})`, email)).limit(1);
  // Same message (and a hash comparison either way) whether the email or the password is wrong.
  const ok = await bcrypt.compare(password, user?.passwordHash ?? '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali');
  if (!user || !ok) return { error: 'Email or password is incorrect', fields: { email } };
  if (!user.isActive) return { error: 'Your user has been deactivated. Ask your administrator.', fields: { email } };

  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
  await createSession({ userId: user.id, orgId: user.orgId });
  const next = String(form.get('next') ?? '');
  redirect(next.startsWith('/') && !next.startsWith('//') ? next : '/');
}

export async function logout() {
  await destroySession();
  redirect('/login');
}
