/* eslint-disable @typescript-eslint/no-unused-vars -- columns are left out of copies by destructuring them into unused names */
/**
 * Deploying from a sandbox: compare its setup with the live workspace's, and copy the chosen
 * changes across. Server-only.
 *
 * Items are matched by name, never by id (ids differ between workspaces): an object by its API
 * name, a field by object + API name, an alert, automation, duplicate rule, list view or report by
 * object + name, navigation by app, a profile by name. Deploying adds new items and replaces changed
 * ones; nothing is deleted from the live workspace.
 */
import { and, desc, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import {
  apps,
  automations,
  deployments,
  duplicateRules,
  fields,
  layoutAssignments,
  listViews,
  objects,
  orgs,
  pageLayouts,
  profiles,
  reports,
  users,
  validationRules,
  type DeployedItem,
  type OrgSettings,
} from '@/lib/db/schema';
import { liveEmail, remapIds } from './clone';

export type Kind = 'object' | 'field' | 'layout' | 'alert' | 'automation' | 'duplicateRule' | 'listView' | 'report' | 'navigation' | 'profile' | 'workspace';

export const KIND_LABELS: Record<Kind, string> = {
  object: 'Object',
  field: 'Field',
  layout: 'Page layout',
  alert: 'Alert',
  automation: 'Automation',
  duplicateRule: 'Duplicate rule',
  listView: 'List view',
  report: 'Report',
  navigation: 'Navigation',
  profile: 'Profile permissions',
  workspace: 'Sales settings',
};

/** Deploy order: an object before anything that belongs to it. */
const ORDER: Kind[] = ['object', 'field', 'layout', 'alert', 'automation', 'duplicateRule', 'listView', 'report', 'navigation', 'profile', 'workspace'];

interface Item {
  kind: Kind;
  key: string;
  label: string;
  /** Object API name the item belongs to. */
  object?: string;
  /** What is compared and copied (ids and timestamps left out). */
  data: Record<string, unknown>;
}

export interface Change {
  kind: Kind;
  key: string;
  label: string;
  object?: string;
  status: 'new' | 'changed';
  /** New objects deploy with their fields and layout; this says how many fields come along. */
  note?: string;
}

/** Stable JSON: keys sorted, so the same content always compares equal. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** The settings that travel with a deployment (company, payment and web form details stay per workspace). */
const WORKSPACE_KEYS = ['businessType', 'quoteTerms', 'leadScoring', 'leadRouting'] as const;
function workspaceData(s: OrgSettings) {
  const out: Record<string, unknown> = {};
  for (const k of WORKSPACE_KEYS) if (s[k] !== undefined) out[k] = k === 'leadRouting' && s.leadRouting ? { ...s.leadRouting, next: undefined } : s[k];
  return out;
}

/** Every deployable item of a workspace. `userMap` turns this workspace's user ids into the other's. */
async function collect(orgId: string, userMap = new Map<string, string>()): Promise<Item[]> {
  const db = await getDb();
  const [org] = await db.select().from(orgs).where(eq(orgs.id, orgId)).limit(1);
  const objRows = await db.select().from(objects).where(eq(objects.orgId, orgId));
  const apiOf = new Map(objRows.map((o) => [o.id, o.apiName]));
  const labelOf = new Map(objRows.map((o) => [o.apiName, o.label]));
  const items: Item[] = [];
  const add = (kind: Kind, key: string, label: string, data: Record<string, unknown>, object?: string) => items.push({ kind, key, label, object, data: remapIds(data, userMap) });

  for (const { id: _i, orgId: _o, createdAt: _c, updatedAt: _u, autoNumberNext: _n, ...o } of objRows) add('object', o.apiName, o.label, o, o.apiName);

  const fieldRows = await db.select().from(fields).where(eq(fields.orgId, orgId));
  for (const { id: _i, orgId: _o, objectId, createdAt: _c, updatedAt: _u, ...f } of fieldRows) {
    const obj = apiOf.get(objectId)!;
    add('field', `${obj}.${f.apiName}`, `${labelOf.get(obj)} › ${f.label}`, f, obj);
  }

  const layoutRows = await db.select().from(pageLayouts).where(and(eq(pageLayouts.orgId, orgId), eq(pageLayouts.isDefault, true)));
  for (const l of layoutRows) {
    const obj = apiOf.get(l.objectId)!;
    add('layout', obj, `${labelOf.get(obj)} page`, { layout: l.layout }, obj);
  }

  const named = <R extends { objectId: string; name: string }>(kind: Kind, rows: R[], data: (r: R) => Record<string, unknown>) => {
    const seen = new Set<string>();
    for (const r of rows) {
      const obj = apiOf.get(r.objectId)!;
      const key = `${obj}.${r.name}`;
      if (seen.has(key)) continue; // Same name twice: only the first can be matched.
      seen.add(key);
      add(kind, key, `${labelOf.get(obj)} › ${r.name}`, data(r), obj);
    }
  };
  named('alert', await db.select().from(validationRules).where(eq(validationRules.orgId, orgId)), ({ id: _i, orgId: _o, objectId: _b, createdAt: _c, updatedAt: _u, ...r }) => r);
  named('automation', await db.select().from(automations).where(eq(automations.orgId, orgId)), ({ id: _i, orgId: _o, objectId: _b, createdAt: _c, updatedAt: _u, ...r }) => r);
  named('duplicateRule', await db.select().from(duplicateRules).where(eq(duplicateRules.orgId, orgId)), ({ id: _i, orgId: _o, objectId: _b, createdAt: _c, updatedAt: _u, ...r }) => r);
  named('listView', await db.select().from(listViews).where(and(eq(listViews.orgId, orgId), isNull(listViews.ownerId))), ({ id: _i, orgId: _o, objectId: _b, createdAt: _c, ownerId: _w, ...r }) => r);
  named('report', await db.select().from(reports).where(and(eq(reports.orgId, orgId), isNull(reports.ownerId))), ({ id: _i, orgId: _o, objectId: _b, createdAt: _c, updatedAt: _u, ownerId: _w, createdById: _x, ...r }) => r);

  for (const { id: _i, orgId: _o, createdAt: _c, ...a } of await db.select().from(apps).where(eq(apps.orgId, orgId))) add('navigation', a.apiName, `${a.label} tabs`, a);
  for (const { id: _i, orgId: _o, createdAt: _c, updatedAt: _u, ...p } of await db.select().from(profiles).where(eq(profiles.orgId, orgId))) add('profile', p.name, p.name, p);
  if (org) add('workspace', 'settings', 'Sales settings (business type, quotation terms, lead scoring and routing)', workspaceData(org.settings));
  return items;
}

/** Sandbox user id → the same person's live user id, matched by email. */
async function sandboxToLiveUsers(sandbox: { id: string; sandboxName: string | null; parentOrgId: string | null }) {
  const db = await getDb();
  const [sbx, live] = await Promise.all([
    db.select({ id: users.id, email: users.email }).from(users).where(eq(users.orgId, sandbox.id)),
    db.select({ id: users.id, email: users.email }).from(users).where(eq(users.orgId, sandbox.parentOrgId!)),
  ]);
  const liveByEmail = new Map(live.map((u) => [u.email.toLowerCase(), u.id]));
  const map = new Map<string, string>();
  for (const u of sbx) {
    const email = liveEmail(u.email, sandbox.sandboxName ?? '');
    const id = email ? liveByEmail.get(email) : undefined;
    if (id) map.set(u.id, id);
  }
  return map;
}

/** What differs between a sandbox and its live workspace, in deploy order. */
export async function compareWithLive(sandbox: { id: string; sandboxName: string | null; parentOrgId: string | null }): Promise<Change[]> {
  const userMap = await sandboxToLiveUsers(sandbox);
  const [mine, theirs] = await Promise.all([collect(sandbox.id, userMap), collect(sandbox.parentOrgId!)]);
  const live = new Map(theirs.map((i) => [`${i.kind}:${i.key}`, stable(i.data)]));
  const liveObjects = new Set(theirs.filter((i) => i.kind === 'object').map((i) => i.key));
  const out: Change[] = [];
  for (const i of mine) {
    // A new object brings its fields and page layout with it; they aren't listed on their own.
    if (i.kind !== 'object' && i.object && !liveObjects.has(i.object) && (i.kind === 'field' || i.kind === 'layout')) continue;
    const there = live.get(`${i.kind}:${i.key}`);
    if (there === stable(i.data)) continue;
    const change: Change = { kind: i.kind, key: i.key, label: i.label, object: i.object, status: there === undefined ? 'new' : 'changed' };
    if (i.kind === 'object' && there === undefined) {
      const n = mine.filter((f) => f.kind === 'field' && f.object === i.key).length;
      change.note = `With its ${n} field${n === 1 ? '' : 's'} and page layout`;
    }
    out.push(change);
  }
  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.label.localeCompare(b.label));
}

