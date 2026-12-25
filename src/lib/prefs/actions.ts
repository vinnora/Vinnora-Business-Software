'use server';

/** The user's own view choices. Each user changes only their own. */
import { and, eq, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { audit } from '@/lib/audit/log';
import { componentFields } from '@/lib/dashboard/engine';
import { MAX_COMPONENTS, normalizeComponent, type DashboardComponent } from '@/lib/dashboard/types';
import { objectAccess } from '@/lib/data/access';
import { getDb } from '@/lib/db';
import { listViews, orgs, users, type HomeLayout } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';

const KEY = /^[A-Za-z0-9_]{1,80}\.[A-Za-z0-9_]{1,80}$/;
const API = /^[A-Za-z0-9_]{1,80}$/;

/** Hide or show a related list ("ChildObject.field") on this user's record pages of an object. */
export async function setRelatedListHidden(objectApi: string, key: string, hidden: boolean, path: string) {
  const cu = await requireUser();
  if (!API.test(objectApi) || !KEY.test(key)) return;
  const db = await getDb();
  const prefs = cu.user.preferences ?? {};
  const now = new Set(prefs.hiddenRelatedLists?.[objectApi] ?? []);
  if (hidden) now.add(key);
  else now.delete(key);
  const lists = { ...(prefs.hiddenRelatedLists ?? {}), [objectApi]: [...now] };
  if (!lists[objectApi].length) delete lists[objectApi];
  await db.update(users).set({ preferences: { ...prefs, hiddenRelatedLists: lists } }).where(eq(users.id, cu.user.id));
  if (path.startsWith('/app/')) revalidatePath(path);
}

type PrefResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const ITEM = /^[A-Za-z0-9_:.-]{1,80}$/;
const EXTRA_KINDS = new Set(['count', 'recent']);

/**
 * The user's own arrangement of an app's home dashboard: the order of its components, the ones
 * hidden, and the components added for other objects. Null puts the standard dashboard back.
 */
export async function saveHomeLayout(app: string, layout: HomeLayout | null, opts: { everyone?: boolean } = {}): Promise<PrefResult> {
  const cu = await requireUser();
  if (!API.test(app)) return { ok: false, error: 'Invalid request' };
  // An admin's arrangement for everyone in the workspace (people who haven't arranged their own).
  if (opts.everyone && !hasSystemPermission(cu, 'customizeApplication')) return { ok: false, error: 'Only admins can set the dashboard for everyone' };
  const keys = (list: unknown) => (Array.isArray(list) ? [...new Set(list.filter((k): k is string => typeof k === 'string' && ITEM.test(k)))].slice(0, 100) : []);
  let clean: HomeLayout | null = null;
  if (layout) {
    const extra = (Array.isArray(layout.extra) ? layout.extra : [])
      .filter((x) => x && API.test(String(x.id)) && API.test(String(x.object)) && EXTRA_KINDS.has(x.kind))
      .slice(0, 12)
      .map((x) => ({ id: x.id, object: x.object, kind: x.kind }));
    clean = { order: keys(layout.order), hidden: keys(layout.hidden), extra };
    if (Array.isArray(layout.components)) {
      const comps = await cleanComponents(cu, layout.components);
      if (!comps.ok) return comps;
      clean.components = comps.components;
    }
  }
  const db = await getDb();
  if (opts.everyone) {
    const defaults = { ...(cu.org.settings.homeDefaults ?? {}) };
    if (clean) defaults[app] = clean;
    else delete defaults[app];
    await db.update(orgs).set({ settings: sql`${orgs.settings} || ${JSON.stringify({ homeDefaults: defaults })}::jsonb` }).where(eq(orgs.id, cu.org.id));
    await audit(cu, { category: 'settings', action: 'dashboard.standard-set', summary: clean ? `Set the ${app} home dashboard for everyone` : `Put the ${app} home dashboard for everyone back to standard`, href: `/app/${app}` });
  } else {
    const prefs = cu.user.preferences ?? {};
    const home = { ...(prefs.home ?? {}) };
    if (clean) home[app] = clean;
    else delete home[app];
    await db.update(users).set({ preferences: { ...prefs, home } }).where(eq(users.id, cu.user.id));
  }
  revalidatePath(`/app/${app}`);
  return { ok: true };
}

/** Components checked against the fields each user may read; one that can't be made sensible is refused. */
async function cleanComponents(cu: NonNullable<Awaited<ReturnType<typeof requireUser>>>, list: unknown[]): Promise<PrefResult<{ components: DashboardComponent[] }>> {
  const out: DashboardComponent[] = [];
  const seen = new Set<string>();
  for (const raw of list.slice(0, MAX_COMPONENTS) as Partial<DashboardComponent>[]) {
    if (!raw || !API.test(String(raw.object))) return { ok: false, error: 'A component has no object' };
    const obj = await describeObject(cu.org.id, String(raw.object));
    if (!obj || !objectAccess(cu, obj.apiName).read) return { ok: false, error: `You can't use ${raw.object} on a dashboard` };
    const c = normalizeComponent(raw, componentFields(cu, obj));
    if (!c) return { ok: false, error: `"${raw.title || 'A component'}" isn't complete` };
    if (seen.has(c.id)) c.id = `${c.id}-${out.length}`;
    seen.add(c.id);
    out.push(c);
  }
  return { ok: true, components: out };
}

/**
 * The columns of a list view. The person's own view, or a shared one when they may customise the
 * application, is changed; otherwise they get their own copy of the shared view with these columns.
 * Returns the view to show.
 */
export async function saveViewColumns(objectApi: string, viewId: string, columns: string[]): Promise<PrefResult<{ id: string }>> {
  const cu = await requireUser();
  if (!API.test(objectApi) || !/^[0-9a-f-]{36}$/i.test(viewId) || !Array.isArray(columns)) return { ok: false, error: 'Invalid request' };
  const obj = await describeObject(cu.org.id, objectApi);
  if (!obj || !objectAccess(cu, obj.apiName).read) return { ok: false, error: 'List not found' };
  const cols = [...new Set(columns)].filter((c) => typeof c === 'string' && obj.byApi[c]).slice(0, 15);
  if (!cols.length) return { ok: false, error: 'Choose at least one column' };
  const db = await getDb();
  const [v] = await db.select().from(listViews).where(and(eq(listViews.id, viewId), eq(listViews.objectId, obj.id), eq(listViews.orgId, cu.org.id))).limit(1);
  if (!v || (v.ownerId && v.ownerId !== cu.user.id)) return { ok: false, error: 'List view not found' };
  const mine = v.ownerId === cu.user.id || Boolean(cu.profile?.systemPermissions?.customizeApplication);
  if (mine) {
    await db.update(listViews).set({ columns: cols }).where(eq(listViews.id, v.id));
    return { ok: true, id: v.id };
  }
  const { id: _id, createdAt: _at, ...copy } = v;
  void _id;
  void _at;
  const [row] = await db
    .insert(listViews)
    .values({ ...copy, name: `${v.name} (mine)`.slice(0, 80), columns: cols, ownerId: cu.user.id, isStandard: false })
    .returning({ id: listViews.id });
  return { ok: true, id: row.id };
}
