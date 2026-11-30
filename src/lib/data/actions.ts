'use server';

import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/current';
import { deleteRecord, RecordError, saveRecord } from './records';

export type SaveState = { error?: string; fieldErrors?: Record<string, string>; values?: Record<string, unknown> } | undefined;

const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/;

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

  let savedId: string;
  try {
    savedId = await saveRecord(cu, object, id, input);
  } catch (e) {
    if (e instanceof RecordError) return { error: e.message, fieldErrors: e.fieldErrors, values: input };
    throw e;
  }
  const returnTo = String(form.get('returnTo') || '');
  if (form.get('saveAndNew')) redirect(`/app/${app}/${object}/new${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ''}`);
  if (returnTo.startsWith(`/app/${app}/`)) redirect(returnTo);
  redirect(`/app/${app}/${object}/${savedId}`);
}

export async function deleteRecordAction(form: FormData) {
  const cu = await requireUser();
  const app = String(form.get('app') || '');
  const object = String(form.get('object') || '');
  const id = String(form.get('id') || '');
  if (!SAFE_SEGMENT.test(app) || !SAFE_SEGMENT.test(object)) throw new Error('Invalid request');
  await deleteRecord(cu, object, id);
  redirect(`/app/${app}/${object}`);
}
