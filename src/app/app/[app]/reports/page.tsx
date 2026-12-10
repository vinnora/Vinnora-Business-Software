import Link from 'next/link';
import { Suspense } from 'react';
import { BarChart3, Download, FileSpreadsheet, Lock, Plus, Search, Users } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';
import { requireUser } from '@/lib/auth/current';
import { objectInApp } from '@/lib/app-scope';
import { objectAccess } from '@/lib/data/access';
import { dateFromToday, formatDateTimeIN } from '@/lib/india';
import { getApp, listObjects } from '@/lib/metadata/queries';
import { listReportsForUser } from '@/lib/reports/engine';

export default function ReportsPage(props: PageProps<'/app/[app]/reports'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Reports {...props} />
    </Suspense>
  );
}

const FORMAT_LABEL: Record<string, string> = { tabular: 'List', summary: 'Summary', matrix: 'Matrix' };

function Visibility({ ownerId }: { ownerId: string | null }) {
  return ownerId ? (
    <span className="inline-flex items-center gap-1 text-xs text-muted" title="Only you can see this">
      <Lock className="h-3 w-3" /> Private
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs text-muted" title="Everyone can see this">
      <Users className="h-3 w-3" /> Shared
    </span>
  );
}

async function Reports({ params, searchParams }: PageProps<'/app/[app]/reports'>) {
  const { app } = await params;
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q.trim() : '';
  const cu = await requireUser();
  const base = `/app/${app}`;

  // Reports on the objects this app shows (see app-scope).
  const appRow = await getApp(cu.org.id, app);
  const objs = (await listObjects(cu.org.id)).filter((o) => objectAccess(cu, o.apiName).read && (!appRow || objectInApp(appRow, o)));
  const byId = new Map(objs.map((o) => [o.id, o]));
  const match = (s: string | null | undefined) => !q || (s || '').toLowerCase().includes(q.toLowerCase());
  const allReports = await listReportsForUser(cu);
  const reports = allReports.filter((r) => byId.has(r.objectId) && (match(r.name) || match(r.description) || match(byId.get(r.objectId)!.pluralLabel)));

  const groups = new Map<string, typeof reports>();
  for (const r of reports) groups.set(r.objectId, [...(groups.get(r.objectId) || []), r]);
  const groupList = [...groups].sort((a, b) => byId.get(a[0])!.pluralLabel.localeCompare(byId.get(b[0])!.pluralLabel));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-el text-white">
          <BarChart3 className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-xl font-semibold">Reports</h1>
          <p className="text-sm text-muted">Summaries, pivots and charts of your records.</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <form method="get" className="relative" role="search">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input name="q" defaultValue={q} placeholder="Search…" className="field-input w-52 pl-9" type="search" aria-label="Search reports" />
          </form>
          <Link href={`${base}/reports/new`} className="btn-primary">
            <Plus className="h-4 w-4" /> New Report
          </Link>
        </div>
      </div>

      {objectAccess(cu, 'Invoice').read && (
        <form method="get" action="/api/exports/sales-register" className="card flex flex-wrap items-center gap-3 p-4">
          <FileSpreadsheet className="h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Monthly Sales Register</p>
            <p className="text-xs text-muted">For Tally or your CA: date, party, GSTIN, invoice no., taxable value, CGST, SGST, IGST and total for every invoice in the month.</p>
          </div>
          <input type="month" name="month" required defaultValue={dateFromToday(cu.org.timezone, 0).slice(0, 7)} className="field-input !w-auto" aria-label="Month" />
          <button name="format" value="xlsx" className="btn-primary !py-1.5">
            <Download className="h-4 w-4" /> Excel
          </button>
          <button name="format" value="csv" className="btn-secondary !py-1.5">
            CSV
          </button>
        </form>
      )}

      {groupList.length === 0 ? (
          <div className="card p-10 text-center">
            <BarChart3 className="mx-auto h-10 w-10 text-el" />
            <p className="mt-3 font-medium">{q ? `No reports match “${q}”.` : 'No reports yet'}</p>
            {!q && <p className="mt-1 text-sm text-muted">Group records, total amounts and chart them, for example open enquiries by stage or sales by month.</p>}
            {!q && (
              <Link href={`${base}/reports/new`} className="btn-primary mt-4">
                <Plus className="h-4 w-4" /> Create your first report
              </Link>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {groupList.map(([objectId, list]) => {
              const o = byId.get(objectId)!;
              return (
                <section key={objectId} className="card">
                  <h2 className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-sm font-semibold">
                    <ObjectIcon name={o.icon} className="h-4 w-4 text-el" />
                    {o.pluralLabel}
                  </h2>
                  <ul className="divide-y divide-line">
                    {list.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                        <Link href={`${base}/reports/${r.id}`} className="font-medium text-el hover:underline">
                          {r.name}
                        </Link>
                        <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">{FORMAT_LABEL[r.format] || r.format}</span>
                        <Visibility ownerId={r.ownerId} />
                        {r.description && <span className="min-w-0 truncate text-xs text-muted">{r.description}</span>}
                        <span className="ml-auto whitespace-nowrap text-xs text-muted">Updated {formatDateTimeIN(r.updatedAt)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
    </div>
  );
}
