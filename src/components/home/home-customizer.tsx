'use client';

/**
 * Customise a home dashboard: put the components in order of priority, hide the ones not needed, and
 * make or change charts and figures from any object's fields. Saved for the person using it, or by an
 * admin for everyone in the workspace who hasn't arranged their own.
 */
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { ComponentBuilder } from '@/components/dashboard/component-builder';
import { saveHomeLayout } from '@/lib/prefs/actions';
import { isTileView, viewInfo, type DashboardComponent } from '@/lib/dashboard/types';
import type { HomeExtra } from '@/lib/db/schema';

export interface HomeItem {
  key: string;
  label: string;
  group: 'Sections' | 'Number tiles' | 'Charts' | 'Lists';
  hidden: boolean;
  /** Added by the user (older count / latest-records components): can be removed. */
  extra?: boolean;
}

const GROUPS: HomeItem['group'][] = ['Sections', 'Number tiles', 'Charts', 'Lists'];
const keyOf = (c: DashboardComponent) => `c:${c.id}`;
const itemOf = (c: DashboardComponent, hidden = false): HomeItem => ({ key: keyOf(c), label: c.title, group: isTileView(c.view) ? 'Number tiles' : 'Charts', hidden });

export function HomeCustomizer({
  app,
  home,
  items: initial,
  extras: initialExtras,
  components: initialComponents,
  objects,
  editId,
  canEveryone,
  everyoneSet,
}: {
  app: string;
  home: string;
  items: HomeItem[];
  extras: HomeExtra[];
  components: DashboardComponent[];
  objects: { apiName: string; label: string }[];
  /** Open this component in the builder straight away. */
  editId?: string;
  /** May save the dashboard for everyone (admins). */
  canEveryone: boolean;
  /** An admin has set this dashboard for everyone. */
  everyoneSet: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [extras, setExtras] = useState(initialExtras);
  const [components, setComponents] = useState(initialComponents);
  const [editing, setEditing] = useState<DashboardComponent | null>(() => initialComponents.find((c) => c.id === editId) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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
  const remove = (key: string) => {
    setItems(items.filter((i) => i.key !== key));
    setExtras(extras.filter((x) => `x:${x.id}` !== key));
    setComponents(components.filter((c) => keyOf(c) !== key));
  };
  const applyComponent = (c: DashboardComponent) => {
    const known = components.some((x) => x.id === c.id);
    setComponents(known ? components.map((x) => (x.id === c.id ? c : x)) : [...components, c]);
    const was = items.find((i) => i.key === keyOf(c));
    const next = itemOf(c, was?.hidden);
    // A changed component keeps its place; one that moves between tiles and charts goes last there.
    if (!was) setItems([...items, next]);
    else if (was.group === next.group) setItems(items.map((i) => (i.key === next.key ? next : i)));
    else setItems([...items.filter((i) => i.key !== next.key), next]);
    setEditing(null);
  };
  const newComponent = (): DashboardComponent => ({ id: `c${Date.now().toString(36)}`, title: '', object: objects[0]?.apiName ?? '', view: 'bar', measure: { op: 'count' }, filters: [], scope: 'all' });

  const save = (opts: { reset?: boolean; everyone?: boolean } = {}) =>
    start(async () => {
      setError(null);
      setNotice(null);
      const layout = opts.reset ? null : { order: items.map((i) => i.key), hidden: items.filter((i) => i.hidden).map((i) => i.key), extra: extras, components };
      const r = await saveHomeLayout(app, layout, { everyone: opts.everyone });
      if (!r.ok) return setError(r.error);
      if (opts.everyone) {
        setNotice(opts.reset ? 'Everyone without their own arrangement now sees the standard dashboard.' : 'Saved for everyone who hasn’t arranged their own dashboard.');
        router.refresh();
        return;
      }
      router.push(home);
      router.refresh();
    });

  return (
    <section className="card space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Customise this dashboard</h2>
          <p className="text-sm text-muted">Put what matters most first, untick what you don’t need, and edit or add charts and figures. Saving changes only your own dashboard.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" disabled={pending} onClick={() => save({ reset: true })} title={everyoneSet ? 'Back to the dashboard your admin set for everyone' : 'Back to the standard dashboard'}>
            Reset
          </button>
          <button type="button" className="btn-secondary" disabled={pending} onClick={() => router.push(home)}>
            Cancel
          </button>
          {canEveryone && (
            <button type="button" className="btn-secondary" disabled={pending} onClick={() => save({ everyone: true })} title="Everyone who hasn’t arranged their own dashboard sees this one">
              Save for everyone
            </button>
          )}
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
      {notice && (
        <p role="status" className="text-sm text-emerald-700">
          {notice}
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {GROUPS.map((g) => {
          const list = items.filter((i) => i.group === g);
          return (
            <div key={g} className="rounded-lg border border-line">
              <h3 className="border-b border-line px-3 py-2 text-sm font-semibold">{g}</h3>
              {list.length === 0 && <p className="px-3 py-3 text-sm text-muted">None.</p>}
              <ul className="divide-y divide-line">
                {list.map((i, n) => {
                  const comp = components.find((c) => keyOf(c) === i.key);
                  return (
                    <li key={i.key} className="flex items-center gap-1.5 px-3 py-1.5 text-sm">
                      <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={!i.hidden} onChange={(e) => setItems(items.map((x) => (x.key === i.key ? { ...x, hidden: !e.target.checked } : x)))} aria-label={`Show ${i.label}`} />
                      <span className={`min-w-0 flex-1 truncate ${i.hidden ? 'text-muted line-through' : ''}`} title={comp ? `${i.label} · ${viewInfo(comp.view).label}` : i.label}>
                        {i.label}
                      </span>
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
                      {comp && (
                        <button type="button" className="btn-ghost !p-1" onClick={() => setEditing(comp)} aria-label={`Edit ${i.label}`}>
                          <Pencil className="h-4 w-4" />
                        </button>
                      )}
                      {(i.extra || comp) && (
                        <button type="button" className="btn-ghost !p-1 !text-red-600" onClick={() => remove(i.key)} aria-label={`Remove ${i.label}`}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <button type="button" className="btn-secondary" onClick={() => setEditing(newComponent())} disabled={!objects.length || components.length >= 24}>
          <Plus className="h-4 w-4" /> New component
        </button>
        <p className="text-xs text-muted">Pick the records and a figure (a count or a total), then show it as a number, meter, bar, line, donut, summary table or matrix.</p>
        {canEveryone && everyoneSet && (
          <button type="button" className="ml-auto text-xs text-el hover:underline" disabled={pending} onClick={() => save({ reset: true, everyone: true })}>
            Put everyone back to the standard dashboard
          </button>
        )}
      </div>

      {editing && <ComponentBuilder objects={objects} initial={editing} onApply={applyComponent} onCancel={() => setEditing(null)} />}
    </section>
  );
}
