'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { saveRecordType, type RecordTypeInput } from '@/lib/setup/actions';

export function RecordTypeForm({
  objectApi,
  id,
  initial,
  picklists,
}: {
  objectApi: string;
  id: string | null;
  initial: RecordTypeInput;
  picklists: { apiName: string; label: string; values: string[] }[];
}) {
  const router = useRouter();
  const [v, setV] = useState<RecordTypeInput>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const chosen = (api: string, all: string[]) => v.picklistValues[api] ?? all;

  const save = () =>
    start(async () => {
      setError(null);
      // Only store restrictions for dropdowns the admin actually narrowed.
      const pv: Record<string, string[]> = {};
      for (const p of picklists) {
        const list = v.picklistValues[p.apiName];
        if (list && list.length !== p.values.length) pv[p.apiName] = list;
      }
      const r = await saveRecordType(objectApi, id, { ...v, picklistValues: pv });
      if (!r.ok) return setError(r.error);
      router.push(`/setup/objects/${objectApi}/record-types`);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <section className="card grid gap-4 p-5 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Label *</span>
          <input className="field-input" value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} placeholder="e.g. Export Deal" />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Description</span>
          <input className="field-input" value={v.description || ''} onChange={(e) => setV({ ...v, description: e.target.value })} />
        </label>
        <div className="flex gap-5 sm:col-span-2">
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} /> Active
          </label>
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={v.isDefault} onChange={(e) => setV({ ...v, isDefault: e.target.checked })} /> Default for new records
          </label>
        </div>
      </section>
      {picklists.length > 0 && (
        <section className="card space-y-4 p-5">
          <div>
            <h3 className="font-semibold">Dropdown values for this record type</h3>
            <p className="text-xs text-muted">Untick values that shouldn&apos;t be offered on records of this type.</p>
          </div>
          {picklists.map((p) => (
            <div key={p.apiName}>
              <div className="mb-1 text-sm font-medium">{p.label}</div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {p.values.map((val) => {
                  const list = chosen(p.apiName, p.values);
                  return (
                    <label key={val} className="inline-flex items-center gap-1.5 text-sm">
                      <input
                        type="checkbox"
                        checked={list.includes(val)}
                        onChange={(e) => setV({ ...v, picklistValues: { ...v.picklistValues, [p.apiName]: e.target.checked ? [...list, val] : list.filter((x) => x !== val) } })}
                      />
                      {val}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      )}
      <div className="flex gap-2">
        <Link href={`/setup/objects/${objectApi}/record-types`} className="btn-secondary">
          Cancel
        </Link>
        <button className="btn-primary" onClick={save} disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
