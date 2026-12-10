'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { CheckCircle2, Rocket, XCircle } from 'lucide-react';
import type { DeployedItem } from '@/lib/db/schema';
import { deploy } from '@/lib/sandbox/actions';

interface Change {
  id: string;
  kindLabel: string;
  label: string;
  status: 'new' | 'changed';
  note?: string;
}

/** Tick the sandbox changes to copy to the live workspace, then deploy them. */
export function DeployForm({ changes }: { changes: Change[] }) {
  const router = useRouter();
  const [chosen, setChosen] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<DeployedItem[] | null>(null);
  const all = chosen.length === changes.length && changes.length > 0;
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  const run = () =>
    start(async () => {
      setError(null);
      const r = await deploy(chosen);
      if (!r.ok) return setError(r.error);
      setResults(r.items);
      setChosen([]);
      router.refresh();
    });

  if (results) {
    const failed = results.filter((r) => r.result === 'failed');
    return (
      <section className="card">
        <div className="border-b border-line px-5 py-3">
          <h2 className="font-semibold">{failed.length ? `Deployed ${results.length - failed.length} of ${results.length}` : `Deployed ${results.length} change${results.length === 1 ? '' : 's'} to live`}</h2>
          <p className="text-xs text-muted">The live workspace uses them from now on.</p>
        </div>
        <ul className="divide-y divide-line">
          {results.map((r) => (
            <li key={`${r.kind}:${r.key}`} className="flex items-start gap-2 px-5 py-2 text-sm">
              {r.result === 'failed' ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />}
              <span className="min-w-0 flex-1">
                {r.label} <span className="text-xs text-muted">· {r.result === 'created' ? 'added' : r.result === 'updated' ? 'replaced' : 'not deployed'}</span>
                {r.error && <span className="block text-xs text-red-700">{r.error}</span>}
              </span>
            </li>
          ))}
        </ul>
        <div className="border-t border-line px-5 py-3">
          <button type="button" className="btn-secondary" onClick={() => setResults(null)}>
            Back to changes
          </button>
        </div>
      </section>
    );
  }

  if (!changes.length) {
    return <p className="card p-8 text-center text-sm text-muted">Nothing to deploy: this sandbox&apos;s setup matches the live workspace.</p>;
  }

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <section className="card">
        <div className="flex items-center gap-3 border-b border-line px-5 py-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={all} onChange={() => setChosen(all ? [] : changes.map((c) => c.id))} />
            {changes.length} change{changes.length === 1 ? '' : 's'} in this sandbox
          </label>
          <span className="ml-auto text-xs text-muted">{chosen.length} chosen</span>
        </div>
        <ul className="divide-y divide-line">
          {changes.map((c) => (
            <li key={c.id}>
              <label className="flex cursor-pointer items-start gap-3 px-5 py-2.5 hover:bg-gray-50">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--el-primary)]" checked={chosen.includes(c.id)} onChange={() => toggle(c.id)} />
                <span className="w-32 shrink-0 text-xs text-muted">{c.kindLabel}</span>
                <span className="min-w-0 flex-1 text-sm">
                  {c.label}
                  {c.note && <span className="block text-xs text-muted">{c.note}</span>}
                </span>
                <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${c.status === 'new' ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-800'}`}>{c.status === 'new' ? 'New' : 'Changed'}</span>
              </label>
            </li>
          ))}
        </ul>
      </section>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={pending || !chosen.length} onClick={() => confirm(`Deploy ${chosen.length} change${chosen.length === 1 ? '' : 's'} to the live workspace?`) && run()}>
          <Rocket className="h-4 w-4" /> {pending ? 'Deploying…' : `Deploy ${chosen.length || ''} to live`}
        </button>
        <span className="text-xs text-muted">New items are added and changed ones replace the live version. Nothing in live is deleted, and records are never copied.</span>
      </div>
    </div>
  );
}
