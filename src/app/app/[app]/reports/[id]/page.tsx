import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft, Download, Lock, Pencil, Users } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';
import { ReportResultView } from '@/components/reports/report-result';
import { requireUser } from '@/lib/auth/current';
import { formatDateTimeIN } from '@/lib/india';
import { definitionOf, getReportForUser, ReportError, runReport } from '@/lib/reports/engine';

export default function ReportPage(props: PageProps<'/app/[app]/reports/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Report {...props} />
    </Suspense>
  );
}

async function Report({ params }: PageProps<'/app/[app]/reports/[id]'>) {
  const { app, id } = await params;
  const cu = await requireUser();
  const found = await getReportForUser(cu, id);
  if (!found) notFound();
  const { row, obj } = found;
  const appHref = `/app/${app}`;
  let result;
  let error: string | null = null;
  try {
    result = await runReport(cu, obj, definitionOf(row));
  } catch (e) {
    if (!(e instanceof ReportError)) throw e;
    error = e.message;
  }

  return (
    <div className="space-y-4">
      <Link href={`${appHref}/reports`} className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> Reports
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-el text-white">
          <ObjectIcon name={obj.icon} className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-muted">{obj.pluralLabel} report</p>
          <h1 className="truncate text-xl font-semibold">{row.name}</h1>
          {row.description && <p className="text-sm text-muted">{row.description}</p>}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs text-muted">
            {row.ownerId ? <Lock className="h-3 w-3" /> : <Users className="h-3 w-3" />}
            {row.ownerId ? 'Private' : 'Shared'} · updated {formatDateTimeIN(row.updatedAt)}
          </span>
          <a href={`/api/reports/${row.id}/csv`} className="btn-secondary" download>
            <Download className="h-4 w-4" /> Download CSV
          </a>
          <Link href={`${appHref}/reports/${row.id}/edit`} className="btn-primary">
            <Pencil className="h-4 w-4" /> Edit
          </Link>
        </div>
      </div>
      {result && (
        <p className="text-sm text-muted">
          {result.count.toLocaleString('en-IN')} {result.count === 1 ? 'record' : 'records'}
        </p>
      )}
      {error ? <p className="card p-8 text-center text-muted">{error}</p> : result && <ReportResultView result={result} appHref={appHref} />}
    </div>
  );
}
