import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { RecordTypeForm } from '@/components/setup/record-type-form';
import { requireSetupAccess } from '@/lib/auth/current';
import { describeObject, getRecordTypes } from '@/lib/metadata/describe';

export default function RecordTypePage(props: PageProps<'/setup/objects/[object]/record-types/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <RecordType {...props} />
    </Suspense>
  );
}

async function RecordType({ params }: PageProps<'/setup/objects/[object]/record-types/[id]'>) {
  const { object, id } = await params;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const rt = id === 'new' ? null : (await getRecordTypes(cu.org.id, obj.id)).find((r) => r.id === id);
  if (id !== 'new' && !rt) notFound();
  const picklists = obj.fields
    .filter((f) => (f.type === 'picklist' || f.type === 'multipicklist') && f.settings.values?.length)
    .map((f) => ({ apiName: f.apiName, label: f.label, values: (f.settings.values || []).filter((v) => v.isActive !== false).map((v) => v.value) }));
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">{rt ? `Edit ${rt.label}` : 'New Record Type'}</h2>
      <RecordTypeForm
        objectApi={obj.apiName}
        id={rt?.id ?? null}
        initial={{ label: rt?.label ?? '', description: rt?.description ?? '', isActive: rt?.isActive ?? true, isDefault: rt?.isDefault ?? false, picklistValues: rt?.picklistValues ?? {} }}
        picklists={picklists}
      />
    </div>
  );
}
