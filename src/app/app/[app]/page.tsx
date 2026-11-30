import Link from 'next/link';
import { Suspense } from 'react';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { ElementIcon, ObjectIcon } from '@/components/icons';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { getDb } from '@/lib/db';
import { records } from '@/lib/db/schema';
import { elementOf } from '@/lib/elements';
import { formatDateTimeIN } from '@/lib/india';
import { getApp, listObjects } from '@/lib/metadata/queries';

export default function AppHome(props: PageProps<'/app/[app]'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Home {...props} />
    </Suspense>
  );
}

async function Home({ params }: PageProps<'/app/[app]'>) {
  const { app: appName } = await params;
  const cu = await requireUser();
  const app = await getApp(cu.org.id, appName);
  if (!app) return null;
  const theme = elementOf(app.element);
  const objs = (await listObjects(cu.org.id)).filter((o) => app.navItems.includes(o.apiName) && objectAccess(cu, o.apiName).read);
  const order = new Map(app.navItems.map((k, i) => [k, i]));
  objs.sort((a, b) => (order.get(a.apiName) ?? 0) - (order.get(b.apiName) ?? 0));
  const ids = objs.map((o) => o.id);
  const byId = new Map(objs.map((o) => [o.id, o]));

  const db = await getDb();
  // Private objects only count / show the user's own records here (unless they can view all).
  const visible = objs.filter((o) => o.defaultSharing !== 'private' || objectAccess(cu, o.apiName).viewAll).map((o) => o.id);
  const own = ids.filter((i) => !visible.includes(i));
  const scope = and(
    eq(records.orgId, cu.org.id),
    eq(records.isDeleted, false),
    sql`(${visible.length ? inArray(records.objectId, visible) : sql`false`} or (${own.length ? inArray(records.objectId, own) : sql`false`} and ${records.ownerId} = ${cu.user.id}))`,
  );
  const [counts, recent] = ids.length
    ? await Promise.all([
        db.select({ objectId: records.objectId, n: sql<number>`count(*)::int` }).from(records).where(scope).groupBy(records.objectId),
        db.select({ id: records.id, name: records.name, objectId: records.objectId, updatedAt: records.updatedAt }).from(records).where(scope).orderBy(desc(records.updatedAt)).limit(8),
      ])
    : [[], []];
  const countOf = new Map(counts.map((c) => [c.objectId, Number(c.n)]));

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl p-6 text-white" style={{ background: theme.gradient }}>
        <ElementIcon element={app.element} className="absolute -right-6 -top-6 h-40 w-40 opacity-15" />
        <p className="text-xs uppercase tracking-[0.25em] text-white/70">
          {theme.name} · {theme.meaning}
        </p>
        <h1 className="mt-1 text-2xl font-semibold">{app.label}</h1>
        <p className="mt-1 max-w-2xl text-white/80">{theme.tagline}</p>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-muted">At a glance</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {objs.map((o) => (
            <Link key={o.id} href={`/app/${app.apiName}/${o.apiName}`} className="card group p-4 transition hover:shadow-md">
              <div className="flex items-center gap-2 text-sm text-muted">
                <ObjectIcon name={o.icon} className="h-4 w-4 text-el" />
                {o.pluralLabel}
              </div>
              <div className="mt-2 text-2xl font-semibold tabular-nums">{(countOf.get(o.id) ?? 0).toLocaleString('en-IN')}</div>
            </Link>
          ))}
        </div>
      </section>

      <section className="card">
        <h2 className="border-b border-line px-5 py-3 text-sm font-semibold">Recently updated</h2>
        {recent.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted">Nothing here yet. Open a tab above and create your first record.</p>
        ) : (
          <ul className="divide-y divide-line">
            {recent.map((r) => {
              const o = byId.get(r.objectId)!;
              return (
                <li key={r.id} className="flex items-center gap-3 px-5 py-2.5">
                  <ObjectIcon name={o.icon} className="h-4 w-4 text-el" />
                  <Link href={`/app/${app.apiName}/${o.apiName}/${r.id}`} className="min-w-0 truncate font-medium text-el hover:underline">
                    {r.name || '(no name)'}
                  </Link>
                  <span className="text-xs text-muted">{o.label}</span>
                  <span className="ml-auto whitespace-nowrap text-xs text-muted">{formatDateTimeIN(r.updatedAt)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
