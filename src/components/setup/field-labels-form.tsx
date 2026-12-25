'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { Search } from 'lucide-react';
import { saveFieldLabels } from '@/lib/setup/actions';

export interface LabelRow {
  apiName: string;
  label: string;
  helpText: string;
  /** Where the field shows: "On the page", "Not on the page". */
  placed: boolean;
}

/**
 * Rename an object's fields and change their help text: the headings people see on record pages,
 * list columns and forms. A user control; everything else about a field is a developer control.
 */
export function FieldLabelsForm({ objectApi, rows }: { objectApi: string; rows: LabelRow[] }) {
  const router = useRouter();
  const [values, setValues] = useState(() => Object.fromEntries(rows.map((r) => [r.apiName, { label: r.label, helpText: r.helpText }])));
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const original = useMemo(() => Object.fromEntries(rows.map((r) => [r.apiName, r])), [rows]);
  const changed = Object.entries(values).filter(([api, v]) => v.label !== original[api].label || v.helpText !== original[api].helpText);
  const query = q.trim().toLowerCase();
  const shown = rows.filter((r) => !query || `${r.label} ${values[r.apiName].label}`.toLowerCase().includes(query));

  const set = (api: string, patch: Partial<{ label: string; helpText: string }>) => {
    setMsg(null);
    setValues((v) => ({ ...v, [api]: { ...v[api], ...patch } }));
  };

  const save = () =>
    start(async () => {
      const empty = changed.find(([, v]) => !v.label.trim());
      if (empty) return setMsg({ ok: false, text: `Enter a label for ${original[empty[0]].label}.` });
      const r = await saveFieldLabels(objectApi, Object.fromEntries(changed));
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      setMsg({ ok: true, text: `Saved ${changed.length} label${changed.length === 1 ? '' : 's'}.` });
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Field labels</h2>
          <p className="max-w-2xl text-sm text-muted">The names your team sees on pages, list columns and forms, and the help shown beside a field. Renaming a field changes only its label; its data stays as it is.</p>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a field" className="field-input !w-56 !py-1.5 pl-8" aria-label="Find a field" />
        </div>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="w-1/3 px-4 py-2.5">Label</th>
              <th className="px-4 py-2.5">Help text</th>
              <th className="px-4 py-2.5">On the page</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const v = values[r.apiName];
              const dirty = v.label !== r.label || v.helpText !== r.helpText;
              return (
                <tr key={r.apiName} className={`border-b border-line last:border-0 ${dirty ? 'bg-amber-50/60' : ''}`}>
                  <td className="px-4 py-2">
                    <input className="field-input !py-1.5" value={v.label} maxLength={80} onChange={(e) => set(r.apiName, { label: e.target.value })} aria-label={`Label for ${r.label}`} />
                    {v.label !== r.label && <span className="mt-0.5 block text-[11px] text-muted">Was: {r.label}</span>}
                  </td>
                  <td className="px-4 py-2">
                    <input className="field-input !py-1.5" value={v.helpText} maxLength={500} placeholder="Optional" onChange={(e) => set(r.apiName, { helpText: e.target.value })} aria-label={`Help text for ${r.label}`} />
                  </td>
                  <td className="px-4 py-2 text-xs text-muted">{r.placed ? 'Yes' : 'No'}</td>
                </tr>
              );
            })}
            {shown.length === 0 && (
              <tr>
                <td colSpan={3} className="px-4 py-8 text-center text-muted">
                  No field matches “{q}”.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="sticky bottom-0 flex items-center gap-3 border-t border-line bg-white/95 py-3 backdrop-blur">
        <button type="button" className="btn-primary" disabled={pending || changed.length === 0} onClick={save}>
          {pending ? 'Saving…' : changed.length ? `Save ${changed.length} change${changed.length === 1 ? '' : 's'}` : 'Save'}
        </button>
        {changed.length > 0 && (
          <button type="button" className="btn-secondary" disabled={pending} onClick={() => (setMsg(null), setValues(Object.fromEntries(rows.map((r) => [r.apiName, { label: r.label, helpText: r.helpText }]))))}>
            Undo changes
          </button>
        )}
        {msg && (
          <span role="status" className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>
            {msg.text}
          </span>
        )}
      </div>
    </div>
  );
}
