'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { deleteLayout, saveLayoutAssignments } from '@/lib/setup/actions';

type Assignment = { profileId: string; recordTypeId: string | null; layoutId: string };

/** Grid of profile × record type → layout. */
export function LayoutAssignments({
  objectApi,
  layouts,
  profiles,
  recordTypes,
  assignments,
}: {
  objectApi: string;
  layouts: { id: string; name: string; isDefault: boolean }[];
  profiles: { id: string; name: string }[];
  recordTypes: { id: string; label: string; isActive: boolean }[];
  assignments: Assignment[];
}) {
  const router = useRouter();
  const def = layouts.find((l) => l.isDefault)?.id || layouts[0]?.id;
  const cols: { id: string | null; label: string }[] = [{ id: null, label: recordTypes.length ? 'Master (no record type)' : 'Layout' }, ...recordTypes.filter((r) => r.isActive).map((r) => ({ id: r.id, label: r.label }))];
  const key = (p: string, rt: string | null) => `${p}|${rt ?? ''}`;
  const [grid, setGrid] = useState<Record<string, string>>(() => {
    const g: Record<string, string> = {};
    for (const p of profiles) for (const c of cols) g[key(p.id, c.id)] = assignments.find((a) => a.profileId === p.id && a.recordTypeId === c.id)?.layoutId || assignments.find((a) => a.profileId === p.id && !a.recordTypeId)?.layoutId || def || '';
    return g;
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const save = () =>
    start(async () => {
      const list: Assignment[] = [];
      for (const p of profiles) for (const c of cols) if (grid[key(p.id, c.id)]) list.push({ profileId: p.id, recordTypeId: c.id, layoutId: grid[key(p.id, c.id)] });
      const r = await saveLayoutAssignments(objectApi, list);
      setMsg(r.ok ? 'Assignments saved' : r.error);
      router.refresh();
    });

  if (layouts.length < 2 && cols.length < 2) {
    return <p className="text-sm text-muted">Every profile uses the {layouts[0]?.name}. Create another layout to show different fields to different profiles.</p>;
  }
  return (
    <section className="card p-4">
      <h3 className="font-semibold">Layout assignment</h3>
      <p className="mb-3 text-xs text-muted">Choose which layout each profile sees{recordTypes.length ? ', per record type' : ''}.</p>
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-1 pr-4">Profile</th>
              {cols.map((c) => (
                <th key={c.id ?? 'master'} className="px-2 py-1">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {profiles.map((p) => (
              <tr key={p.id} className="border-t border-line">
                <td className="py-1.5 pr-4 font-medium">{p.name}</td>
                {cols.map((c) => (
                  <td key={c.id ?? 'master'} className="px-2 py-1.5">
                    <select className="field-input !py-1" value={grid[key(p.id, c.id)]} onChange={(e) => setGrid({ ...grid, [key(p.id, c.id)]: e.target.value })} aria-label={`${p.name} ${c.label}`}>
                      {layouts.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button className="btn-primary" onClick={save} disabled={pending}>
          {pending ? 'Saving…' : 'Save Assignments'}
        </button>
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>
    </section>
  );
}

export function LayoutRowActions({ objectApi, layoutId }: { objectApi: string; layoutId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      className="text-xs text-red-600 hover:underline disabled:opacity-50"
      disabled={pending}
      onClick={() =>
        start(async () => {
          if (!confirm('Delete this layout? Profiles using it switch to the default layout.')) return;
          const r = await deleteLayout(objectApi, layoutId);
          if (!r.ok) alert(r.error);
          router.refresh();
        })
      }
    >
      Delete
    </button>
  );
}
