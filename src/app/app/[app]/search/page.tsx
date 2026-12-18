import { subscribedApps } from '@/lib/pricing';
import Link from 'next/link';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Search } from 'lucide-react';
import { and, desc, eq, ilike, inArray } from 'drizzle-orm';
import { ObjectIcon } from '@/components/icons';
import { requireUser } from '@/lib/auth/current';
import { objectInApp } from '@/lib/app-scope';
import { objectAccess, shareLevel } from '@/lib/data/access';
import { getDb } from '@/lib/db';
import { records } from '@/lib/db/schema';
import { getApp, listObjects } from '@/lib/metadata/queries';

export const metadata: Metadata = { title: 'Search' };

export default function SearchPage(props: PageProps<'/app/[app]/search'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Results {...props} />
    </Suspense>
  );
}

async function Results({ params, searchParams }: PageProps<'/app/[app]/search'>) {
  const { app } = await params;
  const q = String((await searchParams).q || '').trim().slice(0, 100);
  const cu = await requireUser();
  // Only the objects this app shows (see app-scope).
  const appRow = await getApp(cu.org.id, app);
  const objs = (await listObjects(cu.org.id)).filter((o) => o.allowSearch && objectAccess(cu, o.apiName).read && (!appRow || objectInApp(appRow, o, subscribedApps(cu.org.subscription))));
  const byId = new Map(objs.map((o) => [o.id, o]));
  const db = await getDb();
  const rows =
    q && objs.length
      ? await db
          .select({ id: records.id, name: records.name, objectId: records.objectId, ownerId: records.ownerId })
          .from(records)
          .where(and(eq(records.orgId, cu.org.id), eq(records.isDeleted, false), inArray(records.objectId, [...byId.keys()]), ilike(records.name, `%${q}%`)))
          .orderBy(desc(records.updatedAt))
          .limit(100)
      : [];
  // Respect private sharing.
  const visible = rows.filter((r) => {
    const o = byId.get(r.objectId)!;
    return objectAccess(cu, o.apiName).viewAll || shareLevel(cu, o, r) !== 'none';
  });
  const groups = new Map<string, typeof visible>();
  for (const r of visible) groups.set(r.objectId, [...(groups.get(r.objectId) || []), r]);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-xl font-semibold">{q ? <>Results for “{q}”</> : 'Search'}</h1>
      {/* Its own search box, so the page works on phones where the header has none. */}
      <form method="get" action={`/app/${app}/search`} role="search" className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <input name="q" type="search" defaultValue={q} aria-label="Search all records" placeholder="Search customers, deals, tickets…" className="field-input w-full pl-9" autoFocus={!q} />
      </form>
      {!q && <p className="text-muted">Type a name and press Enter to search across this app.</p>}
      {q && visible.length === 0 && <p className="card p-8 text-center text-muted">No records match “{q}”.</p>}
      {[...groups].map(([objectId, list]) => {
        const o = byId.get(objectId)!;
        return (
          <section key={objectId} className="card">
            <h2 className="flex items-center gap-2 border-b border-line px-5 py-2.5 text-sm font-semibold">
              <ObjectIcon name={o.icon} className="h-4 w-4 text-el" />
              {o.pluralLabel} <span className="font-normal text-muted">({list.length})</span>
            </h2>
            <ul className="divide-y divide-line">
              {list.map((r) => (
                <li key={r.id} className="px-5 py-2">
                  <Link href={`/app/${app}/${o.apiName}/${r.id}`} className="text-el hover:underline">
                    {r.name || '(no name)'}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