/**
 * Copy the chosen items ("kind:key") from the sandbox to the live workspace, each on its own so one
 * failure doesn't stop the rest. Records the deployment and returns what happened to each item.
 */
export async function deployToLive(
  sandbox: { id: string; sandboxName: string | null; parentOrgId: string | null },
  chosen: string[],
  by: { liveUserId: string; name: string },
): Promise<DeployedItem[]> {
  const db = await getDb();
  const liveOrgId = sandbox.parentOrgId!;
  const userMap = await sandboxToLiveUsers(sandbox);
  const mine = await collect(sandbox.id, userMap);
  const want = new Set(chosen);
  const picked = mine.filter((i) => want.has(`${i.kind}:${i.key}`)).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const results: DeployedItem[] = [];

  const liveObjectId = async (api: string) => {
    const [o] = await db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, liveOrgId), eq(objects.apiName, api))).limit(1);
    return o?.id ?? null;
  };
  const needObject = async (api: string | undefined) => {
    const id = api ? await liveObjectId(api) : null;
    if (!id) throw new Error(`The object ${api} isn't in the live workspace yet. Deploy the object first.`);
    return id;
  };

  for (const item of picked) {
    const d = item.data as Record<string, never>;
    try {
      let result: DeployedItem['result'] = 'updated';
      switch (item.kind) {
        case 'object': {
          const existing = await liveObjectId(item.key);
          if (existing) {
            await db.update(objects).set({ ...d, updatedAt: new Date() }).where(eq(objects.id, existing));
          } else {
            result = 'created';
            await db.transaction(async (tx) => {
              const [o] = await tx.insert(objects).values({ ...d, orgId: liveOrgId } as never).returning({ id: objects.id });
              const objFields = mine.filter((f) => f.kind === 'field' && f.object === item.key);
              if (objFields.length) await tx.insert(fields).values(objFields.map((f) => ({ ...f.data, orgId: liveOrgId, objectId: o.id }) as never));
              const layout = mine.find((l) => l.kind === 'layout' && l.key === item.key);
              if (layout) {
                const [pl] = await tx
                  .insert(pageLayouts)
                  .values({ orgId: liveOrgId, objectId: o.id, name: `${item.label} Layout`, layout: (layout.data as { layout: never }).layout, isDefault: true })
                  .returning({ id: pageLayouts.id });
                const profs = await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.orgId, liveOrgId));
                if (profs.length) await tx.insert(layoutAssignments).values(profs.map((p) => ({ orgId: liveOrgId, objectId: o.id, profileId: p.id, layoutId: pl.id })));
              }
              // Give each live profile the access its sandbox namesake has to the new object.
              const sbxProfiles = await tx.select({ name: profiles.name, op: profiles.objectPermissions, fp: profiles.fieldPermissions }).from(profiles).where(eq(profiles.orgId, sandbox.id));
              for (const p of await tx.select().from(profiles).where(eq(profiles.orgId, liveOrgId))) {
                const s = sbxProfiles.find((x) => x.name === p.name);
                if (!s?.op[item.key]) continue;
                await tx
                  .update(profiles)
                  .set({ objectPermissions: { ...p.objectPermissions, [item.key]: s.op[item.key] }, ...(s.fp[item.key] ? { fieldPermissions: { ...p.fieldPermissions, [item.key]: s.fp[item.key] } } : {}) })
                  .where(eq(profiles.id, p.id));
              }
            });
          }
          break;
        }
        case 'field': {
          const objectId = await needObject(item.object);
          const apiName = item.key.split('.')[1];
          const [f] = await db.select({ id: fields.id }).from(fields).where(and(eq(fields.objectId, objectId), eq(fields.apiName, apiName))).limit(1);
          if (f) await db.update(fields).set({ ...d, updatedAt: new Date() }).where(eq(fields.id, f.id));
          else {
            result = 'created';
            await db.insert(fields).values({ ...d, orgId: liveOrgId, objectId } as never);
          }
          break;
        }
        case 'layout': {
          const objectId = await needObject(item.object);
          const [l] = await db.update(pageLayouts).set({ layout: d.layout, updatedAt: new Date() }).where(and(eq(pageLayouts.objectId, objectId), eq(pageLayouts.isDefault, true))).returning({ id: pageLayouts.id });
          if (!l) {
            result = 'created';
            await db.insert(pageLayouts).values({ orgId: liveOrgId, objectId, name: `${item.object} Layout`, layout: d.layout, isDefault: true });
          }
          break;
        }
        case 'alert':
        case 'automation':
        case 'duplicateRule':
        case 'listView':
        case 'report': {
          const objectId = await needObject(item.object);
          const table = { alert: validationRules, automation: automations, duplicateRule: duplicateRules, listView: listViews, report: reports }[item.kind];
          const shared = item.kind === 'listView' || item.kind === 'report' ? [isNull((table as typeof listViews).ownerId)] : [];
          const [row] = await db
            .select({ id: table.id })
            .from(table)
            .where(and(eq(table.objectId, objectId), eq(table.name, d.name as string), ...shared))
            .limit(1);
          const hasUpdatedAt = item.kind !== 'listView';
          if (row) await db.update(table).set({ ...d, ...(hasUpdatedAt ? { updatedAt: new Date() } : {}) } as never).where(eq(table.id, row.id));
          else {
            result = 'created';
            await db.insert(table).values({ ...d, orgId: liveOrgId, objectId, ...(item.kind === 'report' ? { createdById: by.liveUserId } : {}) } as never);
          }
          break;
        }
        case 'navigation': {
          const [a] = await db.update(apps).set(d).where(and(eq(apps.orgId, liveOrgId), eq(apps.apiName, item.key))).returning({ id: apps.id });
          if (!a) {
            result = 'created';
            await db.insert(apps).values({ ...d, orgId: liveOrgId } as never);
          }
          break;
        }
        case 'profile': {
          const [p] = await db.update(profiles).set({ ...d, updatedAt: new Date() }).where(and(eq(profiles.orgId, liveOrgId), eq(profiles.name, item.key))).returning({ id: profiles.id });
          if (!p) {
            result = 'created';
            await db.insert(profiles).values({ ...d, orgId: liveOrgId } as never);
          }
          break;
        }
        case 'workspace': {
          const [live] = await db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, liveOrgId)).limit(1);
          const next: OrgSettings = { ...live.settings, ...(d as OrgSettings) };
          // Keep the live round-robin position.
          if (next.leadRouting && live.settings.leadRouting) next.leadRouting = { ...next.leadRouting, next: live.settings.leadRouting.next };
          await db.update(orgs).set({ settings: next }).where(eq(orgs.id, liveOrgId));
          break;
        }
      }
      results.push({ kind: item.kind, key: item.key, label: item.label, result });
    } catch (e) {
      results.push({ kind: item.kind, key: item.key, label: item.label, result: 'failed', error: e instanceof Error ? e.message.slice(0, 300) : 'Could not deploy' });
    }
  }

  await db.insert(deployments).values({ orgId: liveOrgId, sandboxOrgId: sandbox.id, sandboxName: sandbox.sandboxName ?? 'sandbox', deployedById: by.liveUserId, deployedByName: by.name, items: results });
  return results;
}

/** Recent deployments into a live workspace. */
export async function deploymentHistory(liveOrgId: string, limit = 20) {
  const db = await getDb();
  return db.select().from(deployments).where(eq(deployments.orgId, liveOrgId)).orderBy(desc(deployments.createdAt)).limit(limit);
}
