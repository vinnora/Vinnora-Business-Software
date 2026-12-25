'use server';

/** Changes made from list views: one cell (grid editing, board moves) or many records at once. */
import { audit } from '@/lib/audit/log';
import { requireUser } from '@/lib/auth/current';
import { describeObject } from '@/lib/metadata/describe';
import { deleteRecord, DuplicateError, getRecord, RecordError, saveRecord } from './records';

const SAFE = /^[A-Za-z0-9_]+$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;
const MAX_BULK = 200;

export type CellResult =
  | { ok: true; values: Record<string, unknown>; refNames: Record<string, string> }
  | { ok: false; error: string; duplicates?: { id: string; name: string; canView: boolean }[]; canOverride?: boolean };

function failure(e: unknown, field: string): Extract<CellResult, { ok: false }> {
  if (e instanceof DuplicateError) {
    return { ok: false, error: e.message, duplicates: e.duplicates.map((d) => ({ id: d.id, name: d.name, canView: d.canView })), canOverride: !e.blocking };
  }
  if (e instanceof RecordError) {
    const msg = e.fieldErrors[field] || Object.values(e.fieldErrors)[0] || e.messages[0]?.text || e.message;
    return { ok: false, error: msg };
  }
  throw e;
}

/** Save one field of one record; returns the record's fresh values (formulas may change too). */
export async function updateRecordField(object: string, id: string, field: string, value: unknown, allowDuplicates = false): Promise<CellResult> {
  const cu = await requireUser();
  if (!SAFE.test(object) || !SAFE.test(field) || !UUID_RE.test(id)) return { ok: false, error: 'Invalid request' };
  try {
    await saveRecord(cu, object, id, { [field]: value }, { allowDuplicates });
    const { record } = await getRecord(cu, object, id);
    return { ok: true, values: record.values, refNames: record.refNames };
  } catch (e) {
    return failure(e, field);
  }
}

export interface BulkResult {
  done: number;
  failed: { id: string; name: string; error: string }[];
}

/** Set one field to the same value on many records. Each record is saved (and checked) on its own. */
export async function bulkUpdateField(object: string, ids: string[], field: string, value: unknown): Promise<BulkResult> {
  const cu = await requireUser();
  if (!SAFE.test(object) || !SAFE.test(field)) return { done: 0, failed: [{ id: '', name: '', error: 'Invalid request' }] };
  const list = [...new Set(ids.filter((i) => UUID_RE.test(i)))].slice(0, MAX_BULK);
  const out: BulkResult = { done: 0, failed: [] };
  for (const id of list) {
    try {
      // Bulk edits never create new duplicates silently: warnings count as failures.
      await saveRecord(cu, object, id, { [field]: value });
      out.done++;
    } catch (e) {
      const f = failure(e, field);
      let name = '';
      try {
        name = String((await getRecord(cu, object, id)).record.values.name ?? '');
      } catch {}
      out.failed.push({ id, name, error: f.error });
    }
  }
  if (out.done) {
    const obj = await describeObject(cu.org.id, object);
    const label = obj?.byApi[field]?.label ?? field;
    await audit(cu, {
      category: 'data',
      action: 'records.bulk-updated',
      summary: `Set ${label} on ${plural(out.done, obj)}`,
      details: { object, field, count: out.done, failed: out.failed.length },
    });
  }
  return out;
}

const plural = (n: number, obj: { label: string; pluralLabel: string } | null) => `${n} ${n === 1 ? (obj?.label ?? 'record') : (obj?.pluralLabel ?? 'records')}`;

/** Move many records to the recycle bin. */
export async function bulkDelete(object: string, ids: string[]): Promise<BulkResult> {
  const cu = await requireUser();
  if (!SAFE.test(object)) return { done: 0, failed: [{ id: '', name: '', error: 'Invalid request' }] };
  const list = [...new Set(ids.filter((i) => UUID_RE.test(i)))].slice(0, MAX_BULK);
  const out: BulkResult = { done: 0, failed: [] };
  for (const id of list) {
    try {
      await deleteRecord(cu, object, id);
      out.done++;
    } catch (e) {
      if (!(e instanceof RecordError)) throw e;
      out.failed.push({ id, name: '', error: e.message });
    }
  }
  if (out.done) {
    const obj = await describeObject(cu.org.id, object);
    await audit(cu, { category: 'data', action: 'records.bulk-deleted', summary: `Deleted ${plural(out.done, obj)}`, details: { object, count: out.done, failed: out.failed.length } });
  }
  return out;
}
