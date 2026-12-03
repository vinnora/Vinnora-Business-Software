import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Plus } from 'lucide-react';
import { requireSetupAccess } from '@/lib/auth/current';
import { describeObject, getRecordTypes } from '@/lib/metadata/describe';

export default function RecordTypesPage(props: PageProps<'/setup/objects/[object]/record-types'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <RecordTypes {...props} />
    </Suspense>
  );
}

async function RecordTypes({ params }: PageProps<'/setup/objects/[object]/record-types'>) {
  const { object } = await params;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const rts = await getRecordTypes(cu.org.id, obj.id);
  const base = `/setup/objects/${obj.apiName}/record-types`;
  return (
    <div className="space-y-3">
      <div className="flex items-center">
        <div>
          <h2 className="text-lg font-semibold">Record Types</h2>
          <p className="text-sm text-muted">Different kinds of {obj.pluralLabel.toLowerCase()} with their own dropdown values and layouts (e.g. Domestic vs Export).</p>
        </div>
        <Link href={`${base}/new`} className="btn-primary ml-auto">
          <Plus className="h-4 w-4" /> New Record Type
        </Link>
      </div>
      {rts.length === 0 ? (
        <p className="card p-8 text-center text-sm text-muted">No record types. All {obj.pluralLabel.toLowerCase()} share one set of dropdown values and layouts.</p>
      ) : (
        <div className="card divide-y divide-line">
          {rts.map((r) => (
            <div key={r.id} className="flex items-center gap-3 px-4 py-2.5">
              <Link href={`${base}/${r.id}`} className="font-medium text-el hover:underline">
                {r.label}
              </Link>
              {r.isDefault && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs">Default</span>}
              {!r.isActive && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-700">Inactive</span>}
              <span className="ml-auto truncate text-sm text-muted">{r.description}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
