import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft, Copy } from 'lucide-react';
import { hasSystemPermission, isDeveloper, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { activeDuplicateRules, scanDuplicates } from '@/lib/data/duplicates';
import { MAX_MERGE } from '@/lib/data/merge';
import { formatDateTimeIN } from '@/lib/india';
import { describeObject } from '@/lib/metadata/describe';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/app/[app]/[object]/duplicates'>) => objectTitle(params, (o) => `Duplicate ${o.pluralLabel}`);

export default function DuplicatesPage(props: PageProps<'/app/[app]/[object]/duplicates'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Duplicates {...props} />
    </Suspense>
  );
}

async function Duplicates({ params }: PageProps<'/app/[app]/[object]/duplicates'>) {
  const { app, object } = await params;
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const access = objectAccess(cu, obj.apiName);
  if (!access.read) notFound();
  const base = `/app/${app}/${obj.apiName}`;
  const rules = await activeDuplicateRules(obj.id);
  const { groups, scanned } = await scanDuplicates(cu, obj);
  const canMerge = access.edit && access.delete;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Link href={base} className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> {obj.pluralLabel}
      </Link>
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-el text-white">
          <Copy className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-xl font-semibold">Duplicate {obj.pluralLabel.toLowerCase()}</h1>
          <p className="text-sm text-muted">
            {rules.length
              ? `Checked ${scanned.toLocaleString('en-IN')} ${obj.pluralLabel.toLowerCase()} against: ${rules.map((r) => r.name).join(', ')}.`
              : 'No duplicate rules are switched on for this object.'}
          </p>
        </div>
      </div>

      {!rules.length ? (
        <p className="card p-8 text-center text-sm text-muted">
          Duplicate rules decide which {obj.pluralLabel.toLowerCase()} count as the same (for example the same mobile number or a similar name).{' '}
          {hasSystemPermission(cu, 'customizeApplication') && isDeveloper(cu) ? (
            <Link href={`/setup/objects/${obj.apiName}/duplicate-rules`} className="font-medium text-el hover:underline">
              Set up duplicate rules
            </Link>
          ) : (
            'Ask your administrator to set them up.'
          )}
        </p>
      ) : groups.length === 0 ? (
        <p className="card p-8 text-center text-sm text-muted">No duplicates found.</p>
      ) : (
        <ul className="space-y-3">
          {groups.map((g) => (
            <li key={g.key + g.rule} className="card p-4">
              <div className="mb-2 flex items-center gap-2">
                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-800">{g.rule}</span>
                <span className="text-sm text-muted">{g.records.length} {obj.pluralLabel.toLowerCase()}</span>
                {canMerge && (
                  <Link href={`${base}/merge?ids=${g.records.slice(0, MAX_MERGE).map((r) => r.id).join(',')}`} className="btn-primary ml-auto !py-1">
                    Merge{g.records.length > MAX_MERGE ? ` first ${MAX_MERGE}` : ''}
                  </Link>
                )}
              </div>
              <ul className="divide-y divide-line">
                {g.records.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 py-1.5 text-sm">
                    <Link href={`${base}/${r.id}`} className="font-medium text-el hover:underline">
                      {r.name || '(no name)'}
                    </Link>
                    <span className="ml-auto text-xs text-muted">Last changed {formatDateTimeIN(r.updatedAt)}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
