/** Rows for the field access grids. Server-only. */
import { isComputed } from '@/lib/metadata/field-types';
import type { ObjectDef } from '@/lib/metadata/describe';

/** Every field but the system ones; required fields are shown but can't be closed (records need them). */
export function fieldSecurityRows(obj: ObjectDef) {
  return obj.fields
    .filter((f) => !f.isSystem)
    .map((f) => ({ api: f.apiName, label: f.label, locked: f.required, note: f.required ? 'required' : isComputed(f.type) ? 'calculated' : undefined }));
}
