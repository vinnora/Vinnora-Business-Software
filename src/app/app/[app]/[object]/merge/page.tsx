import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { MergeForm } from '@/components/records/merge-form';
import { requireUser } from '@/lib/auth/current';
import { displayField } from '@/lib/data/layout-view';
import { MAX_MERGE, mergeableFields } from '@/lib/data/merge';
import { getRecord, RecordError } from '@/lib/data/records';
import { describeObject } from '@/lib/metadata/describe';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/app/[app]/[object]/merge'>) => objectTitle(params, (o) => `Merge ${o.pluralLabel}`);

export default function MergePage(props: PageProps<'/app/[app]/[object]/merge'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Merge {...props} />
    </Suspense>
  );
}

async function Merge({ params, searchParams }: PageProps<'/app/[app]/[object]/merge'>) {
  const { app, object } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const base = `/app/${app}/${obj.apiName}`;
  const ids = [...new Set(String(typeof sp.ids === 'string' ? sp.ids : '').split(','))].filter((i) => /^[0-9a-f-]{36}$/i.test(i)).slice(0, MAX_MERGE);
  let found;
  try {
    found = await Promise.all(ids.map((id) => getRecord(cu, obj.apiName, id)));
  } catch (e) {
    if (e instanceof RecordError) notFound();
    throw e;
  }
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Link href={`${base}/duplicates`} className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> Duplicate {obj.pluralLabel.toLowerCase()}
      </Link>
      <h1 className="text-xl font-semibold">Merge {obj.pluralLabel.toLowerCase()}</h1>
      {found.length < 2 ? (
        <p className="card p-8 text-center text-sm text-muted">Choose two or three {obj.pluralLabel.toLowerCase()} to merge.</p>
      ) : (
        <MergeForm
          object={obj.apiName}
          objectLabel={obj.label}
          listHref={base}
          appHref={`/app/${app}`}
          records={found.map((f) => ({ id: f.record.id, values: f.record.values, refNames: f.record.refNames }))}
          fields={mergeableFields(cu, obj).map((f) => ({ ...displayField(f), label: f.label }))}
        />
      )}
    </div>
  );
}
