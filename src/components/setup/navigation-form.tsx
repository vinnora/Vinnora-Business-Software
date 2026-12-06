'use client';

import { useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff } from 'lucide-react';
import { saveApp, type AppInput } from '@/lib/profile/actions';

/**
 * Which tabs show in the app's navigation bar, and in what order. Every possible tab is listed:
 * ticked ones show, left to right in the order given; the rest are hidden but stay available.
 */
export function NavigationForm({ apiName, initial, options }: { apiName: string; initial: AppInput; options: { key: string; label: string }[] }) {
  const [label, setLabel] = useState(initial.label);
  const [shown, setShown] = useState<string[]>(initial.navItems.filter((k) => options.some((o) => o.key === k)));
  const [pending, start] = useTransition();
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const labelOf = new Map(options.map((o) => [o.key, o.label]));
  const hidden = options.filter((o) => !shown.includes(o.key));

  const touch = () => setStatus(null);
  const toggle = (key: string) => {
    touch();
    setShown((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key]));
  };
  const move = (i: number, d: -1 | 1) => {
    touch();
    setShown((s) => {
      const next = [...s];
      [next[i], next[i + d]] = [next[i + d], next[i]];
      return next;
    });
  };
  const save = () =>
    start(async () => {
      const r = await saveApp(apiName, { label, description: initial.description, navItems: shown });
      setStatus(r.ok ? { ok: true, text: 'Saved. The navigation bar is updated.' } : { ok: false, text: r.error });
    });

  return (
    <div className="space-y-4">
      <section className="card p-5">
        <label className="block max-w-sm">
          <span className="mb-1 block text-sm font-medium">App name</span>
          <input className="field-input" value={label} onChange={(e) => (touch(), setLabel(e.target.value))} />
          <span className="mt-1 block text-xs text-muted">Shown at the top left of every page.</span>
        </label>
      </section>

      <section className="card">
        <div className="border-b border-line px-5 py-3">
          <h2 className="font-semibold">Shown in the navigation bar</h2>
          <p className="text-xs text-muted">Left to right, in this order. Untick a tab to hide it; its records stay as they are.</p>
        </div>
        {shown.length === 0 ? (
          <p className="px-5 py-4 text-sm text-red-700">Tick at least one tab.</p>
        ) : (
          <ol className="divide-y divide-line">
            {shown.map((k, i) => (
              <li key={k} className="flex items-center gap-3 px-5 py-2 text-sm">
                <input type="checkbox" checked onChange={() => toggle(k)} className="h-4 w-4 accent-[var(--el-primary)]" aria-label={`Show ${labelOf.get(k)}`} />
                <Eye className="h-4 w-4 text-el" aria-hidden />
                <span className="flex-1 font-medium">{labelOf.get(k) ?? k}</span>
                <button type="button" className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${labelOf.get(k)} left`}>
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button type="button" className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-30" disabled={i === shown.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${labelOf.get(k)} right`}>
                  <ArrowDown className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ol>
        )}
      </section>

      {hidden.length > 0 && (
        <section className="card">
          <div className="border-b border-line px-5 py-3">
            <h2 className="font-semibold">Hidden</h2>
            <p className="text-xs text-muted">Tick a tab to add it to the end of the navigation bar.</p>
          </div>
          <ul className="grid gap-x-6 px-5 py-2 sm:grid-cols-2">
            {hidden.map((o) => (
              <li key={o.key}>
                <label className="flex cursor-pointer items-center gap-3 py-1.5 text-sm text-gray-600">
                  <input type="checkbox" checked={false} onChange={() => toggle(o.key)} className="h-4 w-4 accent-[var(--el-primary)]" />
                  <EyeOff className="h-4 w-4 text-gray-400" aria-hidden />
                  {o.label}
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={pending || shown.length === 0} onClick={save}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        {status && <span className={`text-sm ${status.ok ? 'text-emerald-700' : 'text-red-700'}`}>{status.text}</span>}
      </div>
    </div>
  );
}
