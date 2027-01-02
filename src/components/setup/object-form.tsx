'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ObjectIcon, ICON_KEYS } from '@/components/icons';
import { createObject, deleteObject, updateObject, type ObjectInput } from '@/lib/setup/actions';

export interface ObjectFormValues extends ObjectInput {
  apiName?: string;
  isCustom?: boolean;
}

export function ObjectForm({ initial, apps, preselectApp }: { initial?: ObjectFormValues; apps: { apiName: string; label: string }[]; preselectApp?: string }) {
  const router = useRouter();
  const editing = Boolean(initial?.apiName);
  const [v, setV] = useState<ObjectFormValues>(
    initial || { label: '', pluralLabel: '', nameFieldLabel: '', nameFieldType: 'text', autoNumberFormat: '', icon: 'box', defaultSharing: 'readwrite', allowActivities: true, allowReports: true, allowSearch: true, trackHistory: true, addToApps: preselectApp && apps.some((a) => a.apiName === preselectApp) ? [preselectApp] : [] },
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState('');
  const set = (patch: Partial<ObjectFormValues>) => {
    setSaved(false);
    setV((x) => ({ ...x, ...patch }));
  };

  const save = () =>
    start(async () => {
      setError(null);
      const input = { ...v, nameFieldLabel: v.nameFieldLabel || `${v.label} Name` };
      if (editing) {
        const r = await updateObject(v.apiName!, input);
        if (!r.ok) return setError(r.error);
        setSaved(true);
        router.refresh();
      } else {
        const r = await createObject(input);
        if (!r.ok) return setError(r.error);
        router.push(`/setup/objects/${r.apiName}/fields`);
      }
    });

  const remove = () =>
    start(async () => {
      const r = await deleteObject(v.apiName!, confirm);
      if (!r.ok) return setError(r.error);
      router.push('/setup/objects');
    });

  return (
    <div className="space-y-5">
      {error && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
      <section className="card space-y-4 p-5">
        <h2 className="font-semibold">Labels</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Label *</span>
            <input
              className="field-input"
              value={v.label}
              placeholder="e.g. Vehicle"
              onChange={(e) => set({ label: e.target.value, pluralLabel: !v.pluralLabel || v.pluralLabel === `${v.label}s` ? `${e.target.value}s` : v.pluralLabel })}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Plural Label *</span>
            <input className="field-input" value={v.pluralLabel} placeholder="e.g. Vehicles" onChange={(e) => set({ pluralLabel: e.target.value })} />
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Description</span>
          <textarea className="field-input" rows={2} value={v.description || ''} onChange={(e) => set({ description: e.target.value })} />
        </label>
        {!editing && v.label && (
          <p className="text-xs text-muted">
            API name: <span className="font-mono">c_{v.label.replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).map((w) => w[0]?.toUpperCase() + w.slice(1)).join('')}</span>
          </p>
        )}
      </section>

      <section className="card space-y-4 p-5">
        <h2 className="font-semibold">Record Name</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Record Name Label</span>
            <input className="field-input" value={v.nameFieldLabel} placeholder={v.label ? `${v.label} Name` : 'Name'} onChange={(e) => set({ nameFieldLabel: e.target.value })} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Data Type</span>
            <select className="field-input" value={v.nameFieldType} disabled={editing && !v.isCustom} onChange={(e) => set({ nameFieldType: e.target.value as 'text' | 'autonumber' })}>
              <option value="text">Text (typed by users)</option>
              <option value="autonumber">Auto Number</option>
            </select>
          </label>
          {v.nameFieldType === 'autonumber' && (
            <label className="block">
              <span className="mb-1 block text-xs font-medium">Display Format</span>
              <input className="field-input font-mono" value={v.autoNumberFormat || ''} placeholder="VEH-{0000}" onChange={(e) => set({ autoNumberFormat: e.target.value })} />
              <span className="mt-1 block text-xs text-muted">{'{0000}'} is the running number. {'{YYYY}'}, {'{YY}'}, {'{MM}'} add the date. {'{FY}'} (26-27) or {'{FY2}'} (2627) adds the financial year, and the numbers start again at 1 each April.</span>
            </label>
          )}
        </div>
      </section>

      <section className="card space-y-4 p-5">
        <h2 className="font-semibold">Behaviour</h2>
        <label className="block max-w-sm">
          <span className="mb-1 block text-xs font-medium">Default Sharing</span>
          <select className="field-input" value={v.defaultSharing} onChange={(e) => set({ defaultSharing: e.target.value as 'private' })}>
            <option value="readwrite">Public Read/Write — everyone can see and edit</option>
            <option value="read">Public Read Only — everyone sees, owners edit</option>
            <option value="private">Private — only the owner (and users who can view all) see</option>
          </select>
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ['allowActivities', 'Allow follow-ups and meetings'],
              ['allowReports', 'Allow reports'],
              ['allowSearch', 'Show in search'],
              ['trackHistory', 'Track field history'],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="inline-flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={Boolean(v[k])} onChange={(e) => set({ [k]: e.target.checked })} />
              {label}
            </label>
          ))}
        </div>
        <div>
          <span className="mb-1 block text-xs font-medium">Icon</span>
          <div className="flex flex-wrap gap-1.5">
            {ICON_KEYS.map((k) => (
              <button
                key={k}
                type="button"
                title={k}
                onClick={() => set({ icon: k })}
                className={`grid h-8 w-8 place-items-center rounded-md border ${v.icon === k ? 'border-el bg-el text-white' : 'border-line text-gray-600 hover:bg-gray-50'}`}
              >
                <ObjectIcon name={k} />
              </button>
            ))}
          </div>
        </div>
        {!editing && apps.length > 0 && (
          <div>
            <span className="mb-1 block text-xs font-medium">Add a tab to these apps</span>
            <div className="flex flex-wrap gap-3">
              {apps.map((a) => (
                <label key={a.apiName} className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--el-primary)]"
                    checked={(v.addToApps || []).includes(a.apiName)}
                    onChange={(e) => set({ addToApps: e.target.checked ? [...(v.addToApps || []), a.apiName] : (v.addToApps || []).filter((x) => x !== a.apiName) })}
                  />
                  {a.label}
                </label>
              ))}
            </div>
          </div>
        )}
      </section>

      <div className="flex items-center gap-3">
        <button className="btn-primary" onClick={save} disabled={pending}>
          {pending ? 'Saving…' : editing ? 'Save' : 'Create Object'}
        </button>
        {saved && <span className="text-sm text-emerald-700">Saved</span>}
      </div>

      {editing && v.isCustom && (
        <section className="card border-red-200 p-5">
          <h2 className="font-semibold text-red-700">Delete this object</h2>
          <p className="mt-1 text-sm text-muted">
            Deletes the object, its fields, layouts, rules and <strong>all of its records</strong>. This cannot be undone. Type <span className="font-mono">{v.apiName}</span> to confirm.
          </p>
          <div className="mt-3 flex gap-2">
            <input className="field-input max-w-xs font-mono" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={v.apiName} aria-label={`Type ${v.apiName} to confirm`} />
            <button className="btn-danger" disabled={confirm !== v.apiName || pending} onClick={remove}>
              Delete Object
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
