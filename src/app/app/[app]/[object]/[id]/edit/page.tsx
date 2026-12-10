import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ObjectIcon } from '@/components/icons';
import { RecordForm } from '@/components/records/record-form';
import { requireUser } from '@/lib/auth/current';
import { fallbackLayout, formSections } from '@/lib/data/layout-view';
import { getRecord, RecordError } from '@/lib/data/records';
import { describeObject, getRecordTypes, objectLayout } from '@/lib/metadata/describe';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/app/[app]/[object]/[id]/edit'>) => objectTitle(params, (o) => `Edit ${o.label}`);

export default function EditRecordPage(props: PageProps<'/app/[app]/[object]/[id]/edit'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <EditRecord {...props} />
    </Suspense>
  );
}

async function EditRecord({ params }: PageProps<'/app/[app]/[object]/[id]/edit'>) {
  const { app, object, id } = await params;
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  let found;
  try {
    found = await getRecord(cu, obj.apiName, id);
  } catch (e) {
    if (e instanceof RecordError) notFound();
    throw e;
  }
  const { record, row } = found;
  if (!record.access.edit) return <p className="card p-8 text-center text-muted">You can&apos;t edit this {obj.label.toLowerCase()}.</p>;
  const layout = (await objectLayout(cu.org.id, obj.id)) || fallbackLayout(obj);

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-el text-white">
          <ObjectIcon name={obj.icon} className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-muted">Edit {obj.label}</p>
          <h1 className="truncate text-xl font-semibold">{String(record.values.name || '')}</h1>
        </div>
      </div>
      <RecordForm
        app={app}
        object={obj.apiName}
        objectLabel={obj.label}
        id={record.id}
        sections={formSections(cu, obj, layout, false, (await getRecordTypes(cu.org.id, obj.id)).find((r) => r.id === row.recordTypeId)?.picklistValues)}
        values={record.values}
        refNames={record.refNames}
        cancelHref={`/app/${app}/${obj.apiName}/${record.id}`}
      />
    </div>
  );
}
