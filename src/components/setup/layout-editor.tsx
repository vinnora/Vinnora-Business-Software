'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Lock, Plus, Search, Trash2, X } from 'lucide-react';
import type { LayoutDefinition, LayoutSection, LayoutWidget } from '@/lib/db/schema';
import { objectWidgets, WIDGET_INFO, widgetsOf } from '@/lib/layout-widgets';
import { saveObjectLayout } from '@/lib/setup/actions';

export interface LayoutField {
  apiName: string;
  label: string;
  type: string;
  required: boolean;
  computed: boolean;
  system: boolean;
}

export interface LinkOption {
  /** Link field on this object. */
  field: string;
  label: string;
  /** Fields of the record it points to. */
  fields: { apiName: string; label: string }[];
}

export interface RelatedOption {
  object: string;
  field: string;
  label: string;
  fields: { apiName: string; label: string }[];
}

let uid = 0;
const newId = () => `s${Date.now().toString(36)}${uid++}`;

/**
 * Edits the object's page layout in place on a record page: the record's own values show under each
 * field so the page reads as it will look. Saving applies to every record of the object.
 */
export function LayoutEditor({
  objectApi,
  objectLabel,
  doneHref,
  initial,
  fields,
  related,
  links = [],
  previews = {},
}: {
  objectApi: string;
  objectLabel: string;
  /** The record page to return to, out of edit mode. */
  doneHref: string;
  initial: LayoutDefinition;
  fields: LayoutField[];
  related: RelatedOption[];
  /** Link fields, for linked-record widgets. */
  links?: LinkOption[];
  /** The current record's value per field, already rendered. */
  previews?: Record<string, React.ReactNode>;
}) {
  const router = useRouter();
  const [sections, setSections] = useState<LayoutSection[]>(() => structuredClone(initial.sections));
  const [highlights, setHighlights] = useState<string[]>(initial.highlights || []);
  const [readOnly, setReadOnly] = useState<string[]>(initial.readOnly || []);
  const [required, setRequired] = useState<string[]>(initial.required || []);
  const [rels, setRels] = useState(initial.relatedLists || []);
  const [widgets, setWidgets] = useState<LayoutWidget[]>(() => structuredClone(widgetsOf(initial, objectApi)));
  const [q, setQ] = useState('');
  const [dragging, setDragging] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const byApi = useMemo(() => Object.fromEntries(fields.map((f) => [f.apiName, f])), [fields]);

  const placed = new Set(sections.flatMap((s) => s.fields.flat()));
  const palette = fields.filter((f) => !placed.has(f.apiName) && (!q || f.label.toLowerCase().includes(q.toLowerCase())));
  const touch = () => setSaved(false);

  /** Move a field to section/column/index (removing it from wherever it was). */
  const place = (api: string, si: number, ci: number, index?: number) => {
    touch();
    setSections((prev) => {
      const next = prev.map((s) => ({ ...s, fields: s.fields.map((c) => c.filter((x) => x !== api)) }));
      const col = next[si].fields[ci];
      col.splice(index === undefined ? col.length : Math.min(index, col.length), 0, api);
      return next;
    });
  };
  const unplace = (api: string) => {
    touch();
    setSections((prev) => prev.map((s) => ({ ...s, fields: s.fields.map((c) => c.filter((x) => x !== api)) })));
  };
  const updateSection = (si: number, patch: Partial<LayoutSection>) => {
    touch();
    setSections((prev) => prev.map((s, i) => (i === si ? { ...s, ...patch } : s)));
  };
  const setColumns = (si: number, cols: 1 | 2) => {
    const s = sections[si];
    const fieldsFlat = s.fields.flat();
    updateSection(si, { columns: cols, fields: cols === 1 ? [fieldsFlat] : [fieldsFlat.filter((_, i) => i % 2 === 0), fieldsFlat.filter((_, i) => i % 2 === 1)] });
  };
  const moveSection = (si: number, d: number) => {
    touch();
    setSections((prev) => {
      const next = [...prev];
      const [x] = next.splice(si, 1);
      next.splice(si + d, 0, x);
      return next;
    });
  };
  const toggle = (list: string[], setList: (v: string[]) => void, api: string) => {
    touch();
    setList(list.includes(api) ? list.filter((x) => x !== api) : [...list, api]);
  };

  const save = () =>
    start(async () => {
      setError(null);
      const r = await saveObjectLayout(objectApi, { sections, highlights, readOnly, required, relatedLists: rels, widgets });
      if (!r.ok) return setError(r.error);
      setSaved(true);
      router.replace(doneHref);
      router.refresh();
    });

  const onDrop = (e: React.DragEvent, si: number, ci: number, index?: number) => {
    e.preventDefault();
    e.stopPropagation();
    const api = e.dataTransfer.getData('text/plain');
    if (api && byApi[api]) place(api, si, ci, index);
    setDragging(null);
  };

  const chip = (api: string, si: number, ci: number, idx: number) => {
    const f = byApi[api];
    if (!f) return null;
    const mustStay = f.required && !f.computed && !f.system;
    return (
      <li
        key={api}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', api);
          setDragging(api);
        }}
        onDragEnd={() => setDragging(null)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => onDrop(e, si, ci, idx)}
        className={`group flex items-center gap-2 rounded-md border bg-white px-2 py-1.5 text-sm ${dragging === api ? 'opacity-40' : ''} ${f.required || required.includes(api) ? 'border-l-4 border-l-red-400 border-line' : 'border-line'}`}
      >
        <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-gray-400" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs text-muted">
            {f.label}
            {(f.computed || f.system) && <Lock className="ml-1 inline h-3 w-3 text-gray-400" aria-label="Read only" />}
          </span>
          <span className="block truncate">{previews[api] ?? <span className="text-gray-300">—</span>}</span>
        </span>
        {!f.computed && !f.system && (
          <>
            <label className="hidden items-center gap-1 text-[11px] text-muted group-hover:flex" title="Read only on this layout">
              <input type="checkbox" checked={readOnly.includes(api)} disabled={f.required} onChange={() => toggle(readOnly, setReadOnly, api)} /> RO
            </label>
            <label className="hidden items-center gap-1 text-[11px] text-muted group-hover:flex" title="Required on this layout">
              <input type="checkbox" checked={f.required || required.includes(api)} disabled={f.required} onChange={() => toggle(required, setRequired, api)} /> Req
            </label>
          </>
        )}
        <button type="button" disabled={mustStay} onClick={() => unplace(api)} className="text-gray-400 hover:text-red-600 disabled:opacity-30" aria-label={`Remove ${f.label}`} title={mustStay ? 'Required fields stay on the layout' : 'Remove'}>
          <X className="h-4 w-4" />
        </button>
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <div className="sticky top-[calc(var(--shell-h,0px)+0.5rem)] z-20 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-el-tint px-4 py-2.5 shadow-sm">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-el-dark">Editing the {objectLabel.toLowerCase()} page</p>
          <p className="text-xs text-muted">Drag fields to arrange them. Changes apply to every {objectLabel.toLowerCase()}, for everyone.</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {saved && <span className="text-sm text-emerald-700">Saved</span>}
          <Link href={doneHref} className="btn-secondary">
            Cancel
          </Link>
          <button className="btn-primary" onClick={save} disabled={pending}>
            {pending ? 'Saving…' : 'Save page'}
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="grid gap-4 xl:grid-cols-[16rem_minmax(0,1fr)]">
        {/* Palette */}
        <aside className="card h-fit p-3">
          <h3 className="mb-2 text-sm font-semibold">Fields not on the layout</h3>
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input className="field-input !py-1.5 pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a field" aria-label="Find a field" />
          </div>
          <ul className="max-h-[60vh] space-y-1 overflow-y-auto" onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), unplace(e.dataTransfer.getData('text/plain')))}>
            {palette.length === 0 && <li className="py-2 text-xs text-muted">Every field is on the layout.</li>}
            {palette.map((f) => (
              <li
                key={f.apiName}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', f.apiName);
                  setDragging(f.apiName);
                }}
                onDragEnd={() => setDragging(null)}
                className="flex items-center gap-2 rounded-md border border-dashed border-line bg-gray-50 px-2 py-1.5 text-sm"
              >
                <GripVertical className="h-4 w-4 cursor-grab text-gray-400" />
                <span className="min-w-0 flex-1 truncate">{f.label}</span>
                <button type="button" className="text-el" onClick={() => place(f.apiName, 0, 0)} aria-label={`Add ${f.label}`} title="Add to the first section">
                  <Plus className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-muted">Drag fields into a section, or drop them here to remove. Red edge = required.</p>
        </aside>

        {/* Canvas */}
        <div className="space-y-4">
          {sections.map((s, si) => (
            <section key={s.id} className="card">
              <div className="flex flex-wrap items-center gap-2 border-b border-line bg-gray-50 px-3 py-2">
                <input className="field-input !w-64 !py-1 font-semibold" value={s.label} onChange={(e) => updateSection(si, { label: e.target.value })} aria-label="Section name" />
                <select className="field-input !w-32 !py-1" value={s.columns} onChange={(e) => setColumns(si, Number(e.target.value) as 1 | 2)} aria-label="Columns">
                  <option value={1}>1 column</option>
                  <option value={2}>2 columns</option>
                </select>
                <div className="ml-auto flex gap-1">
                  <button type="button" className="btn-ghost !p-1.5" disabled={si === 0} onClick={() => moveSection(si, -1)} aria-label="Move section up">
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button type="button" className="btn-ghost !p-1.5" disabled={si === sections.length - 1} onClick={() => moveSection(si, 1)} aria-label="Move section down">
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="btn-ghost !p-1.5 !text-red-600"
                    disabled={s.fields.flat().some((f) => byApi[f]?.required && !byApi[f]?.computed && !byApi[f]?.system)}
                    onClick={() => (touch(), setSections(sections.filter((_, i) => i !== si)))}
                    aria-label="Delete section"
                    title="Delete section (move required fields out first)"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className={`grid gap-3 p-3 ${s.columns === 2 ? 'md:grid-cols-2' : ''}`}>
                {s.fields.map((col, ci) => (
                  <ul key={ci} onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(e, si, ci)} className={`min-h-16 space-y-1.5 rounded-md p-1.5 ${dragging ? 'bg-el-tint/50 outline-2 outline-dashed outline-el/30' : ''}`}>
                    {col.map((api, idx) => chip(api, si, ci, idx))}
                    {col.length === 0 && <li className="py-4 text-center text-xs text-muted">Drop fields here</li>}
                  </ul>
                ))}
              </div>
            </section>
          ))}
          <button type="button" className="btn-secondary" onClick={() => (touch(), setSections([...sections, { id: newId(), label: 'New Section', columns: 2, fields: [[], []] }]))}>
            <Plus className="h-4 w-4" /> Add Section
          </button>

          <WidgetsPanel widgets={widgets} links={links} extra={objectWidgets(objectApi)} onChange={(w) => (touch(), setWidgets(w))} />

          {/* Highlights */}
          <section className="card p-4">
            <h3 className="font-semibold">Header highlights</h3>
            <p className="mb-2 text-xs text-muted">Up to 6 key fields shown at the top of the record page.</p>
            <div className="flex flex-wrap gap-2">
              {highlights.map((h) => (
                <span key={h} className="inline-flex items-center gap-1 rounded-full bg-el-tint px-2.5 py-1 text-xs text-el-dark">
                  {byApi[h]?.label || h}
                  <button type="button" onClick={() => (touch(), setHighlights(highlights.filter((x) => x !== h)))} aria-label={`Remove ${h}`}>
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              {highlights.length < 6 && (
                <select className="field-input !w-56 !py-1" value="" onChange={(e) => e.target.value && (touch(), setHighlights([...highlights, e.target.value]))} aria-label="Add highlight">
                  <option value="">+ Add a field…</option>
                  {fields
                    .filter((f) => !highlights.includes(f.apiName) && f.apiName !== 'name')
                    .map((f) => (
                      <option key={f.apiName} value={f.apiName}>
                        {f.label}
                      </option>
                    ))}
                </select>
              )}
            </div>
          </section>

          {/* Related lists */}
          <section className="card p-4">
            <h3 className="font-semibold">Related lists</h3>
            <p className="mb-2 text-xs text-muted">Child records shown on the right of the record page.</p>
            {related.length === 0 && <p className="text-sm text-muted">No other object links to this one yet.</p>}
            <ul className="space-y-2">
              {rels.map((r, i) => {
                const opt = related.find((o) => o.object === r.object && o.field === r.field);
                return (
                  <li key={`${r.object}.${r.field}`} className="rounded-md border border-line p-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{opt?.label || `${r.object} (${r.field})`}</span>
                      <div className="ml-auto flex gap-1">
                        <button type="button" className="btn-ghost !p-1" disabled={i === 0} onClick={() => (touch(), setRels(swap(rels, i, i - 1)))} aria-label="Move up">
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button type="button" className="btn-ghost !p-1" disabled={i === rels.length - 1} onClick={() => (touch(), setRels(swap(rels, i, i + 1)))} aria-label="Move down">
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button type="button" className="btn-ghost !p-1 !text-red-600" onClick={() => (touch(), setRels(rels.filter((_, j) => j !== i)))} aria-label="Remove related list">
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                    {opt && (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-muted">Columns:</span>
                        {r.columns.map((c) => (
                          <span key={c} className="inline-flex items-center gap-1 rounded bg-gray-100 px-1.5 py-0.5">
                            {opt.fields.find((f) => f.apiName === c)?.label || c}
                            <button type="button" onClick={() => (touch(), setRels(rels.map((x, j) => (j === i ? { ...x, columns: x.columns.filter((y) => y !== c) } : x))))} aria-label={`Remove column ${c}`}>
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                        {r.columns.length < 4 && (
                          <select
                            className="rounded border border-line px-1 py-0.5"
                            value=""
                            onChange={(e) => e.target.value && (touch(), setRels(rels.map((x, j) => (j === i ? { ...x, columns: [...x.columns, e.target.value] } : x))))}
                            aria-label="Add column"
                          >
                            <option value="">+ column</option>
                            {opt.fields
                              .filter((f) => !r.columns.includes(f.apiName))
                              .map((f) => (
                                <option key={f.apiName} value={f.apiName}>
                                  {f.label}
                                </option>
                              ))}
                          </select>
                        )}
                        {!r.columns.length && <span className="text-muted">(automatic)</span>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {related.some((o) => !rels.some((r) => r.object === o.object && r.field === o.field)) && (
              <select
                className="field-input mt-2 !w-72"
                value=""
                onChange={(e) => {
                  const o = related.find((x) => `${x.object}.${x.field}` === e.target.value);
                  if (!o) return;
                  touch();
                  setRels([...rels, { object: o.object, field: o.field, columns: [] }]);
                }}
                aria-label="Add related list"
              >
                <option value="">+ Add a related list…</option>
                {related
                  .filter((o) => !rels.some((r) => r.object === o.object && r.field === o.field))
                  .map((o) => (
                    <option key={`${o.object}.${o.field}`} value={`${o.object}.${o.field}`}>
                      {o.label}
                    </option>
                  ))}
              </select>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/**
 * Blocks of the record page besides fields: add, remove, reorder and move between the main and side
 * columns. Built-in blocks can be on the page once; a linked-record card once per Link field.
 */
function WidgetsPanel({ widgets, links, extra, onChange }: { widgets: LayoutWidget[]; links: LinkOption[]; extra: LayoutWidget['type'][]; onChange: (w: LayoutWidget[]) => void }) {
  const update = (i: number, patch: Partial<LayoutWidget>) => onChange(widgets.map((w, j) => (j === i ? ({ ...w, ...patch } as LayoutWidget) : w)));
  const has = (type: LayoutWidget['type']) => widgets.some((w) => w.type === type);
  const freeLinks = links.filter((l) => !widgets.some((w) => w.type === 'relatedRecord' && w.field === l.field));
  const add = (value: string) => {
    const id = newId();
    if (value === 'path' || value === 'appPanels') return onChange([{ id, type: value, column: 'top' }, ...widgets]);
    if (value === 'activity') return onChange([...widgets, { id, type: 'activity', column: 'side' }]);
    if (value === 'routeMap') {
      // On the side, above Activity when it is there.
      const at = widgets.findIndex((w) => w.type === 'activity' && w.column === 'side');
      const w: LayoutWidget = { id, type: 'routeMap', column: 'side' };
      return onChange(at >= 0 ? [...widgets.slice(0, at), w, ...widgets.slice(at)] : [...widgets, w]);
    }
    if (value === 'text') return onChange([...widgets, { id, type: 'text', column: 'main', title: 'Note', body: '' }]);
    if (value.startsWith('rel:')) {
      const l = links.find((x) => x.field === value.slice(4));
      if (l) onChange([...widgets, { id, type: 'relatedRecord', column: 'side', field: l.field, fields: l.fields.filter((f) => f.apiName !== 'name').slice(0, 4).map((f) => f.apiName) }]);
    }
  };
  const addable = [
    ...(['path', 'appPanels', 'activity'] as const).filter((t) => !has(t)).map((t) => ({ value: t, label: WIDGET_INFO[t].label })),
    ...extra.filter((t) => !has(t)).map((t) => ({ value: t, label: WIDGET_INFO[t].label })),
    { value: 'text', label: WIDGET_INFO.text.label },
    ...freeLinks.map((l) => ({ value: `rel:${l.field}`, label: `Linked record: ${l.label}` })),
  ];
  return (
    <section className="card p-4">
      <h3 className="font-semibold">Widgets</h3>
      <p className="mb-2 text-xs text-muted">Blocks on the page besides the fields. Top blocks sit above the details; Main goes under the fields; Side goes above the related lists.</p>
      {widgets.length === 0 && <p className="text-sm text-muted">No widgets: the page shows only fields and related lists.</p>}
      <ul className="space-y-2">
        {widgets.map((w, i) => {
          const link = w.type === 'relatedRecord' ? links.find((l) => l.field === w.field) : undefined;
          return (
            <li key={w.id} className="rounded-md border border-line p-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{w.type === 'relatedRecord' ? `Linked record: ${link?.label ?? w.field}` : WIDGET_INFO[w.type].label}</span>
                <span className="hidden text-xs text-muted md:inline">{WIDGET_INFO[w.type].hint}</span>
                <div className="ml-auto flex items-center gap-1">
                  {w.column !== 'top' && (
                    <select className="rounded border border-line px-1 py-0.5 text-xs" value={w.column} onChange={(e) => update(i, { column: e.target.value as 'main' | 'side' })} aria-label="Column">
                      <option value="main">Main</option>
                      <option value="side">Side</option>
                    </select>
                  )}
                  {w.column === 'top' && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">Top</span>}
                  <button type="button" className="btn-ghost !p-1" disabled={i === 0} onClick={() => onChange(swap(widgets, i, i - 1))} aria-label="Move up">
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button type="button" className="btn-ghost !p-1" disabled={i === widgets.length - 1} onClick={() => onChange(swap(widgets, i, i + 1))} aria-label="Move down">
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button type="button" className="btn-ghost !p-1 !text-red-600" onClick={() => onChange(widgets.filter((_, j) => j !== i))} aria-label="Remove widget">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {w.type === 'text' && (
                <div className="mt-2 space-y-1.5">
                  <input className="field-input !py-1" value={w.title} onChange={(e) => update(i, { title: e.target.value })} placeholder="Title" aria-label="Title" />
                  <textarea className="field-input" rows={3} value={w.body} onChange={(e) => update(i, { body: e.target.value })} placeholder="Text shown on every record (empty notes are dropped)" aria-label="Text" />
                </div>
              )}
              {w.type === 'relatedRecord' && link && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                  <input className="rounded border border-line px-1.5 py-0.5" value={w.title ?? ''} onChange={(e) => update(i, { title: e.target.value })} placeholder={`Title (default: ${link.label})`} aria-label="Title" />
                  <span className="text-muted">Fields:</span>
                  {w.fields.map((c) => (
                    <span key={c} className="inline-flex items-center gap-1 rounded bg-gray-100 px-1.5 py-0.5">
                      {link.fields.find((f) => f.apiName === c)?.label || c}
                      <button type="button" onClick={() => update(i, { fields: w.fields.filter((y) => y !== c) })} aria-label={`Remove ${c}`}>
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  {w.fields.length < 8 && (
                    <select className="rounded border border-line px-1 py-0.5" value="" onChange={(e) => e.target.value && update(i, { fields: [...w.fields, e.target.value] })} aria-label="Add field">
                      <option value="">+ field</option>
                      {link.fields
                        .filter((f) => !w.fields.includes(f.apiName))
                        .map((f) => (
                          <option key={f.apiName} value={f.apiName}>
                            {f.label}
                          </option>
                        ))}
                    </select>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {addable.length > 0 && (
        <select className="field-input mt-2 !w-80" value="" onChange={(e) => e.target.value && add(e.target.value)} aria-label="Add widget">
          <option value="">+ Add a widget…</option>
          {addable.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </section>
  );
}

function swap<T>(arr: T[], a: number, b: number): T[] {
  const next = [...arr];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}
