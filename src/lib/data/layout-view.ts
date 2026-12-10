/** Turn a page layout into what record pages and forms render. Server-only. */
import type { CurrentUser } from '@/lib/auth/current';
import type { LayoutDefinition } from '@/lib/db/schema';
import type { FormField, FormSection } from '@/components/records/record-form';
import type { FieldDef, ObjectDef } from '@/lib/metadata/describe';
import { INLINE_EDIT_TYPES, isComputed } from '@/lib/metadata/field-types';
import { isManagedField } from '@/lib/crm/scoring';
import { fieldAccess } from './access';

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
  return layout.sections
    .map((s) => ({
      ...s,
      fields: s.fields.map((col) => col.map((api) => obj.byApi[api]).filter((f): f is FieldDef => Boolean(f) && (f.isSystem || fieldAccess(cu, obj.apiName, f.apiName).read))),
    }))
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
    const computed = isComputed(f.type) || (f.apiName === 'name' && obj.nameFieldType === 'autonumber');
    // Locked status fields on existing records stay editable; only computed values are read-only.
    const editable = !computed && !readOnly.has(f.apiName) && !isManagedField(obj.apiName, f.apiName) && (f.isSystem ? f.apiName === 'name' || f.apiName === 'ownerId' : fa.edit);
    const isRequired = (f.required || required.has(f.apiName)) && editable;
    const pickDefault = isNew && f.type === 'picklist' ? (f.settings.defaultValue ?? f.settings.values?.find((v) => v.isDefault)?.value) : undefined;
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
        defaultValue: pickDefault === undefined || pickDefault === null || pickDefault === '' ? undefined : String(pickDefault),
      },
    };
  };
  return layout.sections
    .filter((s) => s.id !== 'system')
    .map((s) => ({ id: s.id, label: s.label, columns: s.columns, fields: s.fields.map((col) => col.map((api) => (obj.byApi[api] ? toField(obj.byApi[api]) : null)).filter((x): x is FormField => Boolean(x))) }))
    .filter((s) => s.fields.some((c) => c.length));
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
