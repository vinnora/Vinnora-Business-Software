/** Starting a session for a user who has proved who they are (password or Google). Server-only. */
import { eq, sql } from 'drizzle-orm';
import { headers } from 'next/headers';
import { audit } from '@/lib/audit/log';
import { getDb } from '@/lib/db';
import { orgs, profiles, users } from '@/lib/db/schema';
import { SUSPENDED_MESSAGE, workspaceSuspended } from '@/lib/platform/suspension';
import { sendConfirmLink } from './email-confirm';
import { rememberDevice } from './known-device';
import { startSecondStep } from './second-step';
import { createSession } from './session';
import { clientIp, ipAllowed } from './sharing';
import { newSecret } from './totp';
import { twoStepOf } from './two-step';
import { twoStepRequired } from './two-step-rule';

export type UserRow = typeof users.$inferSelect;

export async function userByEmail(email: string): Promise<UserRow | null> {
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(sql`lower(${users.email})`, email.trim().toLowerCase())).limit(1);
  return user ?? null;
}

export type SignInMethod = 'password' | 'google';
const HOW: Record<SignInMethod, string> = { password: 'password', google: 'Google' };

/** Writes a sign-in attempt to the user's workspace audit trail; `failure` when it was refused. */
export async function auditSignIn(user: UserRow, method: SignInMethod, failure?: { reason: string; message: string }) {
  const actor = { orgId: user.orgId, userId: user.id, name: user.name, email: user.email };
  if (!failure) return audit(actor, { category: 'sign-in', action: 'sign-in.succeeded', summary: `Signed in with ${HOW[method]}`, details: { method } });
  return audit(actor, { category: 'sign-in', action: 'sign-in.failed', summary: `Sign-in with ${HOW[method]} refused: ${failure.message}`, details: { method, reason: failure.reason } });
}

/**
 * Checks the user may sign in now. Returns why not, or where to go: on to `next` when signed in, or to
 * the code page when they use two-step sign-in (or must set it up).
 */
export async function startSession(user: UserRow, method: SignInMethod, next: string): Promise<{ error: string } | { go: string }> {
  const refuse = async (reason: string, message: string) => {
    await auditSignIn(user, method, { reason, message });
    return { error: message };
  };
  if (!user.isActive) return refuse('deactivated', 'Your user has been deactivated. Ask your administrator.');
  if (user.emailUnconfirmed) {
    const problem = await sendConfirmLink(user);
    return refuse('email-unconfirmed', problem ?? `Confirm your email first. We sent a new link to ${user.email}.`);
  }
  const db = await getDb();
  // Settings → Security: sign-in only from the workspace's allowed addresses.
  const [org] = await db.select({ id: orgs.id, settings: orgs.settings, platform: orgs.platform, parentOrgId: orgs.parentOrgId }).from(orgs).where(eq(orgs.id, user.orgId)).limit(1);
  if (org && (await workspaceSuspended(org))) return refuse('suspended', SUSPENDED_MESSAGE);
  const allowed = org?.settings?.security?.allowedIps;
  if (allowed?.length && !ipAllowed(clientIp(await headers()), allowed)) return refuse('ip-not-allowed', 'Sign-in is not allowed from this network. Ask your administrator.');
  if (await twoStepOf(user.id)) {
    await startSecondStep(user, { method, next });
    return { go: '/login/two-step' };
  }
  const [profile] = user.profileId ? await db.select({ can: profiles.systemPermissions }).from(profiles).where(eq(profiles.id, user.profileId)).limit(1) : [];
  if (org && twoStepRequired(profile?.can, org)) {
    await startSecondStep(user, { method, next, setup: newSecret() });
    return { go: '/login/two-step' };
  }
  await finishSignIn(user, method, false);
  return { go: next };
}

/** Everything asked for was right: signs this browser in. */
export async function finishSignIn(user: UserRow, method: SignInMethod, twoStep: boolean) {
  await (await getDb()).update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
  await createSession({ userId: user.id, orgId: user.orgId, twoStep });
  await rememberDevice(user.id);
  await auditSignIn(user, method);
}

/** A same-site path to go to after sign-in, else home. */
export const safeNext = (next: string | null | undefined) => (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/');
