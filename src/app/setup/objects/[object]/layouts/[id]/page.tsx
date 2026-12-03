import { and, eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { LayoutEditor } from '@/components/setup/layout-editor';
import { requireSetupAccess } from '@/lib/auth/current';
import { fallbackLayout } from '@/lib/data/layout-view';
import { getDb } from '@/lib/db';
import { pageLayouts } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';
import { layoutFields, relatedOptions } from '@/lib/setup/layout-data';

export default function LayoutEditorPage(props: PageProps<'/setup/objects/[object]/layouts/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Editor {...props} />
    </Suspense>
  );
}

async function Editor({ params }: PageProps<'/setup/objects/[object]/layouts/[id]'>) {
  const { object, id } = await params;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const db = await getDb();
  const isNew = id === 'new';
  const [row] = isNew
    ? await db.select().from(pageLayouts).where(and(eq(pageLayouts.objectId, obj.id), eq(pageLayouts.isDefault, true))).limit(1)
    : /^[0-9a-f-]{36}$/i.test(id)
      ? await db.select().from(pageLayouts).where(and(eq(pageLayouts.id, id), eq(pageLayouts.objectId, obj.id))).limit(1)
      : [];
  if (!isNew && !row) notFound();
  return (
    <LayoutEditor
      key={id}
      objectApi={obj.apiName}
      layoutId={isNew ? null : row.id}
      initialName={isNew ? `${obj.label} Layout (copy)` : row.name}
      initial={row?.layout || fallbackLayout(obj)}
      fields={layoutFields(obj)}
      related={await relatedOptions(cu, obj)}
    />
  );
}
