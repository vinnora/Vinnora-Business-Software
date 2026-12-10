'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ExternalLink, Plus, Trash2 } from 'lucide-react';
import { createSandbox, deleteSandbox, openSandbox } from '@/lib/sandbox/actions';

interface Sandbox {
  id: string;
  name: string;
  createdAt: string;
  /** The admin's sign-in email in this sandbox. */
  email: string;
}

/** Create, open and delete the live workspace's sandboxes. */
export function SandboxManager({ sandboxes, max }: { sandboxes: Sandbox[]; max: number }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const act = (key: string, fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>) => {
    setStatus(null);
    setBusy(key);
    start(async () => {
      const r = await fn();
      // Open signs in to the sandbox and navigates away; there is nothing to show here.
      if (!r) return;
      setBusy(null);
      setStatus(r.ok ? { ok: true, text: r.message ?? 'Done.' } : { ok: false, text: r.error });
      if (r.ok) setName('');
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      {status && (
        <p role="status" className={`rounded-md border px-3 py-2 text-sm ${status.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'}`}>
          {status.text}
        </p>
      )}

      <section className="card">
        <div className="border-b border-line px-5 py-3">
          <h2 className="font-semibold">Your sandboxes</h2>
          <p className="text-xs text-muted">
            {sandboxes.length} of {max} used.
          </p>
        </div>
        {sandboxes.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-muted">No sandboxes yet. Create one below.</p>
        ) : (
          <ul className="divide-y divide-line">
            {sandboxes.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-amber-900">{s.name}</span>
                    <span className="text-xs text-muted">Created {s.createdAt}</span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    Sign in as <span className="font-mono">{s.email}</span> with your usual password
                  </p>
                </div>
                <button type="button" className="btn-primary !py-1.5" disabled={pending} onClick={() => act(`open:${s.id}`, () => openSandbox(s.id))}>
                  <ExternalLink className="h-4 w-4" /> {busy === `open:${s.id}` ? 'Opening…' : 'Open'}
                </button>
                <button
                  type="button"
                  className="btn-ghost !py-1.5 !text-red-600"
                  disabled={pending}
                  onClick={() => confirm(`Delete sandbox ${s.name} and everything in it? The live workspace is not affected.`) && act(`del:${s.id}`, () => deleteSandbox(s.id))}
                >
                  <Trash2 className="h-4 w-4" /> {busy === `del:${s.id}` ? 'Deleting…' : 'Delete'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {sandboxes.length < max && (
        <section className="card p-5">
          <h2 className="font-semibold">Create a sandbox</h2>
          <p className="text-xs text-muted">Copies your setup and users, then adds sample records. Takes a few seconds.</p>
          <form
            className="mt-3 flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              act('create', () => createSandbox(name));
            }}
          >
            <label className="block">
              <span className="mb-1 block text-xs font-medium">Name</span>
              <input className="field-input !w-48 font-mono lowercase" value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''))} maxLength={20} placeholder="uat" required />
            </label>
            <button className="btn-primary" disabled={pending || name.length < 2}>
              <Plus className="h-4 w-4" /> {busy === 'create' ? 'Creating…' : 'Create sandbox'}
            </button>
            <span className="text-xs text-muted">Lowercase letters and numbers, e.g. uat, test or training.</span>
          </form>
        </section>
      )}
    </div>
  );
}
