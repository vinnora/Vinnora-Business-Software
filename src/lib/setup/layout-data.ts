/** Data for the layout editor and assignments. Server-only. */
import { and, asc, eq } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import type { LayoutField, RelatedOption } from '@/components/setup/layout-editor';
import { getDb } from '@/lib/db';
import { layoutAssignments, pageLayouts, profiles, recordTypes } from '@/lib/db/schema';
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

export async function layoutsWithAssignments(orgId: string, obj: ObjectDef) {
  const db = await getDb();
  const [layouts, profs, rts, assigns] = await Promise.all([
    db.select({ id: pageLayouts.id, name: pageLayouts.name, isDefault: pageLayouts.isDefault, updatedAt: pageLayouts.updatedAt }).from(pageLayouts).where(eq(pageLayouts.objectId, obj.id)).orderBy(asc(pageLayouts.name)),
    db.select({ id: profiles.id, name: profiles.name }).from(profiles).where(eq(profiles.orgId, orgId)).orderBy(asc(profiles.name)),
    db.select({ id: recordTypes.id, label: recordTypes.label, isActive: recordTypes.isActive }).from(recordTypes).where(eq(recordTypes.objectId, obj.id)).orderBy(asc(recordTypes.label)),
    db.select().from(layoutAssignments).where(and(eq(layoutAssignments.orgId, orgId), eq(layoutAssignments.objectId, obj.id))),
  ]);
  return { layouts, profiles: profs, recordTypes: rts, assignments: assigns.map((a) => ({ profileId: a.profileId, recordTypeId: a.recordTypeId, layoutId: a.layoutId })) };
}
