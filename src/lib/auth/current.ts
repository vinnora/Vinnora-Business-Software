/** The signed-in user with their workspace and profile. Server-only. */
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { orgs, profiles, users } from '@/lib/db/schema';
import { readSession } from './session';

export type CurrentUser = Awaited<ReturnType<typeof loadCurrentUser>>;

async function loadCurrentUser() {
  const session = await readSession();
  if (!session) return null;
  const db = await getDb();
  const rows = await db
    .select({ user: users, org: orgs, profile: profiles })
    .from(users)
    .innerJoin(orgs, eq(orgs.id, users.orgId))
    .leftJoin(profiles, eq(profiles.id, users.profileId))
    .where(and(eq(users.id, session.userId), eq(users.orgId, session.orgId)))
    .limit(1);
  const row = rows[0];
  if (!row || !row.user.isActive) return null;
  const { passwordHash: _omit, ...user } = row.user;
  void _omit;
  return { user, org: row.org, profile: row.profile };
}

/** Cached per request. */
export const getCurrentUser = cache(loadCurrentUser);

/** The current user, or a redirect to sign-in. */
export async function requireUser() {
  const cu = await getCurrentUser();
  if (!cu) redirect('/login');
  return cu;
}

export function hasSystemPermission(cu: NonNullable<CurrentUser>, key: string): boolean {
  return Boolean(cu.profile?.systemPermissions?.[key]);
}

/** The current user if they may open Settings, otherwise a redirect home. */
export async function requireSetupAccess() {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'viewSetup') && !hasSystemPermission(cu, 'customizeApplication')) redirect('/');
  return cu;
}
