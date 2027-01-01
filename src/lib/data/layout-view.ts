/** Turn a page layout into what record pages and forms render. Server-only. */
import type { CurrentUser } from '@/lib/auth/current';
import type { LayoutDefinition } from '@/lib/db/schema';
import type { FormField, FormSection } from '@/components/records/record-form';
import type { FieldDef, ObjectDef } from '@/lib/metadata/describe';
import { INLINE_EDIT_TYPES, isComputed } from '@/lib/metadata/field-types';
import { isManagedField } from '@/lib/crm/scoring';
import { fieldAccess } from './access';
import { FIRST_NAME, GAP, LAST_NAME, personLayout, SALUTATION, withGap } from '@/lib/metadata/field-rules';

/** The empty cell beside Salutation on person records (rendered as nothing). */
const GAP_FIELD: FieldDef = { apiName: GAP, label: '', type: 'spacer', required: false, unique: false, isCustom: false, isSystem: true, isLocked: true, settings: {}, sortOrder: 0 };
const GAP_INPUT: FormField = { apiName: GAP, label: '', type: 'spacer', required: false, editable: false, settings: {} };

type CU = NonNullable<CurrentUser>;

/** Layout to use when an object has none: every field in two columns. */
export function fallbackLayout(obj: ObjectDef): LayoutDefinition {
  const main = obj.fields.filter((f) => !['createdById', 'createdAt', 'updatedById', 'updatedAt'].includes(f.apiName)).map((f) => f.apiName);
  const half = Math.ceil(main.length / 2);
  return {
    sections: [
      { id: 'details', label: 'Details', columns: 2, fields: [main.slice(0, half), main.slice(half)] },
      { id: 'system', label: 'System Information', columns: 2, fields: [['createdById', 'createdAt'], ['updatedById', 'updatedAt']] },
    ],
    relatedLists: [],
    highlights: [],
  };
}

/** Sections with the fields this user may read, for the record detail view. */
export function detailSections(cu: CU, obj: ObjectDef, layout: LayoutDefinition) {
  return (obj.person ? personLayout(layout) : layout).sections
    .map((s) => {
      const cols = s.fields.map((col) => col.map((api) => obj.byApi[api]).filter((f): f is FieldDef => Boolean(f) && (f.isSystem || fieldAccess(cu, obj.apiName, f.apiName).read)));
      return { ...s, fields: obj.person ? withGap(cols, GAP_FIELD) : cols };
    })
    .filter((s) => s.fields.some((c) => c.length));
}

/** Sections for the create / edit form. `rtValues`: dropdown values the record type allows, per field. */
export function formSections(cu: CU, obj: ObjectDef, layout: LayoutDefinition, isNew: boolean, rtValues: Record<string, string[]> = {}): FormSection[] {
  const readOnly = new Set(layout.readOnly || []);
  const required = new Set(layout.required || []);
  const toField = (f: FieldDef): FormField | null => {
    if (['createdById', 'createdAt', 'updatedById', 'updatedAt'].includes(f.apiName)) return null;
    if (isNew && (isComputed(f.type) || (f.apiName === 'name' && obj.nameFieldType === 'autonumber'))) return null;
    const fa = fieldAccess(cu, obj.apiName, f.apiName);
    if (!f.isSystem && !fa.read) return null;
    // A person's name is worked out from First Name and Last Name.
    const computed = isComputed(f.type) || (f.apiName === 'name' && (obj.nameFieldType === 'autonumber' || obj.person));
    // Locked status fields on existing records stay editable; only computed values are read-only.
    const editable = !computed && !readOnly.has(f.apiName) && !isManagedField(obj.apiName, f.apiName) && (f.isSystem ? f.apiName === 'name' || f.apiName === 'ownerId' : fa.edit);
    const isRequired = (f.required || required.has(f.apiName)) && editable;
    const startsWith = !isNew ? undefined : f.type === 'picklist' ? (f.settings.defaultValue ?? f.settings.values?.find((v) => v.isDefault)?.value) : f.type === 'checkbox' ? f.settings.defaultValue : undefined;
    return {
      apiName: f.apiName,
      label: f.label,
      type: computed && f.type !== 'autonumber' ? 'text' : f.type,
      required: isRequired,
      prefillFirst: isNew && f.type === 'picklist' && isRequired,
      editable,
      helpText: f.helpText,
      settings: {
        length: f.settings.length,
        scale: f.settings.scale,
        lines: f.settings.lines,
        referenceTo: f.settings.referenceTo,
        values: rtValues[f.apiName] ? (f.settings.values || []).filter((v) => rtValues[f.apiName].includes(v.value)) : f.settings.values,
        controllingField: f.settings.controllingField,
        dependencies: f.settings.dependencies,
        defaultValue: startsWith === undefined || startsWith === null || startsWith === '' ? undefined : String(startsWith),
      },
    };
  };
  const sections = (obj.person ? personLayout(layout) : layout).sections
    .filter((s) => s.id !== 'system')
    .map((s) => {
      const cols = s.fields.map((col) => col.map((api) => (obj.byApi[api] ? toField(obj.byApi[api]) : null)).filter((x): x is FormField => Boolean(x)));
      return { id: s.id, label: s.label, columns: s.columns, fields: obj.person ? withGap(cols, GAP_INPUT) : cols };
    })
    .filter((s) => s.fields.some((c) => c.length));
  return isNew ? requiredFirst(obj, sections, toField) : sections;
}

