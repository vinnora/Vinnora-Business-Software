import Link from 'next/link';
import { Suspense } from 'react';
import { LayoutPanelTop, Plus, Type } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';
import { ObjectFilter } from '@/components/setup/object-filter';
import { canOpenApp, isDeveloper, requireSetupAccess } from '@/lib/auth/current';
import { currentSetupApp } from '@/lib/setup/current-app';
import { getDb } from '@/lib/db';
import { fields } from '@/lib/db/schema';
import { elementOf } from '@/lib/elements';
import { isStdApp, objectSettingsInApp } from '@/lib/app-scope';
import { listApps, listObjects } from '@/lib/metadata/queries';
import { eq, sql } from 'drizzle-orm';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Objects' };

export default function ObjectManagerPage(props: PageProps<'/setup/objects'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <ObjectManager {...props} />
    </Suspense>
  );
}

async function ObjectManager({ searchParams }: PageProps<'/setup/objects'>) {
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q.trim().toLowerCase() : '';
  const cu = await requireSetupAccess();
  const [objs, appRows] = await Promise.all([listObjects(cu.org.id), listApps(cu.org.id)]);
  // Apps the user may open (for the Apps column), and the one they are working in: Object Manager
  // lists only that app's objects (its own, the common ones and those its records connect to).
  const stdApps = appRows.filter((a) => isStdApp(a.apiName) && canOpenApp(cu, a.apiName));
  const current = await currentSetupApp(cu);
  const app = appRows.find((a) => a.apiName === current?.apiName);
  const appsOf = (o: (typeof objs)[number]) => stdApps.filter((a) => objectSettingsInApp(a, o));
  const db = await getDb();
  const counts = await db
    .select({ objectId: fields.objectId, custom: sql<number>`count(*) filter (where ${fields.isCustom})::int`, total: sql<number>`count(*)::int` })
    .from(fields)
    .where(eq(fields.orgId, cu.org.id))
    .groupBy(fields.objectId);
  const byObj = new Map(counts.map((c) => [c.objectId, c]));
  const rows = objs.filter((o) => (!app || objectSettingsInApp(app, o)) && (!q || `${o.label} ${o.pluralLabel} ${o.apiName} ${appsOf(o).map((a) => a.label).join(' ')}`.toLowerCase().includes(q)));

  // Subscribers: the user controls of each object (page layout and field labels), not the object itself.
  if (!isDeveloper(cu))
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Page Layouts &amp; Labels</h1>
            <p className="text-sm text-muted">Arrange where fields sit on each page, rename section headings and fields, and choose related lists{app ? ` in ${app.label}` : ''}.</p>
          </div>
          <div className="ml-auto">
            <ObjectFilter defaultValue={q} />
          </div>
        </div>
        <div className="card divide-y divide-line">
          {rows.map((o) => {
            const el = elementOf(o.element);
            return (
              <div key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <span className="grid h-7 w-7 place-items-center rounded text-white" style={{ background: el.primary }}>
                  <ObjectIcon name={o.icon} className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1 font-medium">{o.pluralLabel}</span>
                <Link href={`/setup/objects/${o.apiName}/layouts`} className="btn-secondary !py-1 text-sm">
                  <LayoutPanelTop className="h-4 w-4" /> Page layout
                </Link>
                <Link href={`/setup/objects/${o.apiName}/labels`} className="btn-secondary !py-1 text-sm">
                  <Type className="h-4 w-4" /> Field labels
                </Link>
              </div>
            );
          })}
          {rows.length === 0 && <p className="px-4 py-8 text-center text-sm text-muted">Nothing matches “{q}”.</p>}
        </div>
        <p className="text-xs text-muted">List columns are chosen on each list (Columns), and each app&apos;s Home dashboard from its Home page (Customise).</p>
      </div>
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Object Manager</h1>
          <p className="text-sm text-muted">{app ? `The objects of ${app.label}: its own, the ones every app shares and the ones its records connect to.` : 'Every object can be customised, including the standard ones.'}</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <ObjectFilter defaultValue={q} />
          <Link href="/setup/objects/new" className="btn-primary">
            <Plus className="h-4 w-4" /> New Custom Object
          </Link>
        </div>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5">Label</th>
              <th className="px-4 py-2.5">API Name</th>
              <th className="px-4 py-2.5">Apps</th>
              <th className="px-4 py-2.5">Type</th>
              <th className="px-4 py-2.5 text-right">Fields</th>
              <th className="px-4 py-2.5">Sharing</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => {
              const c = byObj.get(o.id);
              const el = elementOf(o.element);
              return (
                <tr key={o.id} className="border-b border-line last:border-0 hover:bg-gray-50">
                  <td className="px-4 py-2">
                    <Link href={`/setup/objects/${o.apiName}`} className="inline-flex items-center gap-2 font-medium text-el hover:underline">
                      <span className="grid h-6 w-6 place-items-center rounded text-white" style={{ background: el.primary }}>
                        <ObjectIcon name={o.icon} className="h-3.5 w-3.5" />
                      </span>
                      {o.label}
                    </Link>
                  </td>
                  <td className="px-4 py-2 font-mono text-xs text-gray-600">{o.apiName}</td>
                  <td className="px-4 py-2 text-gray-600">{(() => {
                    const in_ = appsOf(o);
                    return in_.length === stdApps.length ? 'All apps' : in_.map((a) => a.label).join(', ') || '—';
                  })()}</td>
                  <td className="px-4 py-2">
                    <span className={`rounded px-2 py-0.5 text-xs ${o.isCustom ? 'bg-violet-50 text-violet-700' : 'bg-gray-100 text-gray-700'}`}>{o.isCustom ? 'Custom' : 'Standard'}</span>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums text-gray-600">
                    {(c?.total ?? 0) + 6}
                    {c?.custom ? <span className="text-violet-700"> ({c.custom} custom)</span> : null}
                  </td>
                  <td className="px-4 py-2 text-gray-600">{o.defaultSharing === 'private' ? 'Private' : o.defaultSharing === 'read' ? 'Public Read Only' : 'Public Read/Write'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
