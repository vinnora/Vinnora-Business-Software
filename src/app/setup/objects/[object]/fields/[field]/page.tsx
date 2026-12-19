import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { FieldEditor } from '@/components/setup/field-editor';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { describeObject } from '@/lib/metadata/describe';
import type { FieldType } from '@/lib/metadata/field-types';
import { fieldEditorData } from '@/lib/setup/editor-data';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/fields/[field]'>) => objectTitle(params, (o) => `Field · ${o.label}`, 'Field');

export default function EditFieldPage(props: PageProps<'/setup/objects/[object]/fields/[field]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <EditField {...props} />
    </Suspense>
  );
}

async function EditField({ params }: PageProps<'/setup/objects/[object]/fields/[field]'>) {
  const { object, field } = await params;
  const cu = await requireDeveloperSetup();
  const obj = await describeObject(cu.org.id, object);
  const f = obj?.byApi[field];
  if (!obj || !f || f.isSystem) notFound();
  return (
    <FieldEditor
      {...await fieldEditorData(cu, obj)}
      initial={{
        apiName: f.apiName,
        label: f.label,
        type: f.type as FieldType,
        required: f.required,
        unique: f.unique,
        helpText: f.helpText || '',
        description: f.description || '',
        settings: f.settings,
        isCustom: f.isCustom,
        isLocked: f.isLocked,
      }}
    />
  );
}
