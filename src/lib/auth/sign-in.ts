/** Starting a session for a user who has proved who they are (password or Google). Server-only. */
import { eq, sql } from 'drizzle-orm';
import { headers } from 'next/headers';
import { getDb } from '@/lib/db';
import { orgs, users } from '@/lib/db/schema';
import { SUSPENDED_MESSAGE, workspaceSuspended } from '@/lib/platform/suspension';
import { createSession } from './session';
import { clientIp, ipAllowed } from './sharing';

export type UserRow = typeof users.$inferSelect;

export async function userByEmail(email: string): Promise<UserRow | null> {
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(sql`lower(${users.email})`, email.trim().toLowerCase())).limit(1);
  return user ?? null;
}

/** Checks the user may sign in now and starts the session. Returns why not, or null when signed in. */
export async function startSession(user: UserRow): Promise<string | null> {
  if (!user.isActive) return 'Your user has been deactivated. Ask your administrator.';
  const db = await getDb();
  // Settings → Security: sign-in only from the workspace's allowed addresses.
  const [org] = await db.select({ settings: orgs.settings, platform: orgs.platform, parentOrgId: orgs.parentOrgId }).from(orgs).where(eq(orgs.id, user.orgId)).limit(1);
  if (org && (await workspaceSuspended(org))) return SUSPENDED_MESSAGE;
  const allowed = org?.settings?.security?.allowedIps;
  if (allowed?.length && !ipAllowed(clientIp(await headers()), allowed)) return 'Sign-in is not allowed from this network. Ask your administrator.';
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
  await createSession({ userId: user.id, orgId: user.orgId });
  return null;
}

/** A same-site path to go to after sign-in, else home. */
export const safeNext = (next: string | null | undefined) => (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/');
