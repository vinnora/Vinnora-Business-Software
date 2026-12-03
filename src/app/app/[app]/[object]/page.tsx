import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ArrowDown, ArrowUp, Plus, Search } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';
import { FieldValue } from '@/components/records/field-value';
import { ViewPicker } from '@/components/records/view-picker';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { columnFields, displayField } from '@/lib/data/layout-view';
import { listRecords } from '@/lib/data/records';
import { describeObject, getListViews } from '@/lib/metadata/describe';

export default function ObjectListPage(props: PageProps<'/app/[app]/[object]'>) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <ListView {...props} />
    </Suspense>
  );
}

function ListSkeleton() {
  return <div className="card h-96 animate-pulse" />;
}

async function ListView({ params, searchParams }: PageProps<'/app/[app]/[object]'>) {
  const { app, object } = await params;
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : undefined);

  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const access = objectAccess(cu, obj.apiName);
  if (!access.read) {
    return <p className="card p-8 text-center text-muted">You don&apos;t have access to {obj.pluralLabel}.</p>;
  }

  const views = await getListViews(cu.org.id, obj.id, cu.user.id);
  const view = views.find((v) => v.id === one('view')) || views[0];
  const sortField = one('sort') || view?.sortField || 'updatedAt';
  const sortDir = (one('dir') as 'asc' | 'desc') || (view?.sortDir as 'asc' | 'desc') || 'desc';
  const page = Math.max(1, Number(one('page')) || 1);
  const q = one('q') || '';

  const result = await listRecords(cu, obj.apiName, {
    scope: (view?.scope as 'all' | 'mine' | 'recent') || 'all',
    filters: view?.filters || [],
    search: q,
    sortField,
    sortDir,
    page,
    pageSize: 25,
    parentField: one('pf'),
    parentId: one('pid'),
  });
  const cols = columnFields(cu, obj, view?.columns?.length ? view.columns : ['name', 'ownerId', 'updatedAt']);
  const base = `/app/${app}/${obj.apiName}`;
  const qs = (patch: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const merged = { view: view?.id, q: q || undefined, pf: one('pf'), pid: one('pid'), sort: one('sort'), dir: one('dir'), page: page > 1 ? String(page) : undefined, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v !== undefined && v !== '') p.set(k, String(v));
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-el text-white">
          <ObjectIcon name={obj.icon} className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-muted">{obj.pluralLabel}</p>
          <ViewPicker views={views.map((v) => ({ id: v.id, name: v.name }))} current={view?.id} baseHref={base} />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <form method="get" action={base} className="relative" role="search">
            {view && <input type="hidden" name="view" value={view.id} />}
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input name="q" defaultValue={q} placeholder={`Search ${obj.pluralLabel.toLowerCase()}…`} className="field-input w-56 pl-9" type="search" />
          </form>
          <Link href={`${base}/views/new?from=${view?.id ?? ''}`} className="btn-secondary" title="Create a list view starting from this one">
            New View
          </Link>
          {view && (view.ownerId === cu.user.id || (!view.ownerId && hasSystemPermission(cu, 'customizeApplication'))) && (
            <Link href={`${base}/views/${view.id}`} className="btn-secondary">
              Edit View
            </Link>
          )}
          {access.create && (
            <Link href={`${base}/new`} className="btn-primary">
              <Plus className="h-4 w-4" /> New
            </Link>
          )}
        </div>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50/80 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              {cols.map((c) => {
                const sortable = !['formula', 'rollup', 'multipicklist', 'encrypted', 'geolocation'].includes(c.type);
                const active = sortField === c.apiName;
                return (
                  <th key={c.apiName} scope="col" className="whitespace-nowrap px-4 py-2.5 font-semibold">
                    {sortable ? (
                      <Link href={qs({ sort: c.apiName, dir: active && sortDir === 'asc' ? 'desc' : 'asc', page: undefined })} className="inline-flex items-center gap-1 hover:text-ink">
                        {c.label}
                        {active && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                      </Link>
                    ) : (
                      c.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {result.records.length === 0 && (
              <tr>
                <td colSpan={cols.length} className="px-4 py-14 text-center text-muted">
                  {q ? `No ${obj.pluralLabel.toLowerCase()} match “${q}”.` : `No ${obj.pluralLabel.toLowerCase()} yet.`}
                  {access.create && !q && (
                    <>
                      {' '}
                      <Link href={`${base}/new`} className="font-medium text-el hover:underline">
                        Create the first one
                      </Link>
                    </>
                  )}
                </td>
              </tr>
            )}
            {result.records.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0 hover:bg-el-tint/40">
                {cols.map((c) => (
                  <td key={c.apiName} className="max-w-xs truncate px-4 py-2.5">
                    {c.apiName === 'name' ? (
                      <Link href={`${base}/${r.id}`} className="font-medium text-el hover:underline">
                        {String(r.values.name || '(no name)')}
                      </Link>
                    ) : (
                      <FieldValue field={displayField(c)} value={r.values[c.apiName]} refName={r.refNames[c.apiName]} appHref={`/app/${app}`} />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-sm text-muted">
        <span>
          {result.total.toLocaleString('en-IN')} {result.total === 1 ? obj.label.toLowerCase() : obj.pluralLabel.toLowerCase()}
        </span>
        {pages > 1 && (
          <div className="flex items-center gap-2">
            {page > 1 && (
              <Link href={qs({ page: page - 1 })} className="btn-secondary">
                Previous
              </Link>
            )}
            <span>
              Page {page} of {pages}
            </span>
            {page < pages && (
              <Link href={qs({ page: page + 1 })} className="btn-secondary">
                Next
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
