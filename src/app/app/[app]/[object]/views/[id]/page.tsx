import { and, eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ListViewEditor } from '@/components/records/list-view-editor';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { columnFields } from '@/lib/data/layout-view';
import { getDb } from '@/lib/db';
import { listViews } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';

export default function ListViewPage(props: PageProps<'/app/[app]/[object]/views/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Editor {...props} />
    </Suspense>
  );
}

async function Editor({ params, searchParams }: PageProps<'/app/[app]/[object]/views/[id]'>) {
  const { app, object, id } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  if (!obj || !objectAccess(cu, obj.apiName).read) notFound();
  const db = await getDb();
  const isNew = id === 'new';
  // "Clone" starts a new view from an existing one.
  const sourceId = isNew ? (typeof sp.from === 'string' ? sp.from : null) : id;
  const [src] = sourceId && /^[0-9a-f-]{36}$/i.test(sourceId) ? await db.select().from(listViews).where(and(eq(listViews.id, sourceId), eq(listViews.objectId, obj.id))).limit(1) : [];
  if (!isNew && !src) notFound();
  const canShare = hasSystemPermission(cu, 'customizeApplication');
  if (!isNew && src && (src.ownerId ? src.ownerId !== cu.user.id : !canShare)) {
    return <p className="card p-8 text-center text-muted">Only the owner (or an administrator, for shared views) can edit this list view.</p>;
  }
  const fields = columnFields(
    cu,
    obj,
    obj.fields.map((f) => f.apiName),
  ).map((f) => ({ apiName: f.apiName, label: f.label, type: f.type, values: f.settings.values?.map((v) => v.value) }));
  const listHref = `/app/${app}/${obj.apiName}`;
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-xl font-semibold">{isNew ? `New ${obj.label} List View` : `Edit List View: ${src!.name}`}</h1>
      <ListViewEditor
        objectApi={obj.apiName}
        listHref={listHref}
        id={isNew ? null : src!.id}
        canShare={canShare}
        fields={fields}
        initial={{
          name: isNew ? (src ? `${src.name} (copy)` : '') : src!.name,
          scope: src?.scope === 'mine' ? 'mine' : 'all',
          columns: src?.columns?.length ? src.columns : ['name', 'ownerId', 'updatedAt'],
          filters: src?.filters || [],
          sortField: src?.sortField || undefined,
          sortDir: (src?.sortDir as 'asc' | 'desc') || 'desc',
          shared: isNew ? false : !src!.ownerId,
        }}
      />
    </div>
  );
}
