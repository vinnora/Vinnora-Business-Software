'use server';

import { describeObject } from '@/lib/metadata/describe';
import { and, eq, inArray } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { validationRules } from '@/lib/db/schema';
import { audit } from '@/lib/audit/log';
import { ConflictError, deleteRecord, DuplicateError, getRecord, RecordError, saveRecord, type SaveMessage } from './records';

export type SaveState =
  | {
      error?: string;
      fieldErrors?: Record<string, string>;
      messages?: SaveMessage[];
      values?: Record<string, unknown>;
      /** Possible duplicates found by duplicate rules; `canOverride` = the user may save anyway. */
      duplicates?: { id: string; name: string; canView: boolean }[];
      canOverride?: boolean;
      /** Fields someone else changed while the form was open: their value now, as the form sends it. */
      theirs?: Record<string, string[]>;
    }
  | undefined;

const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;

/**
 * Add ?saved=<what was saved> so the next page confirms the save, and ?notice=<rule ids> for the
 * success messages of alert rules.
 */
function withNotices(url: string, notices: string[], saved: string) {
  const [path, query = ''] = url.split('?');
  const qs = new URLSearchParams(query);
  qs.set('saved', saved);
  if (notices.length) qs.set('notice', notices.join(','));
  return `${path}?${qs}`;
}

/**
 * Save from the record form. The form posts every field as `f:<apiName>`; multi-select values repeat.
 * Hidden inputs: app, object, id (blank for new), saveAndNew, returnTo.
 */
export async function saveRecordAction(_prev: SaveState, form: FormData): Promise<SaveState> {
  const cu = await requireUser();
  const app = String(form.get('app') || '');
  const object = String(form.get('object') || '');
  const id = String(form.get('id') || '') || null;
  if (!SAFE_SEGMENT.test(app) || !SAFE_SEGMENT.test(object)) return { error: 'Invalid request' };

  const input: Record<string, unknown> = {};
  for (const key of new Set([...form.keys()])) {
    if (!key.startsWith('f:')) continue;
    const name = key.slice(2);
    const all = form.getAll(key).map(String);
    input[name] = form.get(`multi:${name}`) ? all.filter(Boolean) : all[all.length - 1];
  }
  const rt = String(form.get('recordTypeId') || '');
  if (rt) input.recordTypeId = rt;
  // Unticked checkboxes are absent from the form data.
  for (const key of form.keys()) if (key.startsWith('cb:')) input[key.slice(3)] = form.has(`f:${key.slice(3)}`);

  // What changed fields were when the form opened, to notice that someone else changed them since.
  const was: Record<string, unknown> = {};
  for (const key of form.keys()) {
    if (!key.startsWith('was:')) continue;
    try {
      const list = (JSON.parse(String(form.get(key))) as unknown[]).map(String);
      const name = key.slice(4);
      was[name] = form.get(`multi:${name}`) ? list.filter(Boolean) : form.has(`cb:${name}`) ? list.length > 0 : (list[list.length - 1] ?? '');
    } catch {
      return { error: 'Invalid request' };
    }
  }

  let saved: { id: string; notices: string[] };
  try {
    saved = await saveRecord(cu, object, id, input, { allowDuplicates: form.get('allowDuplicates') === '1', was });
  } catch (e) {
    if (e instanceof ConflictError) return { error: e.message, fieldErrors: e.fieldErrors, values: input, theirs: e.theirs };
    if (e instanceof DuplicateError) {
      return { error: e.message, values: input, duplicates: e.duplicates.map((d) => ({ id: d.id, name: d.name, canView: d.canView })), canOverride: !e.blocking };
    }
    if (e instanceof RecordError) return { error: e.message, fieldErrors: e.fieldErrors, messages: e.messages, values: input };
    throw e;
  }
  const what = (await describeObject(cu.org.id, object))?.label ?? 'Record';
  const returnTo = String(form.get('returnTo') || '');
  if (form.get('saveAndNew')) redirect(withNotices(`/app/${app}/${object}/new${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ''}`, saved.notices, what));
  if (returnTo.startsWith(`/app/${app}/`)) redirect(withNotices(returnTo, saved.notices, what));
  redirect(withNotices(`/app/${app}/${object}/${saved.id}`, saved.notices, what));
}

/** Success messages for the ids in ?notice=, limited to the user's workspace. */
export async function getSaveNotices(ids: string[]): Promise<{ id: string; text: string; display: 'banner' | 'toast' }[]> {
  const cu = await requireUser();
  const valid = ids.filter((i) => UUID_RE.test(i)).slice(0, 10);
  if (!valid.length) return [];
  const db = await getDb();
  const rows = await db
    .select({ id: validationRules.id, text: validationRules.errorMessage, display: validationRules.display })
    .from(validationRules)
    .where(and(eq(validationRules.orgId, cu.org.id), eq(validationRules.messageType, 'success'), inArray(validationRules.id, valid)));
  return rows.map((r) => ({ id: r.id, text: r.text, display: r.display === 'toast' ? 'toast' : 'banner' }));
}

export async function deleteRecordAction(form: FormData) {
  const cu = await requireUser();
  const app = String(form.get('app') || '');
  const object = String(form.get('object') || '');
  const id = String(form.get('id') || '');
  if (!SAFE_SEGMENT.test(app) || !SAFE_SEGMENT.test(object)) throw new Error('Invalid request');
  const { object: obj, record } = await getRecord(cu, object, id);
  await deleteRecord(cu, object, id);
  const name = String(record.values.name ?? '');
  await audit(cu, { category: 'data', action: 'record.deleted', summary: `Deleted ${obj.label}${name ? ` "${name}"` : ''}`, details: { object: obj.apiName, id, name } });
  redirect(`/app/${app}/${object}`);
}
