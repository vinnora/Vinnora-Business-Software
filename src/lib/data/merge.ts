/**
 * Merge duplicate records into one: the kept record takes the chosen values, everything linked to
 * the others (child records, comments, files) moves to it, and the others go to the recycle bin.
 * Server-only.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { getDb, inTransaction } from '@/lib/db';
import { objects, recordComments, recordFiles, records } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';
import { isComputed, isRelationship } from '@/lib/metadata/field-types';
import { fieldAccess } from './access';
import { writeHistory } from './history';
import { flatten, getRecord, RecordError, saveRecord } from './records';

type CU = NonNullable<CurrentUser>;

export const MAX_MERGE = 3;

/** Fields whose value can be chosen when merging. */
export function mergeableFields(cu: CU, obj: NonNullable<Awaited<ReturnType<typeof describeObject>>>) {
  return obj.fields.filter((f) => {
    if (isComputed(f.type)) return false;
    if (f.isSystem) return (f.apiName === 'name' && obj.nameFieldType !== 'autonumber') || f.apiName === 'ownerId';
    return fieldAccess(cu, obj.apiName, f.apiName).edit;
  });
}

/** Merges all of it, or nothing. */
export function mergeRecords(cu: CU, apiName: string, masterId: string, ids: string[], picks: Record<string, string>) {
  return inTransaction(() => mergeNow(cu, apiName, masterId, ids, picks));
}

async function mergeNow(cu: CU, apiName: string, masterId: string, ids: string[], picks: Record<string, string>) {
  const all = [...new Set([masterId, ...ids])];
  if (all.length < 2) throw new RecordError('Choose at least two records to merge');
  if (all.length > MAX_MERGE) throw new RecordError(`You can merge up to ${MAX_MERGE} records at a time`);
  const loaded = await Promise.all(all.map((id) => getRecord(cu, apiName, id)));
  const obj = loaded[0].object;
  const master = loaded.find((l) => l.record.id === masterId)!;
  const others = loaded.filter((l) => l.record.id !== masterId);
  if (!master.record.access.edit) throw new RecordError(`You can't edit the ${obj.label.toLowerCase()} you chose to keep`, 403);
  const blocked = others.find((o) => !o.record.access.delete);
  if (blocked) throw new RecordError(`You can't delete “${blocked.record.values.name}”, so it can't be merged`, 403);

  // Values chosen from the other records.
  const raw = new Map(loaded.map((l) => [l.record.id, flatten(l.row)]));
  const input: Record<string, unknown> = {};
  const encrypted: Record<string, unknown> = {};
  for (const f of mergeableFields(cu, obj)) {
    const from = picks[f.apiName];
    if (!from || from === masterId || !raw.has(from)) continue;
    const v = raw.get(from)![f.apiName];
    if (f.type === 'encrypted') encrypted[f.apiName] = v;
    else input[f.apiName] = v ?? '';
  }

  // What is in the books is cancelled, never merged away.
  const { deleteRefusal, isLocked, isSample } = await import('@/lib/finance/issued');
  const kept = raw.get(masterId)!;
  if (!isSample(cu, masterId) && (await isLocked(cu, apiName, masterId, kept))) throw new RecordError(`${kept.name} is already in the books, so nothing can be merged into it.`);
  for (const o of others) {
    const row = raw.get(o.record.id)!;
    const no = await deleteRefusal(cu, apiName, { id: o.record.id, name: String(row.name ?? ''), ownerId: null, data: row });
    if (no) throw new RecordError(no);
  }

  const db = await getDb();
  if (Object.keys(input).length) await saveRecord(cu, apiName, masterId, input, { skipDuplicateCheck: true });
  if (Object.keys(encrypted).length) {
    const [row] = await db.select({ data: records.data }).from(records).where(eq(records.id, masterId)).limit(1);
    const data = { ...row.data };
    for (const [k, v] of Object.entries(encrypted)) {
      if (v === undefined || v === null || v === '') delete data[k];
      else data[k] = v;
    }
    await db.update(records).set({ data }).where(eq(records.id, masterId));
  }

  const otherIds = others.map((o) => o.record.id);
  // Re-point every Link / Parent Link to the merged-away records.
  const allObjects = await db.select({ apiName: objects.apiName }).from(objects).where(eq(objects.orgId, cu.org.id));
  for (const o of allObjects) {
    const child = await describeObject(cu.org.id, o.apiName);
    if (!child) continue;
    for (const f of child.fields.filter((x) => isRelationship(x.type) && !x.isSystem && x.settings.referenceTo === apiName)) {
      await db
        .update(records)
        .set({ data: sql`jsonb_set(${records.data}, ${`{${f.apiName}}`}::text[], to_jsonb(${masterId}::text))`, updatedAt: new Date(), updatedById: cu.user.id })
        .where(and(eq(records.orgId, cu.org.id), eq(records.objectId, child.id), inArray(sql`${records.data}->>${f.apiName}`, otherIds)));
    }
  }
  await db.update(recordComments).set({ recordId: masterId }).where(and(eq(recordComments.orgId, cu.org.id), inArray(recordComments.recordId, otherIds)));
  await db.update(recordFiles).set({ recordId: masterId }).where(and(eq(recordFiles.orgId, cu.org.id), inArray(recordFiles.recordId, otherIds)));

  const now = new Date();
  await db.update(records).set({ isDeleted: true, deletedAt: now, updatedById: cu.user.id }).where(and(eq(records.orgId, cu.org.id), inArray(records.id, otherIds)));
  const names = others.map((o) => `“${String(o.record.values.name || '(no name)')}”`).join(', ');
  if (obj.trackHistory) {
    await writeHistory(cu, obj, masterId, null, null, 'merged', names);
    for (const o of others) await writeHistory(cu, obj, o.record.id, null, null, 'deleted');
  }
  return { id: masterId };
}
