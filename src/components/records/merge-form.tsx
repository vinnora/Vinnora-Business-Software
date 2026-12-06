'use client';

/** Side-by-side merge: pick the record to keep, then for each field which record's value to keep. */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { FieldValue, type DisplayField } from '@/components/records/field-value';
import { mergeRecordsAction } from '@/lib/data/merge-actions';

export interface MergeRecord {
  id: string;
  values: Record<string, unknown>;
  refNames: Record<string, string>;
}

const blank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

export function MergeForm({
  object,
  objectLabel,
  listHref,
  appHref,
  records,
  fields,
}: {
  object: string;
  objectLabel: string;
  listHref: string;
  appHref: string;
  records: MergeRecord[];
  fields: (DisplayField & { label: string })[];
}) {
  const router = useRouter();
  const [master, setMaster] = useState(records[0].id);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const differs = (f: DisplayField) => new Set(records.map((r) => JSON.stringify(r.values[f.apiName] ?? null))).size > 1;
  // Default: the kept record's value, or the first record that has one.
  const chosen = (f: DisplayField) => {
    if (picks[f.apiName]) return picks[f.apiName];
    const m = records.find((r) => r.id === master)!;
    if (!blank(m.values[f.apiName])) return master;
    return records.find((r) => !blank(r.values[f.apiName]))?.id ?? master;
  };
  const shown = fields.filter(differs);
  const same = fields.length - shown.length;

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50 text-left">
            <tr>
              <th scope="col" className="w-48 px-4 py-3 text-xs uppercase tracking-wide text-gray-500">
                Field
              </th>
              {records.map((r) => (
                <th key={r.id} scope="col" className="px-4 py-3">
                  <label className="inline-flex items-center gap-2 font-semibold">
                    <input type="radio" name="master" className="accent-[var(--el-primary)]" checked={master === r.id} onChange={() => setMaster(r.id)} />
                    Keep this one
                  </label>
                  <Link href={`${listHref}/${r.id}`} target="_blank" className="block truncate text-xs font-normal text-el hover:underline">
                    {String(r.values.name || '(no name)')}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((f) => (
              <tr key={f.apiName} className="border-b border-line last:border-0">
                <th scope="row" className="px-4 py-2.5 text-left text-xs font-medium text-muted">
                  {f.label}
                </th>
                {records.map((r) => (
                  <td key={r.id} className="px-4 py-2.5">
                    <label className="flex items-start gap-2">
                      <input
                        type="radio"
                        name={`pick-${f.apiName}`}
                        className="mt-0.5 accent-[var(--el-primary)]"
                        checked={chosen(f) === r.id}
                        onChange={() => setPicks((p) => ({ ...p, [f.apiName]: r.id }))}
                        aria-label={`Keep ${f.label} from ${String(r.values.name || 'this record')}`}
                      />
                      <span className="min-w-0 break-words">
                        <FieldValue field={f} value={r.values[f.apiName]} refName={r.refNames[f.apiName]} appHref={appHref} />
                      </span>
                    </label>
                  </td>
                ))}
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={records.length + 1} className="px-4 py-6 text-center text-muted">
                  These records have the same values in every field.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {same > 0 && <p className="text-xs text-muted">{same} fields with the same value in every record are not shown.</p>}
      <p className="text-sm text-muted">
        The other {records.length - 1 === 1 ? objectLabel.toLowerCase() : 'records'} will move to the recycle bin. Their related records, comments and files move to the one you keep.
      </p>
      <div className="flex gap-2">
        <Link href={`${listHref}/duplicates`} className="btn-secondary">
          Cancel
        </Link>
        <button
          type="button"
          className="btn-primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const finalPicks = Object.fromEntries(fields.map((f) => [f.apiName, chosen(f)]));
              const r = await mergeRecordsAction(
                object,
                master,
                records.map((x) => x.id).filter((i) => i !== master),
                finalPicks,
              );
              if (!r.ok) return setError(r.error);
              router.push(`${listHref}/${r.id}`);
            })
          }
        >
          {pending ? 'Merging…' : `Merge ${records.length} records`}
        </button>
      </div>
    </div>
  );
}
