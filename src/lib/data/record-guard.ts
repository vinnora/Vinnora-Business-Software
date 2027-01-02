/**
 * Records named by an id that came from the browser. Engines and raw reads work with the whole
 * workspace, so an action looks its record up here first: someone it isn't shared with is told it
 * doesn't exist. Server-only.
 */
import { describeObject } from '@/lib/metadata/describe';
import { isId, rawRecord, str, type CU, type RawRecord } from '@/lib/finance/system';
import { recordAccess } from './access';
import { canQueryField } from './records';

/** The stored record when this person may see (or change) it, otherwise null. */
export async function recordFor(cu: CU, apiName: string, id: unknown, what: 'read' | 'edit' = 'read'): Promise<RawRecord | null> {
  const [obj, r] = await Promise.all([describeObject(cu.org.id, apiName), rawRecord(cu.org.id, apiName, id)]);
  return obj && r && recordAccess(cu, obj, r)[what] ? r : null;
}

/** The email on a linked contact, customer or vendor, when this person may see it there. */
export async function emailOn(cu: CU, apiName: string, id: unknown): Promise<string> {
  const r = isId(id) ? await recordFor(cu, apiName, id) : null;
  if (!r || !str(r.data.email)) return '';
  const obj = await describeObject(cu.org.id, apiName);
  return obj && canQueryField(cu, obj, 'email') ? str(r.data.email) : '';
}

/** The refusal to give back when any of these records (object, id) isn't this person's to see or change; null when all are. */
export async function notFor(cu: CU, what: 'read' | 'edit', ...list: [apiName: string, id: unknown][]): Promise<{ ok: false; error: string } | null> {
  const found = await Promise.all(list.map(([apiName, id]) => recordFor(cu, apiName, id, what)));
  return found.every(Boolean) ? null : { ok: false, error: 'Not found' };
}
