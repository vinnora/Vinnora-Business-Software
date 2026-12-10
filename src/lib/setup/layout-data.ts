/** Data for the in-place page layout editor. Server-only. */
import type { CurrentUser } from '@/lib/auth/current';
import type { LayoutField, LinkOption, RelatedOption } from '@/components/setup/layout-editor';
import { describeObject, type ObjectDef } from '@/lib/metadata/describe';
import { isComputed } from '@/lib/metadata/field-types';
import { listObjects } from '@/lib/metadata/queries';

export function layoutFields(obj: ObjectDef): LayoutField[] {
  return obj.fields.map((f) => ({
    apiName: f.apiName,
    label: f.label,
    type: f.type,
    required: f.required && !(f.apiName === 'name' && obj.nameFieldType === 'autonumber'),
    computed: isComputed(f.type) || (f.apiName === 'name' && obj.nameFieldType === 'autonumber'),
    system: f.isSystem && f.apiName !== 'name' && f.apiName !== 'ownerId',
  }));
}

/** Child relationships that can be shown as related lists on this object. */
export async function relatedOptions(cu: NonNullable<CurrentUser>, obj: ObjectDef): Promise<RelatedOption[]> {
  const out: RelatedOption[] = [];
  for (const o of await listObjects(cu.org.id)) {
    const d = await describeObject(cu.org.id, o.apiName);
    if (!d) continue;
    for (const f of d.fields) {
      if ((f.type === 'lookup' || f.type === 'masterdetail') && f.settings.referenceTo === obj.apiName && !f.isSystem) {
        out.push({
          object: d.apiName,
          field: f.apiName,
          label: `${f.settings.relationshipLabel || d.pluralLabel} (${d.label} › ${f.label})`,
          fields: d.fields.filter((x) => x.apiName !== f.apiName).map((x) => ({ apiName: x.apiName, label: x.label })),
        });
      }
    }
  }
  return out;
}

/** Link fields of this object with the fields of the records they point to, for linked-record widgets. */
export async function linkOptions(cu: NonNullable<CurrentUser>, obj: ObjectDef): Promise<LinkOption[]> {
  const out: LinkOption[] = [];
  for (const f of obj.fields) {
    if ((f.type !== 'lookup' && f.type !== 'masterdetail') || !f.settings.referenceTo) continue;
    const target = await describeObject(cu.org.id, f.settings.referenceTo);
    if (!target) continue;
    out.push({ field: f.apiName, label: `${f.label} (${target.label})`, fields: target.fields.filter((x) => !['createdById', 'updatedById'].includes(x.apiName)).map((x) => ({ apiName: x.apiName, label: x.label })) });
  }
  return out;
}
