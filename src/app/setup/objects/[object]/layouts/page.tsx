import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { and, desc, eq } from 'drizzle-orm';
import { LayoutPanelTop, Plus } from 'lucide-react';
import { requireSetupAccess } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { pageLayouts, recordTypes, records } from '@/lib/db/schema';
import { widgetsOf, WIDGET_INFO } from '@/lib/layout-widgets';
import { describeObject } from '@/lib/metadata/describe';
import { currentSetupApp } from '@/lib/setup/current-app';
import { recordApp } from '@/lib/templates/page-data';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/layouts'>) => objectTitle(params, (o) => `Page Layouts · ${o.label}`, 'Page Layouts');

export default function LayoutsPage(props: PageProps<'/setup/objects/[object]/layouts'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Layouts {...props} />
    </Suspense>
  );
}

/**
 * Page settings: the object's page layouts, what each shows, and the way to edit them. Layouts are
 * edited in place on a record page (Edit page), so the change is seen exactly as users will see it.
 */
async function Layouts({ params }: PageProps<'/setup/objects/[object]/layouts'>) {
  const { object } = await params;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const db = await getDb();
  const [layouts, rts, [latest]] = await Promise.all([
    db.select().from(pageLayouts).where(eq(pageLayouts.objectId, obj.id)),
    db.select().from(recordTypes).where(eq(recordTypes.objectId, obj.id)),
    db
      .select({ id: records.id })
      .from(records)
      .where(and(eq(records.objectId, obj.id), eq(records.isDeleted, false)))
      .orderBy(desc(records.updatedAt))
      .limit(1),
  ]);
  const app = await recordApp(cu, obj, (await currentSetupApp(cu))?.apiName ?? null);
  const editHref = app && latest ? `/app/${app}/${obj.apiName}/${latest.id}?edit=layout` : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Page layouts</h2>
          <p className="max-w-2xl text-sm text-muted">
            Which fields, sections, related lists and widgets a {obj.label.toLowerCase()} page shows. You edit the page itself: open a {obj.label.toLowerCase()} and choose <b>Edit page</b> to add or remove fields and widgets.
          </p>
        </div>
        {editHref ? (
          <Link href={editHref} className="btn-primary">
            <LayoutPanelTop className="h-4 w-4" /> Edit the page layout
          </Link>
        ) : (
          app && (
            <Link href={`/app/${app}/${obj.apiName}/new`} className="btn-secondary">
              <Plus className="h-4 w-4" /> Create a {obj.label.toLowerCase()} first
            </Link>
          )
        )}
      </div>

      <ul className="grid gap-4 md:grid-cols-2">
        {layouts.map((l) => {
          const fieldCount = l.layout.sections.reduce((n, s) => n + s.fields.flat().length, 0);
          const widgets = widgetsOf(l.layout, obj.apiName);
          return (
            <li key={l.id} className="card p-4 text-sm">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{l.name}</span>
                {l.isDefault && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">Default</span>}
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-gray-50 p-2">
                  <dt className="text-xs text-muted">Sections</dt>
                  <dd className="font-semibold">{l.layout.sections.length}</dd>
                </div>
                <div className="rounded-lg bg-gray-50 p-2">
                  <dt className="text-xs text-muted">Fields</dt>
                  <dd className="font-semibold">{fieldCount}</dd>
                </div>
                <div className="rounded-lg bg-gray-50 p-2">
                  <dt className="text-xs text-muted">Related lists</dt>
                  <dd className="font-semibold">{l.layout.relatedLists?.length ?? 0}</dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-muted">Widgets: {widgets.map((w) => (w.type === 'relatedRecord' || w.type === 'text' ? w.title || WIDGET_INFO[w.type].label : WIDGET_INFO[w.type].label)).join(', ') || 'none'}</p>
            </li>
          );
        })}
      </ul>

      <section className="card p-4 text-sm">
        <h3 className="font-semibold">Record types</h3>
        {rts.length === 0 ? (
          <p className="mt-1 text-muted">None. Every {obj.label.toLowerCase()} uses the same picklist values and layout.</p>
        ) : (
          <ul className="mt-2 space-y-1">
            {rts.map((r) => (
              <li key={r.id}>
                <span className="font-medium">{r.label}</span> {r.isDefault && <span className="text-xs text-muted">(default)</span>} {!r.isActive && <span className="text-xs text-muted">(inactive)</span>}
                {r.description && <span className="text-muted"> · {r.description}</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">A record type picks which picklist values and page layout a {obj.label.toLowerCase()} gets.</p>
      </section>
    </div>
  );
}
