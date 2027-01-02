/* eslint-disable @typescript-eslint/no-unused-vars -- columns are left out of copies by destructuring them into unused names */
/**
 * Sandboxes: a separate workspace that starts as a copy of the live one's setup, for trying changes
 * safely before deploying them. Server-only.
 *
 * Copied: company details, settings, profiles, users, the app, objects, fields, record types, page
 * layouts, list views, alerts, automations, duplicate rules and reports. Not copied: records, files,
 * comments, history, automation runs, API keys and webhooks (so a sandbox never touches real
 * customers or outside systems). Sample records are loaded instead.
 *
 * Users are copied with the sandbox name added to their email (priya@firm.com → priya@firm.com.uat)
 * and keep their password, so each person signs in to the sandbox with that email.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import {
  roles,
  sharingRules,
  apps,
  automations,
  duplicateRules,
  fields,
  layoutAssignments,
  listViews,
  objects,
  orgs,
  pageLayouts,
  profiles,
  recordTypes,
  reports,
  users,
  validationRules,
  type OrgSettings,
} from '@/lib/db/schema';

export const MAX_SANDBOXES = 3;
export const SANDBOX_NAME_RE = /^[a-z][a-z0-9]{1,19}$/;

/** A user's email in a sandbox. */
export const sandboxEmail = (email: string, sandboxName: string) => `${email.toLowerCase()}.${sandboxName}`;

/** The live email behind a sandbox email, or null if it doesn't carry the sandbox's suffix. */
export function liveEmail(email: string, sandboxName: string): string | null {
  const suffix = `.${sandboxName}`;
  return email.toLowerCase().endsWith(suffix) ? email.slice(0, -suffix.length).toLowerCase() : null;
}

/** Replace every occurrence of the map's ids anywhere inside a JSON value. */
export function remapIds<T>(value: T, map: Map<string, string>): T {
  if (value === null || value === undefined || !map.size) return value;
  const text = JSON.stringify(value).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (id) => map.get(id) ?? id);
  return JSON.parse(text) as T;
}

