/** The signed-in user with their workspace and profile. Server-only. */
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { orgs, profiles, users } from '@/lib/db/schema';
import { ensureStandardApps } from '@/lib/metadata/upgrade';
import { billingBlocked, billingClosed as closed } from '@/lib/billing';
import { appSubscribed } from '@/lib/pricing';
import { workspaceSuspended } from '@/lib/platform/suspension';
import { readSession } from './session';
import { isDeveloperOrg, twoStepRequired } from './two-step-rule';
import { setRequestTimeZone } from '@/lib/time-zone';
import { clientIp, DEFAULT_SESSION_HOURS, EMPTY_SHARING, ipAllowed, loadSharing } from './sharing';

export type CurrentUser = Awaited<ReturnType<typeof userContext>>;

async function loadCurrentUser(): Promise<CurrentUser> {
  const session = await readSession();
  if (!session) return null;
  const cu = await userContext(session.userId, session.orgId);
  if (!cu) return null;
  // Settings → Security: session length and the addresses users may work from.
  const policy = cu.org.settings?.security;
  const hours = policy?.sessionHours ?? DEFAULT_SESSION_HOURS;
  if (Date.now() / 1000 - session.issuedAt > hours * 3600) return null;
  if (policy?.allowedIps?.length && !ipAllowed(clientIp(await headers()), policy.allowedIps)) return null;
  // Administrators must have given a code. Someone made one since they signed in signs in again.
  if (!session.twoStep && twoStepRequired(cu.profile?.systemPermissions, cu.org)) return null;
  return billingLocked(cu) ? readOnly(cu) : cu;
}

const READING = ['viewAllData', 'exportReports', 'viewEncryptedData', 'viewAuditTrail'];

/** The same person in a workspace whose plan is not paid: what they could see, they still see; they change nothing. */
export function readOnly(cu: NonNullable<CurrentUser>): NonNullable<CurrentUser> {
  if (!cu.profile) return cu;
  const sys = cu.profile.systemPermissions ?? {};
  return {
    ...cu,
    profile: {
      ...cu.profile,
      systemPermissions: Object.fromEntries(READING.filter((k) => sys[k] || (k === 'viewAllData' && sys.modifyAllData)).map((k) => [k, true])),
      objectPermissions: Object.fromEntries(Object.entries(cu.profile.objectPermissions ?? {}).map(([k, p]) => [k, { read: Boolean(p.read || p.edit || p.viewAll || p.modifyAll), viewAll: Boolean(p.viewAll || p.modifyAll) }])),
    },
  };
}

/**
 * The same shape as the signed-in user, for work done on someone's behalf without a session:
 * API requests (the key's user) and web-form enquiries (the workspace's administrator).
 */
export async function userContext(userId: string, orgId: string) {
  const session = { userId, orgId };
  const db = await getDb();
  // Workspaces created before an app was added get it now, before their profile is read.
  await ensureStandardApps(orgId);
  const rows = await db
    .select({ user: users, org: orgs, profile: profiles })
    .from(users)
    .innerJoin(orgs, eq(orgs.id, users.orgId))
    .leftJoin(profiles, eq(profiles.id, users.profileId))
    .where(and(eq(users.id, session.userId), eq(users.orgId, session.orgId)))
    .limit(1);
  const row = rows[0];
  if (!row || !row.user.isActive) return null;
  // Suspended by Vinnora (Settings → Subscribers): no sessions, API keys or web forms until reactivated.
  if (await workspaceSuspended(row.org)) return null;
  const { passwordHash: _omit, ...user } = row.user;
  void _omit;
  // Whose records the user reaches beyond their own (role hierarchy, sharing rules, manual shares).
  const sharing = row.profile?.systemPermissions?.viewAllData && row.profile?.systemPermissions?.modifyAllData ? EMPTY_SHARING : await loadSharing(db, orgId, userId, row.user.roleId, row.org.settings?.security);
  setRequestTimeZone(row.org.timezone);
  return { user, org: row.org, profile: row.profile, sharing, managesPlan: Boolean(row.profile?.systemPermissions?.customizeApplication) };
}

/** Cached per request. */
export const getCurrentUser = cache(loadCurrentUser);

/**
 * The current user, or a redirect to sign-in. While the plan is not paid, an action (a button or a form)
 * is turned away to the checkout: whatever it checks itself, it changes nothing. `whileLocked` is for what
 * people may still do then: pay, and look after their own account.
 */
export async function requireUser(opts: { whileLocked?: boolean } = {}) {
  const cu = await getCurrentUser();
  if (!cu) redirect('/login');
  if (!opts.whileLocked && billingLocked(cu) && (await headers()).has('next-action')) redirect('/profile/plan/checkout');
  return cu;
}

export function hasSystemPermission(cu: NonNullable<CurrentUser>, key: string): boolean {
  return Boolean(cu.profile?.systemPermissions?.[key]);
}

/** Whether they may pay for, change or cancel the plan: administrators, also while the workspace is locked. */
export const managesPlan = (cu: NonNullable<CurrentUser>): boolean => cu.managesPlan;

/** The current user if they may open Settings, otherwise a redirect home. */
export async function requireSetupAccess() {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'viewSetup') && !hasSystemPermission(cu, 'customizeApplication')) redirect('/');
  if (billingLocked(cu)) redirect('/profile/plan/checkout');
  return cu;
}

/**
 * Developers are the people of Vinnora's own workspace (VINNORA_DEVELOPER_ORG_ID) and its sandboxes.
 * They get the developer controls: objects, fields, automations, rules, profiles, roles, sharing,
 * security policy, sandboxes, deployment and the API. Subscribers get the user controls only (look and
 * layout, users, templates, business settings, import and export), whatever their profile allows,
 * so a subscriber can never give themselves developer controls.
 */
export function isDeveloper(cu: NonNullable<CurrentUser>): boolean {
  return isDeveloperOrg(cu.org);
}

/** The current user if they may open a developer page of Settings, otherwise a redirect to Settings home. */
export async function requireDeveloperSetup() {
  const cu = await requireSetupAccess();
  if (!isDeveloper(cu)) redirect('/setup');
  return cu;
}

/** Whether the user may open an app: their profile gives access, the workspace subscribes to it and has paid, or may still read it (sandboxes follow their live workspace). */
export function canOpenApp(cu: NonNullable<CurrentUser>, apiName: string): boolean {
  return (cu.profile?.appAccess || []).includes(apiName) && appSubscribed(cu.org.subscription, apiName) && !billingClosed(cu);
}

/** Locked, and no longer readable either. */
export function billingClosed(cu: NonNullable<CurrentUser>): boolean {
  return !cu.org.parentOrgId && closed(cu.org.subscription);
}

/** The workspace is locked until its plan is paid: read only at first, then closed (see src/lib/billing.ts). */
export function billingLocked(cu: NonNullable<CurrentUser>): boolean {
  return !cu.org.parentOrgId && billingBlocked(cu.org.subscription);
}
