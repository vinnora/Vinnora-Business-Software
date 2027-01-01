'use server';

/** Creating a record from a Link field of another one, with only the fields it needs. */
import type { FormField } from '@/components/records/record-form';
import { requireUser } from '@/lib/auth/current';
import { describeObject, getRecordTypes, objectLayout } from '@/lib/metadata/describe';
import { splitName } from '@/lib/metadata/field-rules';
import type { SaveState } from './actions';
import { formInput } from './form-input';
import { fallbackLayout, fieldsForForm, formSections, rowMajor } from './layout-view';
import { canCreateFromLookup } from './quick-create';
import { DuplicateError, recordName, RecordError, saveRecord } from './records';

export interface QuickForm {
  label: string;
  fields: FormField[];
  values: Record<string, unknown>;
  recordTypes: { id: string; label: string }[];
  recordTypeId?: string;
}

/** The required fields of a new record. What was typed in the search box becomes its name. */
export async function quickCreateForm(object: string, typed = '', recordTypeId?: string): Promise<QuickForm | { error: string }> {
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  if (!obj || !(await canCreateFromLookup(cu, obj))) return { error: 'You can’t create this record' };
  const rts = (await getRecordTypes(cu.org.id, obj.id)).filter((r) => r.isActive);
  const rt = rts.find((r) => r.id === recordTypeId) ?? rts.find((r) => r.isDefault) ?? rts[0];
  const layout = (await objectLayout(cu.org.id, obj.id)) ?? fallbackLayout(obj);
  const sections = formSections(cu, obj, layout, true, rt?.picklistValues);
  const name = typed.trim().slice(0, 200);
  return {
    label: obj.label,
    fields: rowMajor((sections.find((s) => s.id === 'required') ?? sections[0])?.fields ?? []),
    values: name ? (obj.person ? splitName(name) : { name }) : {},
    recordTypes: rts.map((r) => ({ id: r.id, label: r.label })),
    recordTypeId: rt?.id,
  };
}

export type QuickSaved = { id: string; name: string } | (NonNullable<SaveState> & { id?: undefined });

export async function quickCreate(form: FormData): Promise<QuickSaved> {
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, String(form.get('object') || ''));
  if (!obj || !(await canCreateFromLookup(cu, obj))) return { error: 'You can’t create this record' };
  const values = formInput(form);
  try {
    const { id } = await saveRecord(cu, obj.apiName, null, values, { allowDuplicates: form.get('allowDuplicates') === '1' });
    return { id, name: (await recordName(cu, obj.apiName, id)) ?? '' };
  } catch (e) {
    if (e instanceof DuplicateError) return { error: e.message, values, duplicates: e.duplicates.map((d) => ({ id: d.id, name: d.name, canView: d.canView })), canOverride: !e.blocking };
    if (e instanceof RecordError) return { error: e.message, fieldErrors: e.fieldErrors, messages: e.messages, values, extra: fieldsForForm(cu, obj, Object.keys(e.fieldErrors), true) };
    throw e;
  }
}
