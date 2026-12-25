import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { FieldEditor } from '@/components/setup/field-editor';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { describeObject } from '@/lib/metadata/describe';
import { fieldEditorData } from '@/lib/setup/editor-data';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/fields/new'>) => objectTitle(params, (o) => `New Field · ${o.label}`, 'New Field');

export default function NewFieldPage(props: PageProps<'/setup/objects/[object]/fields/new'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <NewField {...props} />
    </Suspense>
  );
}

async function NewField({ params }: PageProps<'/setup/objects/[object]/fields/new'>) {
  const { object } = await params;
  const cu = await requireDeveloperSetup();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  return <FieldEditor {...await fieldEditorData(cu, obj)} />;
}
