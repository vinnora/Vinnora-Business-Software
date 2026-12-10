import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';
import { ReportBuilder } from '@/components/reports/report-builder';
import { requireUser } from '@/lib/auth/current';
import { objectInApp } from '@/lib/app-scope';
import { objectAccess } from '@/lib/data/access';
import { describeObject } from '@/lib/metadata/describe';
import { getApp, listObjects } from '@/lib/metadata/queries';
import { canManageShared, reportFields } from '@/lib/reports/engine';

export default function NewReportPage(props: PageProps<'/app/[app]/reports/new'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <NewReport {...props} />
    </Suspense>
  );
}

async function NewReport({ params, searchParams }: PageProps<'/app/[app]/reports/new'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  const appHref = `/app/${app}`;
  const objectApi = typeof sp.object === 'string' ? sp.object : '';

  if (!objectApi) {
    const appRow = await getApp(cu.org.id, app);
    const objs = (await listObjects(cu.org.id)).filter((o) => o.allowReports && objectAccess(cu, o.apiName).read && (!appRow || objectInApp(appRow, o)));
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Link href={`${appHref}/reports`} className="inline-flex items-center gap-1 text-sm text-el hover:underline">
          <ChevronLeft className="h-4 w-4" /> Reports
        </Link>
        <div>
          <h1 className="text-xl font-semibold">New Report</h1>
          <p className="text-sm text-muted">What should the report be about?</p>
        </div>
        {objs.length === 0 ? (
          <p className="card p-8 text-center text-sm text-muted">There are no objects you can report on.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {objs.map((o) => (
              <Link key={o.id} href={`${appHref}/reports/new?object=${o.apiName}`} className="card flex items-center gap-3 p-4 transition hover:border-[var(--el-primary)] hover:bg-el-tint">
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-el text-white">
                  <ObjectIcon name={o.icon} className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block font-medium">{o.pluralLabel}</span>
                  {o.description && <span className="block truncate text-xs text-muted">{o.description}</span>}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }

  const obj = await describeObject(cu.org.id, objectApi);
  if (!obj || !obj.allowReports || !objectAccess(cu, obj.apiName).read) notFound();
  const fields = reportFields(cu, obj);
  const pickType = (t: string) => fields.find((f) => f.type === t && f.apiName !== 'name')?.apiName;
  const columns = ['name', pickType('picklist'), pickType('currency'), pickType('date'), 'ownerId'].filter((c): c is string => Boolean(c && fields.some((f) => f.apiName === c)));

  return (
    <div className="space-y-4">
      <Link href={`${appHref}/reports/new`} className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> Choose another object
      </Link>
      <h1 className="text-xl font-semibold">New {obj.label} Report</h1>
      <ReportBuilder
        appHref={appHref}
        objectApi={obj.apiName}
        objectLabel={obj.pluralLabel}
        id={null}
        fields={fields}
        canShare={canManageShared(cu)}
        canEdit
        initial={{
          name: '',
          description: '',
          shared: false,
          format: 'tabular',
          scope: 'all',
          filters: [],
          columns,
          groupRows: [],
          groupColumns: [],
          aggregates: [{ op: 'count' }],
          sortField: null,
          sortDir: 'desc',
          chart: { type: 'none' },
        }}
      />
    </div>
  );
}
