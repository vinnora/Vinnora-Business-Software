/** Field history: what changed on a record, who changed it and when. Server-only. */
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { recordHistory, records, users } from '@/lib/db/schema';
import type { ObjectDef } from '@/lib/metadata/describe';
import { isComputed, isRelationship } from '@/lib/metadata/field-types';
import { fieldAccess } from './access';

type CU = NonNullable<CurrentUser>;

/** System fields worth tracking; the audit fields change on every save and are left out. */
const TRACKED_SYSTEM = new Set(['name', 'ownerId']);

const norm = (v: unknown) => (v === undefined || v === '' || (Array.isArray(v) && !v.length) ? null : v);

/**
 * Record a save. `before` null = created. `event` records a single deleted / merged event, with
 * `note` as its text.
 */
export async function writeHistory(
  cu: CU,
  obj: ObjectDef,
  recordId: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  event?: 'deleted' | 'merged',
  note?: string,
) {
  const db = await getDb();
  const base = { orgId: cu.org.id, objectId: obj.id, recordId, changedById: cu.user.id };
  if (event) {
    await db.insert(recordHistory).values({ ...base, event, newValue: note ?? null });
    return;
  }
  if (!before || !after) {
    await db.insert(recordHistory).values({ ...base, event: 'created' });
    return;
  }
  const rows: (typeof recordHistory.$inferInsert)[] = [];
  for (const f of obj.fields) {
    if (isComputed(f.type) || (f.isSystem && !TRACKED_SYSTEM.has(f.apiName))) continue;
    const a = norm(before[f.apiName]);
    const b = norm(after[f.apiName]);
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    // Encrypted values are never copied into history; only the fact that they changed.
    const secret = f.type === 'encrypted';
    rows.push({ ...base, event: 'updated', field: f.apiName, oldValue: secret ? null : a, newValue: secret ? null : b });
  }
  if (rows.length) await db.insert(recordHistory).values(rows);
}

export interface HistoryEntry {
  id: string;
  event: string;
  field: string | null;
  oldValue: unknown;
  newValue: unknown;
  /** Display names for Link values. */
  oldName?: string;
  newName?: string;
  by: string;
  at: string;
}

/** Latest history of a record, limited to fields the user may read. */
export async function getHistory(cu: CU, obj: ObjectDef, recordId: string, limit = 100): Promise<HistoryEntry[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(recordHistory)
    .where(and(eq(recordHistory.orgId, cu.org.id), eq(recordHistory.recordId, recordId)))
    .orderBy(desc(recordHistory.createdAt), desc(recordHistory.id))
    .limit(limit);
  const visible = rows.filter((r) => !r.field || !obj.byApi[r.field] || obj.byApi[r.field].isSystem || fieldAccess(cu, obj.apiName, r.field).read);

  // Names of the people who made changes and of linked records.
  const userIds = new Set<string>();
  const recIds = new Set<string>();
  for (const r of visible) {
    if (r.changedById) userIds.add(r.changedById);
    const f = r.field ? obj.byApi[r.field] : null;
    if (!f || !isRelationship(f.type)) continue;
    for (const v of [r.oldValue, r.newValue]) if (typeof v === 'string') (f.settings.referenceTo === 'User' ? userIds : recIds).add(v);
  }
  const names = new Map<string, string>();
  if (userIds.size) for (const u of await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.orgId, cu.org.id), inArray(users.id, [...userIds])))) names.set(u.id, u.name);
  if (recIds.size) for (const r of await db.select({ id: records.id, name: records.name }).from(records).where(and(eq(records.orgId, cu.org.id), inArray(records.id, [...recIds])))) names.set(r.id, r.name);

  return visible.map((r) => ({
    id: r.id,
    event: r.event,
    field: r.field,
    oldValue: r.oldValue,
    newValue: r.newValue,
    oldName: typeof r.oldValue === 'string' ? names.get(r.oldValue) : undefined,
    newName: typeof r.newValue === 'string' ? names.get(r.newValue) : undefined,
    by: (r.changedById && names.get(r.changedById)) || 'Someone',
    at: r.createdAt.toISOString(),
  }));
}
