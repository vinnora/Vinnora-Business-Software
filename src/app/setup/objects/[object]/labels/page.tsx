import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { FieldLabelsForm } from '@/components/setup/field-labels-form';
import { requireSetupAccess } from '@/lib/auth/current';
import { fallbackLayout } from '@/lib/data/layout-view';
import { describeObject, objectLayout } from '@/lib/metadata/describe';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/labels'>) => objectTitle(params, (o) => `Field Labels · ${o.label}`, 'Field Labels');

export default function LabelsPage(props: PageProps<'/setup/objects/[object]/labels'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Labels {...props} />
    </Suspense>
  );
}

/** A user control: the names and help text of the object's fields. Fields on the page come first. */
async function Labels({ params }: PageProps<'/setup/objects/[object]/labels'>) {
  const { object } = await params;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const layout = (await objectLayout(cu.org.id, obj.id)) || fallbackLayout(obj);
  const placed = new Set(layout.sections.flatMap((s) => s.fields.flat()));
  // Built-in system fields (Created By, Last Modified…) keep their names.
  const rows = obj.fields
    .filter((f) => f.id)
    .map((f) => ({ apiName: f.apiName, label: f.label, helpText: f.helpText ?? '', placed: placed.has(f.apiName) }))
    .sort((a, b) => Number(b.placed) - Number(a.placed));
  return <FieldLabelsForm objectApi={obj.apiName} rows={rows} />;
}
