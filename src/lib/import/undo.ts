/** What each import created, so that it can be taken back as a whole. Server-only. */
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { audit } from '@/lib/audit/log';
import { hasSystemPermission, type CurrentUser } from '@/lib/auth/current';
import { deleteRecord, RecordError } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { dataImports, records } from '@/lib/db/schema';
import { formatDateIN } from '@/lib/india';
import { describeObject } from '@/lib/metadata/describe';
import { reportError } from '@/lib/ops/report';
import type { PastImport, UndoResult } from './types';

type CU = NonNullable<CurrentUser>;
const UUID = /^[0-9a-f-]{36}$/i;
const AT_ONCE = 100;
const isAdmin = (cu: CU) => hasSystemPermission(cu, 'customizeApplication');

/** Adds created records to an import, or starts one. */
export async function rememberImport(cu: CU, object: string, ids: string[], opts: { importId?: string; fileName?: string }): Promise<string> {
  const db = await getDb();
  if (opts.importId && UUID.test(opts.importId)) {
    const [row] = await db
      .update(dataImports)
      .set({ recordIds: sql`${dataImports.recordIds} || ${JSON.stringify(ids)}::jsonb`, created: sql`${dataImports.created} + ${ids.length}` })
      .where(and(eq(dataImports.id, opts.importId), eq(dataImports.orgId, cu.org.id), eq(dataImports.object, object), eq(dataImports.createdById, cu.user.id), isNull(dataImports.undoneAt)))
      .returning({ id: dataImports.id });
    if (row) return row.id;
  }
  const [row] = await db
    .insert(dataImports)
    .values({ orgId: cu.org.id, object, createdById: cu.user.id, createdByName: cu.user.name, fileName: String(opts.fileName ?? '').slice(0, 200), created: ids.length, recordIds: ids })
    .returning({ id: dataImports.id });
  return row.id;
}

/** The latest imports this user may take back: their own, or everyone's for an administrator. */
export async function pastImports(cu: CU): Promise<PastImport[]> {
  const db = await getDb();
  const rows = await db
    .select({ id: dataImports.id, object: dataImports.object, fileName: dataImports.fileName, by: dataImports.createdByName, at: dataImports.createdAt, created: dataImports.created, undoneAt: dataImports.undoneAt })
    .from(dataImports)
    .where(and(eq(dataImports.orgId, cu.org.id), isAdmin(cu) ? undefined : eq(dataImports.createdById, cu.user.id)))
    .orderBy(desc(dataImports.createdAt))
    .limit(10);
  return Promise.all(rows.map(async ({ at, undoneAt, ...r }) => ({ ...r, label: (await describeObject(cu.org.id, r.object))?.pluralLabel ?? r.object, on: formatDateIN(at, cu.org.timezone || undefined), undone: Boolean(undoneAt) })));
}

export async function undoImportBatch(cu: CU, importId: string, skip: number): Promise<UndoResult> {
  const db = await getDb();
  const mine = and(eq(dataImports.id, importId), eq(dataImports.orgId, cu.org.id));
  const [row] = UUID.test(importId) ? await db.select().from(dataImports).where(mine).limit(1) : [];
  if (!row || (row.createdById !== cu.user.id && !isAdmin(cu))) return { ok: false, error: 'Import not found' };
  // The last ones first: records may point to those before them.
  const end = Math.max(0, row.recordIds.length - skip);
  const ids = row.recordIds.slice(Math.max(0, end - AT_ONCE), end).reverse();
  const live = new Map((ids.length ? await db.select({ id: records.id, name: records.name }).from(records).where(and(eq(records.orgId, cu.org.id), inArray(records.id, ids), eq(records.isDeleted, false))) : []).map((r) => [r.id, r.name]));
  const kept: { name: string; error: string }[] = [];
  const keptIds = new Set<string>();
  for (const id of ids) {
    const name = live.get(id);
    if (name === undefined) continue;
    try {
      await deleteRecord(cu, row.object, id, true);
    } catch (e) {
      if (!(e instanceof RecordError)) reportError('import', e, 'undo');
      kept.push({ name, error: e instanceof RecordError ? e.message : 'Something went wrong with this record' });
      keptIds.add(id);
    }
  }
  const gone = ids.filter((id) => !keptIds.has(id));
  const left = row.recordIds.filter((id) => !gone.includes(id));
  await db.update(dataImports).set({ recordIds: left, ...(left.length ? {} : { undoneAt: new Date() }) }).where(mine);
  const removed = [...live.keys()].filter((id) => !keptIds.has(id)).length;
  if (removed) {
    const label = (await describeObject(cu.org.id, row.object))?.pluralLabel ?? row.object;
    await audit(cu, { category: 'data', action: 'records.import-undone', summary: `Took back an import of ${label}: ${removed} moved to the recycle bin`, details: { object: row.object, importId, fileName: row.fileName, removed, kept: kept.length } });
  }
  return { ok: true, removed, kept, done: end - ids.length <= 0 };
}
