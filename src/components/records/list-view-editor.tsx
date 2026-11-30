'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, Trash2, X } from 'lucide-react';
import type { FilterCondition } from '@/lib/db/schema';
import { deleteListView, saveListView, type ListViewInput } from '@/lib/setup/actions';

const OPS: { v: FilterCondition['operator']; l: string }[] = [
  { v: 'equals', l: 'equals' },
  { v: 'notEquals', l: 'not equal to' },
  { v: 'contains', l: 'contains' },
  { v: 'notContains', l: 'does not contain' },
  { v: 'startsWith', l: 'starts with' },
  { v: 'greaterThan', l: 'greater than' },
  { v: 'lessThan', l: 'less than' },
  { v: 'greaterOrEqual', l: 'greater or equal' },
  { v: 'lessOrEqual', l: 'less or equal' },
  { v: 'in', l: 'is one of (comma separated)' },
  { v: 'isBlank', l: 'is blank' },
  { v: 'isNotBlank', l: 'is not blank' },
];

export function ListViewEditor({
  objectApi,
  listHref,
  id,
  initial,
  fields,
  canShare,
}: {
  objectApi: string;
  listHref: string;
  id: string | null;
  initial: ListViewInput;
  fields: { apiName: string; label: string; type: string; values?: string[] }[];
  canShare: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const byApi = Object.fromEntries(fields.map((f) => [f.apiName, f]));
  const filterable = fields.filter((f) => !['formula', 'rollup', 'encrypted', 'geolocation'].includes(f.type));
  const move = (i: number, d: number) => {
    const c = [...v.columns];
    [c[i], c[i + d]] = [c[i + d], c[i]];
    setV({ ...v, columns: c });
  };

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <section className="card grid gap-4 p-5 sm:grid-cols-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium">View name *</span>
          <input className="field-input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Hot enquiries in Pune" />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Show</span>
          <select className="field-input" value={v.scope} onChange={(e) => setV({ ...v, scope: e.target.value as 'all' })}>
            <option value="all">All records I can see</option>
            <option value="mine">Only records I own</option>
          </select>
        </label>
        {canShare && (
          <label className="inline-flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={v.shared} onChange={(e) => setV({ ...v, shared: e.target.checked })} />
            Visible to all users
          </label>
        )}
      </section>

      <section className="card space-y-2 p-5">
        <h3 className="font-semibold">Filters</h3>
        {v.filters.length === 0 && <p className="text-sm text-muted">No filters.</p>}
        {v.filters.map((f, i) => {
          const fd = byApi[f.field];
          const upd = (patch: Partial<FilterCondition>) => setV({ ...v, filters: v.filters.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select className="field-input !w-56" value={f.field} onChange={(e) => upd({ field: e.target.value, value: '' })}>
                {filterable.map((x) => (
                  <option key={x.apiName} value={x.apiName}>
                    {x.label}
                  </option>
                ))}
              </select>
              <select className="field-input !w-52" value={f.operator} onChange={(e) => upd({ operator: e.target.value as FilterCondition['operator'] })}>
                {OPS.map((o) => (
                  <option key={o.v} value={o.v}>
                    {o.l}
                  </option>
                ))}
              </select>
              {!['isBlank', 'isNotBlank'].includes(f.operator) &&
                (fd?.values?.length && f.operator !== 'in' ? (
                  <select className="field-input !w-56" value={f.value || ''} onChange={(e) => upd({ value: e.target.value })}>
                    <option value="">Choose…</option>
                    {fd.values.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                ) : fd?.type === 'checkbox' ? (
                  <select className="field-input !w-40" value={f.value || 'true'} onChange={(e) => upd({ value: e.target.value })}>
                    <option value="true">Ticked</option>
                    <option value="false">Not ticked</option>
                  </select>
                ) : (
                  <input
                    className="field-input !w-56"
                    type={fd?.type === 'date' ? 'date' : ['number', 'currency', 'percent'].includes(fd?.type || '') ? 'number' : 'text'}
                    value={f.value || ''}
                    onChange={(e) => upd({ value: e.target.value })}
                    placeholder={fd?.type === 'lookup' ? 'Record id, or $User.Id for "me"' : ''}
                  />
                ))}
              <button type="button" className="btn-ghost !text-red-600" onClick={() => setV({ ...v, filters: v.filters.filter((_, j) => j !== i) })} aria-label="Remove filter">
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
        {v.filters.length < 10 && (
          <button type="button" className="btn-secondary" onClick={() => setV({ ...v, filters: [...v.filters, { field: filterable[0]?.apiName || 'name', operator: 'equals', value: '' }] })}>
            + Add filter
          </button>
        )}
        <p className="text-xs text-muted">All filters must match.</p>
      </section>

      <section className="card space-y-2 p-5">
        <h3 className="font-semibold">Columns</h3>
        <ul className="space-y-1">
          {v.columns.map((c, i) => (
            <li key={c} className="flex items-center gap-2 rounded-md border border-line px-2 py-1.5 text-sm">
              <span className="flex-1">{byApi[c]?.label || c}</span>
              <button type="button" className="btn-ghost !p-1" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move left">
                <ArrowUp className="h-4 w-4" />
              </button>
              <button type="button" className="btn-ghost !p-1" disabled={i === v.columns.length - 1} onClick={() => move(i, 1)} aria-label="Move right">
                <ArrowDown className="h-4 w-4" />
              </button>
              <button type="button" className="btn-ghost !p-1 !text-red-600" disabled={v.columns.length === 1} onClick={() => setV({ ...v, columns: v.columns.filter((x) => x !== c) })} aria-label="Remove column">
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
        {v.columns.length < 15 && (
          <select className="field-input !w-72" value="" onChange={(e) => e.target.value && setV({ ...v, columns: [...v.columns, e.target.value] })} aria-label="Add column">
            <option value="">+ Add a column…</option>
            {fields
              .filter((f) => !v.columns.includes(f.apiName))
              .map((f) => (
                <option key={f.apiName} value={f.apiName}>
                  {f.label}
                </option>
              ))}
          </select>
        )}
        <div className="flex flex-wrap gap-2 pt-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Sort by</span>
            <select className="field-input !w-56" value={v.sortField || ''} onChange={(e) => setV({ ...v, sortField: e.target.value || undefined })}>
              <option value="">Last modified</option>
              {fields
                .filter((f) => !['formula', 'rollup', 'multipicklist', 'encrypted', 'geolocation'].includes(f.type))
                .map((f) => (
                  <option key={f.apiName} value={f.apiName}>
                    {f.label}
                  </option>
                ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Order</span>
            <select className="field-input !w-40" value={v.sortDir || 'desc'} onChange={(e) => setV({ ...v, sortDir: e.target.value as 'asc' })}>
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
            </select>
          </label>
        </div>
      </section>

      <div className="flex gap-2">
        <Link href={listHref} className="btn-secondary">
          Cancel
        </Link>
        <button
          className="btn-primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await saveListView(objectApi, id, v);
              if (!r.ok) return setError(r.error);
              router.push(`${listHref}?view=${r.id}`);
            })
          }
        >
          {pending ? 'Saving…' : 'Save View'}
        </button>
        {id && (
          <button
            className="btn-danger ml-auto"
            disabled={pending}
            onClick={() =>
              start(async () => {
                if (!confirm('Delete this list view?')) return;
                const r = await deleteListView(objectApi, id);
                if (!r.ok) return setError(r.error);
                router.push(listHref);
              })
            }
          >
            <Trash2 className="h-4 w-4" /> Delete
          </button>
        )}
      </div>
    </div>
  );
}
