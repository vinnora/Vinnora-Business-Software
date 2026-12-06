'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { ActiveSwitch } from '@/components/ui/status-toggle';
import type { DuplicateMatch } from '@/lib/db/schema';
import { deleteDuplicateRule, saveDuplicateRule, type DuplicateRuleInput } from '@/lib/setup/actions';
import { MATCH_METHOD_LABELS } from '@/lib/setup/duplicate-methods';

/** The best method for a field type, used when a field is first added. */
const defaultMethod = (type: string): DuplicateMatch['method'] => (type === 'phone' ? 'phone' : type === 'email' ? 'email' : type === 'text' || type === 'textarea' ? 'fuzzy' : 'exact');

export function DuplicateRuleForm({
  objectApi,
  pluralLabel,
  id,
  initial,
  fields,
}: {
  objectApi: string;
  pluralLabel: string;
  id: string | null;
  initial: DuplicateRuleInput;
  /** Fields a rule can match on. */
  fields: { apiName: string; label: string; type: string }[];
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const back = `/setup/objects/${objectApi}/duplicate-rules`;
  const byApi = new Map(fields.map((f) => [f.apiName, f]));
  const unused = fields.filter((f) => !v.conditions.some((c) => c.field === f.apiName));
  const setCondition = (i: number, patch: Partial<DuplicateMatch>) => setV({ ...v, conditions: v.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  const save = () =>
    start(async () => {
      setError(null);
      const r = await saveDuplicateRule(objectApi, id, v);
      if (!r.ok) return setError(r.error);
      router.push(back);
      router.refresh();
    });
  const remove = () =>
    start(async () => {
      if (!id || !confirm(`Delete the rule "${v.name}"?`)) return;
      const r = await deleteDuplicateRule(objectApi, id);
      if (!r.ok) return setError(r.error);
      router.push(back);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="sticky top-[calc(var(--shell-h,0px)+0.5rem)] z-30 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 shadow-md">
          {error}
        </p>
      )}
      <section className="card grid gap-4 p-5 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Rule name *</span>
          <input className="field-input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Same mobile number" />
        </label>
        <div className="self-end pb-1.5">
          <ActiveSwitch checked={v.isActive} onChange={(isActive) => setV({ ...v, isActive })} />
        </div>
      </section>

      <section className="card p-5">
        <h3 className="font-semibold">Match when all of these are the same</h3>
        <p className="text-xs text-muted">A record counts as a duplicate when every field below matches an existing one. Blank values never match.</p>
        <ul className="mt-3 space-y-2">
          {v.conditions.map((c, i) => (
            <li key={c.field} className="flex flex-wrap items-center gap-2">
              <span className="w-48 truncate text-sm font-medium">{byApi.get(c.field)?.label ?? c.field}</span>
              <select className="field-input !w-56" value={c.method} onChange={(e) => setCondition(i, { method: e.target.value as DuplicateMatch['method'] })} aria-label={`How to compare ${byApi.get(c.field)?.label}`}>
                {(Object.keys(MATCH_METHOD_LABELS) as DuplicateMatch['method'][]).map((m) => (
                  <option key={m} value={m}>
                    {MATCH_METHOD_LABELS[m].label}
                  </option>
                ))}
              </select>
              <span className="text-xs text-muted">{MATCH_METHOD_LABELS[c.method].hint}</span>
              <button type="button" className="btn-ghost ml-auto !p-1.5" onClick={() => setV({ ...v, conditions: v.conditions.filter((_, j) => j !== i) })} aria-label={`Remove ${byApi.get(c.field)?.label}`}>
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
        {v.conditions.length < 5 && unused.length > 0 && (
          <div className="mt-3 flex items-center gap-2">
            <Plus className="h-4 w-4 text-el" />
            <select
              className="field-input max-w-xs"
              value=""
              onChange={(e) => {
                const f = byApi.get(e.target.value);
                if (f) setV({ ...v, conditions: [...v.conditions, { field: f.apiName, method: defaultMethod(f.type) }] });
              }}
              aria-label="Add a field to match on"
            >
              <option value="">Add a field…</option>
              {unused.map((f) => (
                <option key={f.apiName} value={f.apiName}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </section>

      <section className="card p-5">
        <h3 className="font-semibold">When a duplicate is found</h3>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {(
            [
              ['warn', 'Warn', `Show the matching ${pluralLabel.toLowerCase()}; the user may save anyway.`],
              ['block', 'Block', 'Stop the save. Nobody can create the duplicate.'],
            ] as const
          ).map(([value, label, hint]) => (
            <label key={value} className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm ${v.action === value ? 'border-slate-900 ring-1 ring-slate-900' : 'border-line hover:border-slate-400'}`}>
              <input type="radio" name="action" checked={v.action === value} onChange={() => setV({ ...v, action: value })} className="mt-0.5 accent-slate-900" />
              <span>
                <span className="font-medium">{label}</span>
                <span className="block text-xs text-muted">{hint}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <div className="flex items-center gap-2">
        <button className="btn-primary" disabled={pending} onClick={save}>
          {pending ? 'Saving…' : 'Save Rule'}
        </button>
        <Link href={back} className="btn-secondary">
          Cancel
        </Link>
        {id && (
          <button type="button" className="btn-ghost ml-auto !text-red-600" disabled={pending} onClick={remove}>
            <Trash2 className="h-4 w-4" /> Delete
          </button>
        )}
      </div>
    </div>
  );
}
