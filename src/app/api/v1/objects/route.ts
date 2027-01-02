import { NextResponse } from 'next/server';
import { withApi } from '@/lib/crm/api';
import { fieldAccess, objectAccess } from '@/lib/data/access';
import { describeObject } from '@/lib/metadata/describe';
import { listObjects } from '@/lib/metadata/queries';

/** GET /api/v1/objects — the objects this key can read, with their fields. */
export async function GET(req: Request) {
  return withApi(req, async (cu) => {
    const objs = (await listObjects(cu.org.id)).filter((o) => objectAccess(cu, o.apiName).read);
    const out = [];
    for (const o of objs) {
      const d = await describeObject(cu.org.id, o.apiName);
      if (!d) continue;
      const a = objectAccess(cu, o.apiName);
      out.push({
        apiName: d.apiName,
        label: d.label,
        pluralLabel: d.pluralLabel,
        access: { read: a.read, create: a.create, edit: a.edit, delete: a.delete },
        fields: d.fields.filter((f) => f.isSystem || fieldAccess(cu, d.apiName, f.apiName).read).map((f) => ({ apiName: f.apiName, label: f.label, type: f.type, required: f.required, ...(f.settings.referenceTo ? { referenceTo: f.settings.referenceTo } : {}), ...(f.settings.values?.length ? { values: f.settings.values.filter((v) => v.isActive !== false).map((v) => v.value) } : {}) })),
      });
    }
    return NextResponse.json({ objects: out });
  });
}
