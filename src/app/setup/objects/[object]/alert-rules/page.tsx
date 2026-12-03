import { asc, eq } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Plus } from 'lucide-react';
import { requireSetupAccess } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { validationRules } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';

export default function AlertRulesPage(props: PageProps<'/setup/objects/[object]/alert-rules'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Rules {...props} />
    </Suspense>
  );
}

async function Rules({ params }: PageProps<'/setup/objects/[object]/alert-rules'>) {
  const { object } = await params;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const db = await getDb();
  const rules = await db.select().from(validationRules).where(eq(validationRules.objectId, obj.id)).orderBy(asc(validationRules.name));
  const base = `/setup/objects/${obj.apiName}/alert-rules`;
  return (
    <div className="space-y-3">
      <div className="flex items-center">
        <div>
          <h2 className="text-lg font-semibold">Alert Rules</h2>
          <p className="text-sm text-muted">Show an error that stops the save when data is wrong, or a success message after saving.</p>
        </div>
        <Link href={`${base}/new`} className="btn-primary ml-auto">
          <Plus className="h-4 w-4" /> New Rule
        </Link>
      </div>
      {rules.length === 0 ? (
        <p className="card p-8 text-center text-sm text-muted">No alert rules yet.</p>
      ) : (
        <div className="card divide-y divide-line">
          {rules.map((r) => (
            <div key={r.id} className="px-4 py-3">
              <div className="flex items-center gap-2">
                <Link href={`${base}/${r.id}`} className="font-medium text-el hover:underline">
                  {r.name}
                </Link>
                <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${r.messageType === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{r.messageType === 'success' ? 'Success' : 'Error'}</span>
                <span className="text-xs text-muted">{r.display === 'toast' ? 'Toast' : 'Message at top'}</span>
                {!r.isActive && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-700">Inactive</span>}
              </div>
              <div className="mt-1 truncate font-mono text-xs text-gray-600">{r.formula}</div>
              <div className="text-xs text-muted">“{r.errorMessage}”</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