/** Copy the live workspace's setup into a new sandbox workspace. Returns the sandbox's id. */
export async function cloneWorkspace(liveOrgId: string, name: string): Promise<{ orgId: string; userMap: Map<string, string> }> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [live] = await tx.select().from(orgs).where(eq(orgs.id, liveOrgId)).limit(1);
    if (!live) throw new Error('Workspace not found');

    // Settings: sample record ids belong to the live workspace, and the web form must keep one address.
    const settings: OrgSettings = { ...live.settings };
    delete settings.sampleData;
    if (settings.webForm) settings.webForm = { ...settings.webForm, enabled: false, token: randomBytes(16).toString('hex') };

    const orgId = randomUUID();
    // Vinnora's staff notes and suspension belong to the live workspace only.
    const { id: _id, createdAt: _c, platform: _p, ...orgCols } = live;
    await tx.insert(orgs).values({ ...orgCols, id: orgId, settings, parentOrgId: live.id, sandboxName: name });

    const fresh = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, randomUUID()]));
    const must = (map: Map<string, string>, id: string) => map.get(id) ?? id;

    // Profiles and users first: everything else may point at them.
    const profRows = await tx.select().from(profiles).where(eq(profiles.orgId, liveOrgId));
    const profMap = fresh(profRows);
    if (profRows.length) await tx.insert(profiles).values(profRows.map(({ createdAt: _a, updatedAt: _b, ...p }) => ({ ...p, id: must(profMap, p.id), orgId })));

    // Roles (the hierarchy) before users, who point at them.
    const roleRows = await tx.select().from(roles).where(eq(roles.orgId, liveOrgId));
    const roleMap = fresh(roleRows);
    if (roleRows.length) await tx.insert(roles).values(roleRows.map(({ createdAt: _a, ...r }) => ({ ...r, id: must(roleMap, r.id), orgId, parentRoleId: r.parentRoleId ? (roleMap.get(r.parentRoleId) ?? null) : null })));
    const shareRuleRows = await tx.select().from(sharingRules).where(eq(sharingRules.orgId, liveOrgId));
    const liveRules = shareRuleRows.filter((r) => roleMap.has(r.ownerRoleId) && roleMap.has(r.shareWithRoleId));
    if (liveRules.length) await tx.insert(sharingRules).values(liveRules.map(({ id: _a, createdAt: _b, ...r }) => ({ ...r, orgId, ownerRoleId: must(roleMap, r.ownerRoleId), shareWithRoleId: must(roleMap, r.shareWithRoleId) })));

    const userRows = await tx.select().from(users).where(eq(users.orgId, liveOrgId));
    const userMap = fresh(userRows);
    if (userRows.length) {
      await tx.insert(users).values(
        userRows.map(({ createdAt: _a, lastLoginAt: _b, ...u }) => ({
          ...u,
          id: must(userMap, u.id),
          orgId,
          email: sandboxEmail(u.email, name),
          googleSub: null,
          profileId: u.profileId ? must(profMap, u.profileId) : null,
          managerId: u.managerId ? (userMap.get(u.managerId) ?? null) : null,
          roleId: u.roleId ? (roleMap.get(u.roleId) ?? null) : null,
        })),
      );
    }
    // Lead routing and the like name users by id.
    await tx.update(orgs).set({ settings: remapIds(settings, userMap) }).where(eq(orgs.id, orgId));

    const appRows = await tx.select().from(apps).where(eq(apps.orgId, liveOrgId));
    if (appRows.length) await tx.insert(apps).values(appRows.map(({ id: _a, createdAt: _b, ...a }) => ({ ...a, orgId })));

    const objRows = await tx.select().from(objects).where(eq(objects.orgId, liveOrgId));
    const objMap = fresh(objRows);
    if (objRows.length) await tx.insert(objects).values(objRows.map(({ createdAt: _a, updatedAt: _b, ...o }) => ({ ...o, id: must(objMap, o.id), orgId })));

    const fieldRows = await tx.select().from(fields).where(eq(fields.orgId, liveOrgId));
    if (fieldRows.length) await tx.insert(fields).values(fieldRows.map(({ id: _a, createdAt: _b, updatedAt: _c2, ...f }) => ({ ...f, orgId, objectId: must(objMap, f.objectId) })));

    const rtRows = await tx.select().from(recordTypes).where(eq(recordTypes.orgId, liveOrgId));
    const rtMap = fresh(rtRows);
    if (rtRows.length) await tx.insert(recordTypes).values(rtRows.map(({ createdAt: _a, updatedAt: _b, ...r }) => ({ ...r, id: must(rtMap, r.id), orgId, objectId: must(objMap, r.objectId) })));

    const layoutRows = await tx.select().from(pageLayouts).where(eq(pageLayouts.orgId, liveOrgId));
    const layoutMap = fresh(layoutRows);
    if (layoutRows.length) await tx.insert(pageLayouts).values(layoutRows.map(({ createdAt: _a, updatedAt: _b, ...l }) => ({ ...l, id: must(layoutMap, l.id), orgId, objectId: must(objMap, l.objectId) })));

    const assignRows = await tx.select().from(layoutAssignments).where(eq(layoutAssignments.orgId, liveOrgId));
    const assignOk = assignRows.filter((a) => profMap.has(a.profileId) && layoutMap.has(a.layoutId));
    if (assignOk.length) {
      await tx.insert(layoutAssignments).values(
        assignOk.map(({ id: _a, ...a }) => ({ ...a, orgId, objectId: must(objMap, a.objectId), profileId: must(profMap, a.profileId), layoutId: must(layoutMap, a.layoutId), recordTypeId: a.recordTypeId ? (rtMap.get(a.recordTypeId) ?? null) : null })),
      );
    }

    // Shared list views and reports, plus each user's own (their owner is the user's sandbox copy).
    const viewRows = await tx.select().from(listViews).where(eq(listViews.orgId, liveOrgId));
    if (viewRows.length) {
      await tx.insert(listViews).values(
        viewRows.map(({ id: _a, createdAt: _b, ...v }) => ({ ...remapIds(v, userMap), orgId, objectId: must(objMap, v.objectId), ownerId: v.ownerId ? (userMap.get(v.ownerId) ?? null) : null })),
      );
    }
    const reportRows = await tx.select().from(reports).where(eq(reports.orgId, liveOrgId));
    if (reportRows.length) {
      await tx.insert(reports).values(
        reportRows.map(({ id: _a, createdAt: _b, updatedAt: _c3, ...r }) => ({
          ...remapIds(r, userMap),
          orgId,
          objectId: must(objMap, r.objectId),
          ownerId: r.ownerId ? (userMap.get(r.ownerId) ?? null) : null,
          createdById: r.createdById ? (userMap.get(r.createdById) ?? null) : null,
        })),
      );
    }

    const ruleRows = await tx.select().from(validationRules).where(eq(validationRules.orgId, liveOrgId));
    if (ruleRows.length) await tx.insert(validationRules).values(ruleRows.map(({ id: _a, createdAt: _b, updatedAt: _c4, ...r }) => ({ ...r, orgId, objectId: must(objMap, r.objectId) })));

    const autoRows = await tx.select().from(automations).where(eq(automations.orgId, liveOrgId));
    if (autoRows.length) await tx.insert(automations).values(autoRows.map(({ id: _a, createdAt: _b, updatedAt: _c5, ...r }) => ({ ...remapIds(r, userMap), orgId, objectId: must(objMap, r.objectId) })));

    const dupRows = await tx.select().from(duplicateRules).where(eq(duplicateRules.orgId, liveOrgId));
    if (dupRows.length) await tx.insert(duplicateRules).values(dupRows.map(({ id: _a, createdAt: _b, updatedAt: _c6, ...r }) => ({ ...r, orgId, objectId: must(objMap, r.objectId) })));

    return { orgId, userMap };
  });
}

/** The live workspace's sandboxes. */
export async function listSandboxes(liveOrgId: string) {
  const db = await getDb();
  return db.select({ id: orgs.id, name: orgs.sandboxName, createdAt: orgs.createdAt }).from(orgs).where(eq(orgs.parentOrgId, liveOrgId)).orderBy(orgs.createdAt);
}

/** A sandbox of this live workspace, or null. */
export async function findSandbox(liveOrgId: string, sandboxOrgId: string) {
  const db = await getDb();
  const [row] = await db.select().from(orgs).where(and(eq(orgs.id, sandboxOrgId), eq(orgs.parentOrgId, liveOrgId))).limit(1);
  return row ?? null;
}

/** The same person's user in another workspace, matched by email. Active users only. */
export async function counterpartUser(orgId: string, email: string) {
  const db = await getDb();
  const [row] = await db.select({ id: users.id, isActive: users.isActive }).from(users).where(and(eq(users.orgId, orgId), eq(users.email, email))).limit(1);
  return row?.isActive ? row.id : null;
}

/** Live workspaces only: a sandbox can't have sandboxes. */
export async function isLiveWorkspace(orgId: string) {
  const db = await getDb();
  const [row] = await db.select({ id: orgs.id }).from(orgs).where(and(eq(orgs.id, orgId), isNull(orgs.parentOrgId))).limit(1);
  return Boolean(row);
}
