import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { ReportBuilder } from '@/components/reports/report-builder';
import { requireUser } from '@/lib/auth/current';
import { canEditItem, canManageShared, definitionOf, getReportForUser, reportFields } from '@/lib/reports/engine';

export default function EditReportPage(props: PageProps<'/app/[app]/reports/[id]/edit'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <EditReport {...props} />
    </Suspense>
  );
}

async function EditReport({ params }: PageProps<'/app/[app]/reports/[id]/edit'>) {
  const { app, id } = await params;
  const cu = await requireUser();
  const found = await getReportForUser(cu, id);
  if (!found) notFound();
  const { row, obj } = found;
  const appHref = `/app/${app}`;
  const canEdit = canEditItem(cu, row);
  return (
    <div className="space-y-4">
      <Link href={`${appHref}/reports/${row.id}`} className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> {row.name}
      </Link>
      <h1 className="text-xl font-semibold">Edit Report</h1>
      {!canEdit && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">This is a shared report. You can change it here and use Save As to keep your own copy.</p>}
      <ReportBuilder
        appHref={appHref}
        objectApi={obj.apiName}
        objectLabel={obj.pluralLabel}
        id={row.id}
        fields={reportFields(cu, obj)}
        canShare={canManageShared(cu)}
        canEdit={canEdit}
        initial={{ ...definitionOf(row), name: row.name, description: row.description || '', shared: !row.ownerId }}
      />
    </div>
  );
}
