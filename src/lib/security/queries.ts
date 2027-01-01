/** Data for the Users & Security pages in Settings. Server-only. */
import { asc, eq, isNotNull } from 'drizzle-orm';
import { isStdApp, objectInApp } from '@/lib/app-scope';
import type { CurrentUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { profiles, roles, sharingRules, users, userTwoStep } from '@/lib/db/schema';
import { listApps, listObjects } from '@/lib/metadata/queries';

type CU = NonNullable<CurrentUser>;

export const ADMIN_PROFILE = 'Administrator';

export async function securityLists(orgId: string) {
  const db = await getDb();
  const [userRows, profileRows, roleRows, ruleRows] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, email: users.email, title: users.title, phone: users.phone, profileId: users.profileId, roleId: users.roleId, managerId: users.managerId, isActive: users.isActive, lastLoginAt: users.lastLoginAt, twoStep: isNotNull(userTwoStep.userId).mapWith(Boolean) })
      .from(users)
      .leftJoin(userTwoStep, eq(userTwoStep.userId, users.id))
      .where(eq(users.orgId, orgId))
      .orderBy(asc(users.name)),
    db.select().from(profiles).where(eq(profiles.orgId, orgId)).orderBy(asc(profiles.name)),
    db.select().from(roles).where(eq(roles.orgId, orgId)).orderBy(asc(roles.name)),
    db.select().from(sharingRules).where(eq(sharingRules.orgId, orgId)).orderBy(asc(sharingRules.objectApiName), asc(sharingRules.name)),
  ]);
  return { users: userRows, profiles: profileRows, roles: roleRows, rules: ruleRows };
}

/** Objects with the names of the standard apps that show them, for labelling. */
export async function objectsWithApps(orgId: string) {
  const [objs, appRows] = await Promise.all([listObjects(orgId), listApps(orgId)]);
  const std = appRows.filter((a) => isStdApp(a.apiName));
  return objs.map((o) => {
    const ins = std.filter((a) => objectInApp(a, o));
    return { ...o, apps: ins.length === std.length ? 'All apps' : ins.map((a) => a.label).join(', ') };
  });
}

export const can = (cu: CU, key: string) => Boolean(cu.profile?.systemPermissions?.[key]);