/** These fields as form inputs, wherever they are on the layout; ones the user can't change are left out. */
export function fieldsForForm(cu: CU, obj: ObjectDef, names: string[], isNew: boolean): FormField[] {
  if (!names.length) return [];
  const sections = formSections(cu, obj, { sections: [{ id: 'extra', label: '', columns: 1, fields: [names] }], relatedLists: [], highlights: [] }, isNew);
  const found = new Map(sections.flatMap((s) => s.fields.flat()).map((f) => [f.apiName, f]));
  return names.map((n) => found.get(n)).filter((f): f is FormField => Boolean(f?.editable));
}

/**
 * New records: every required field in one section at the top, so it can be filled in quickly, in the
 * layout's order. A dropdown a required one depends on comes along (just before it), and a required
 * field missing from the layout is added, so saving never fails on a field the user didn't see.
 */
function requiredFirst(obj: ObjectDef, sections: FormSection[], toField: (f: FieldDef) => FormField | null): FormSection[] {
  const inLayout = new Map<string, FormField>();
  for (const sec of sections) for (const col of sec.fields) for (const f of col) inLayout.set(f.apiName, f);
  // Layout order reads across the columns of each section, row by row.
  const ordered: FormField[] = [];
  for (const sec of sections) {
    const rows = Math.max(...sec.fields.map((c) => c.length));
    for (let r = 0; r < rows; r++) for (const col of sec.fields) if (col[r]) ordered.push(col[r]);
  }
  const missing = obj.fields
    .filter((f) => !inLayout.has(f.apiName) && f.required)
    .map(toField)
    .filter((f): f is FormField => Boolean(f?.required));
  const top: FormField[] = [];
  const add = (f: FormField | undefined) => {
    if (!f || top.includes(f)) return;
    const name = f.settings.controllingField;
    const def = name ? obj.byApi[name] : undefined;
    const ctl = name ? (inLayout.get(name) ?? (def ? (toField(def) ?? undefined) : undefined)) : undefined;
    if (ctl && ctl.editable) add(ctl);
    top.push(f);
  };
  // Person objects: Salutation and First Name come along with Last Name: Salutation on its own row,
  // then First Name and Last Name side by side.
  if (obj.person && inLayout.has(LAST_NAME)) {
    if (inLayout.has(SALUTATION) && inLayout.has(FIRST_NAME)) {
      add(inLayout.get(SALUTATION));
      add(GAP_INPUT);
    }
    add(inLayout.get(FIRST_NAME));
    add(inLayout.get(LAST_NAME));
  }
  for (const f of [...ordered, ...missing]) if (f.required) add(f);
  if (!top.length) return sections;
  const moved = new Set(top.map((f) => f.apiName));
  const rest = sections.map((sec) => ({ ...sec, fields: sec.fields.map((col) => col.filter((f) => !moved.has(f.apiName))) })).filter((sec) => sec.fields.some((c) => c.length));
  // Two columns, filled left-right so the order reads naturally.
  const columns: FormField[][] = top.length > 1 ? [top.filter((_, i) => i % 2 === 0), top.filter((_, i) => i % 2 === 1)] : [top];
  return [{ id: 'required', label: 'Required information', columns: top.length > 1 ? 2 : 1, fields: columns }, ...rest];
}

/**
 * A section's fields in reading order, row by row across its columns. Laid out in a two-column grid,
 * each row's fields sit side by side, and a longer column flows into both sides instead of leaving a
 * gap beside it.
 */
export function rowMajor<T>(cols: T[][]): T[] {
  const out: T[] = [];
  const rows = Math.max(0, ...cols.map((c) => c.length));
  for (let r = 0; r < rows; r++) for (const c of cols) if (c[r] !== undefined) out.push(c[r]);
  return out;
}

/** Fields for list columns / related lists (by api name, only readable ones). */
export function columnFields(cu: CU, obj: ObjectDef, apiNames: string[]): FieldDef[] {
  return apiNames.map((a) => obj.byApi[a]).filter((f): f is FieldDef => Boolean(f) && (f.isSystem || fieldAccess(cu, obj.apiName, f.apiName).read));
}

/** Client-safe subset of a field for FieldValue. */
export const displayField = (f: FieldDef) => ({ apiName: f.apiName, type: f.type, settings: f.settings });

/** Can this user change the field from a list cell, a board or bulk edit? */
export function inlineEditable(cu: CU, obj: ObjectDef, f: FieldDef): boolean {
  if (!INLINE_EDIT_TYPES.has(f.type) || isComputed(f.type)) return false;
  if (f.isSystem) return (f.apiName === 'name' && obj.nameFieldType !== 'autonumber') || f.apiName === 'ownerId';
  return fieldAccess(cu, obj.apiName, f.apiName).edit;
}

/** Client-safe field for grid cells and editors. */
export const editableField = (f: FieldDef) => ({
  apiName: f.apiName,
  label: f.label,
  type: f.type,
  settings: { scale: f.settings.scale, returnType: f.settings.returnType, referenceTo: f.settings.referenceTo, values: f.settings.values },
});
