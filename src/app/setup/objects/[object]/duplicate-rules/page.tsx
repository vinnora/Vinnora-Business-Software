import { and, asc, eq } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Plus } from 'lucide-react';
import { MATCH_METHOD_LABELS } from '@/lib/setup/duplicate-methods';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { duplicateRules } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/duplicate-rules'>) => objectTitle(params, (o) => `Duplicate Rules · ${o.label}`, 'Duplicate Rules');

export default function DuplicateRulesPage(props: PageProps<'/setup/objects/[object]/duplicate-rules'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Rules {...props} />
    </Suspense>
  );
}

async function Rules({ params }: PageProps<'/setup/objects/[object]/duplicate-rules'>) {
  const { object } = await params;
  const cu = await requireDeveloperSetup();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const db = await getDb();
  const rules = await db
    .select()
    .from(duplicateRules)
    .where(and(eq(duplicateRules.objectId, obj.id), eq(duplicateRules.orgId, cu.org.id)))
    .orderBy(asc(duplicateRules.name));
  const base = `/setup/objects/${obj.apiName}/duplicate-rules`;
  const canEdit = Boolean(cu.profile?.systemPermissions?.customizeApplication);
  const labelOf = (api: string) => obj.byApi[api]?.label ?? api;

  return (
    <div className="space-y-4">
      <div className="flex items-center">
        <div>
          <h2 className="text-lg font-semibold">Duplicate Rules</h2>
          <p className="text-sm text-muted">Decide which {obj.pluralLabel.toLowerCase()} count as the same, so people are warned (or stopped) before saving a second copy.</p>
        </div>
        {canEdit && (
          <Link href={`${base}/new`} className="btn-primary ml-auto shrink-0">
            <Plus className="h-4 w-4" /> New Rule
          </Link>
        )}
      </div>

      {rules.length === 0 ? (
        <p className="card p-8 text-center text-sm text-muted">
          No duplicate rules yet. A common one is <strong>same mobile number</strong>, or a <strong>similar name</strong> for companies.
        </p>
      ) : (
        <div className="card divide-y divide-line">
          {rules.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {canEdit ? (
                    <Link href={`${base}/${r.id}`} className="font-medium text-el hover:underline">
                      {r.name}
                    </Link>
                  ) : (
                    <span className="font-medium">{r.name}</span>
                  )}
                  <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${r.action === 'block' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>{r.action === 'block' ? 'Blocks the save' : 'Warns'}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted">{r.conditions.map((c) => `${labelOf(c.field)}: ${MATCH_METHOD_LABELS[c.method]?.label.toLowerCase() ?? c.method}`).join(' · ')}</p>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{r.isActive ? 'Active' : 'Inactive'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
