import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { FieldEditor } from '@/components/setup/field-editor';
import { requireSetupAccess } from '@/lib/auth/current';
import { describeObject } from '@/lib/metadata/describe';
import { fieldEditorData } from '@/lib/setup/editor-data';

export default function NewFieldPage(props: PageProps<'/setup/objects/[object]/fields/new'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <NewField {...props} />
    </Suspense>
  );
}

async function NewField({ params }: PageProps<'/setup/objects/[object]/fields/new'>) {
  const { object } = await params;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  return <FieldEditor {...await fieldEditorData(cu, obj)} />;
}
