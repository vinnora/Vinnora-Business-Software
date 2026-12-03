/** Data the field editor needs. Server-only. */
import type { CurrentUser } from '@/lib/auth/current';
import type { ChildObject, FieldEditorProps, FieldLite } from '@/components/setup/field-editor';
import { describeObject, type ObjectDef } from '@/lib/metadata/describe';
import { listObjects } from '@/lib/metadata/queries';

const lite = (o: ObjectDef): FieldLite[] => o.fields.map((f) => ({ apiName: f.apiName, label: f.label, type: f.type, settings: f.settings }));

export async function fieldEditorData(cu: NonNullable<CurrentUser>, obj: ObjectDef): Promise<Omit<FieldEditorProps, 'initial'>> {
  const all = await listObjects(cu.org.id);
  const children: ChildObject[] = [];
  for (const o of all) {
    const d = await describeObject(cu.org.id, o.apiName);
    if (!d) continue;
    const rels = d.fields.filter((f) => f.type === 'masterdetail' && f.settings.referenceTo === obj.apiName);
    if (rels.length) children.push({ apiName: d.apiName, label: d.label, relationships: rels.map((r) => ({ apiName: r.apiName, label: r.label })), fields: lite(d) });
  }
  return {
    objectApi: obj.apiName,
    objectLabel: obj.label,
    objects: all.map((o) => ({ apiName: o.apiName, label: o.label })),
    fields: lite(obj),
    children,
  };
}
