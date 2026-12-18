'use client';

/**
 * Customise a home dashboard, for the person using it: put the components in their order of
 * priority, hide the ones they don't need, and add components for the objects they choose (a count
 * of its records or its latest records). Kept in the user's own preferences, per app.
 */
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { saveHomeLayout } from '@/lib/prefs/actions';
import type { HomeExtra } from '@/lib/db/schema';

export interface HomeItem {
  key: string;
  label: string;
  group: 'Sections' | 'Number tiles' | 'Lists';
  hidden: boolean;
  /** Added by the user: can be removed. */
  extra?: boolean;
}

const KINDS: [HomeExtra['kind'], string, HomeItem['group']][] = [
  ['count', 'Number of records (tile)', 'Number tiles'],
  ['recent', 'Latest records (list)', 'Lists'],
];
const GROUPS: HomeItem['group'][] = ['Sections', 'Number tiles', 'Lists'];

export function HomeCustomizer({ app, home, items: initial, extras: initialExtras, objects }: { app: string; home: string; items: HomeItem[]; extras: HomeExtra[]; objects: { apiName: string; label: string }[] }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [extras, setExtras] = useState(initialExtras);
  const [object, setObject] = useState(objects[0]?.apiName ?? '');
  const [kind, setKind] = useState<HomeExtra['kind']>('count');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const move = (key: string, by: -1 | 1) => {
    const group = items.find((i) => i.key === key)!.group;
    const same = items.filter((i) => i.group === group);
    const at = same.findIndex((i) => i.key === key);
    const to = at + by;
    if (to < 0 || to >= same.length) return;
    [same[at], same[to]] = [same[to], same[at]];
    setItems(GROUPS.flatMap((g) => (g === group ? same : items.filter((i) => i.group === g))));
  };
  const add = () => {
    const o = objects.find((x) => x.apiName === object);
    const k = KINDS.find(([x]) => x === kind);
    if (!o || !k) return;
    const id = `x${Date.now().toString(36)}`;
    setExtras([...extras, { id, object: o.apiName, kind }]);
    setItems([...items, { key: `x:${id}`, label: `${o.label}: ${kind === 'count' ? 'number of records' : 'latest records'}`, group: k[2], hidden: false, extra: true }]);
  };
  const remove = (key: string) => {
    setItems(items.filter((i) => i.key !== key));
    setExtras(extras.filter((x) => `x:${x.id}` !== key));
  };
  const save = (reset = false) =>
    start(async () => {
      setError(null);
      const r = await saveHomeLayout(app, reset ? null : { order: items.map((i) => i.key), hidden: items.filter((i) => i.hidden).map((i) => i.key), extra: extras });
      if (!r.ok) return setError(r.error);
      router.push(home);
      router.refresh();
    });

  return (
    <section className="card space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Customise this dashboard</h2>
          <p className="text-sm text-muted">Put what matters most first, untick what you don’t need, and add components for other objects. Only your own dashboard changes.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" disabled={pending} onClick={() => save(true)}>
            Reset to standard
          </button>
          <button type="button" className="btn-secondary" disabled={pending} onClick={() => router.push(home)}>
            Cancel
          </button>
          <button type="button" className="btn-primary" disabled={pending} onClick={() => save()}>
            {pending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        {GROUPS.map((g) => {
          const list = items.filter((i) => i.group === g);
          return (
            <div key={g} className="rounded-lg border border-line">
              <h3 className="border-b border-line px-3 py-2 text-sm font-semibold">{g}</h3>
              {list.length === 0 && <p className="px-3 py-3 text-sm text-muted">None.</p>}
              <ul className="divide-y divide-line">
                {list.map((i, n) => (
                  <li key={i.key} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={!i.hidden} onChange={(e) => setItems(items.map((x) => (x.key === i.key ? { ...x, hidden: !e.target.checked } : x)))} aria-label={`Show ${i.label}`} />
                    <span className={`min-w-0 flex-1 truncate ${i.hidden ? 'text-muted line-through' : ''}`}>{i.label}</span>
                    {g !== 'Sections' && (
                      <>
                        <button type="button" className="btn-ghost !p-1" disabled={n === 0} onClick={() => move(i.key, -1)} aria-label={`Move ${i.label} up`}>
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button type="button" className="btn-ghost !p-1" disabled={n === list.length - 1} onClick={() => move(i.key, 1)} aria-label={`Move ${i.label} down`}>
                          <ArrowDown className="h-4 w-4" />
                        </button>
                      </>
                    )}
                    {i.extra && (
                      <button type="button" className="btn-ghost !p-1 !text-red-600" onClick={() => remove(i.key)} aria-label={`Remove ${i.label}`}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      {objects.length > 0 && (
        <div className="flex flex-wrap items-end gap-2 border-t border-line pt-4">
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-muted">Add a component for</span>
            <select className="field-input !w-56" value={object} onChange={(e) => setObject(e.target.value)}>
              {objects.map((o) => (
                <option key={o.apiName} value={o.apiName}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-muted">Showing</span>
            <select className="field-input !w-56" value={kind} onChange={(e) => setKind(e.target.value as HomeExtra['kind'])}>
              {KINDS.map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn-secondary" onClick={add} disabled={extras.length >= 12}>
            <Plus className="h-4 w-4" /> Add
          </button>
        </div>
      )}
    </section>
  );
}
