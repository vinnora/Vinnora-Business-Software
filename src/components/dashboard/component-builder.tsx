'use client';

/**
 * Make or change a dashboard component: which records, what to measure, how to group them, and how
 * to show the result. The preview on the right is worked out from the real records as you choose.
 */
import { useEffect, useRef, useState } from 'react';
import { ChartBarBig, ChartLine, ChartPie, Gauge, Grid3x3, Hash, Plus, Table2, Trash2, X } from 'lucide-react';
import { fieldsForComponent, previewComponent } from '@/lib/dashboard/actions';
import type { ComponentResult } from '@/lib/dashboard/engine';
import { canGroupBy, MAX_FILTERS, PERIODS, VIEWS, viewInfo, type ComponentView, type DashboardComponent, type DateBucket } from '@/lib/dashboard/types';
import type { FilterCondition } from '@/lib/db/schema';
import { AGG_OPS, DATE_BUCKETS, type ReportField } from '@/lib/reports/types';
import { ComponentCard } from './component-card';

const VIEW_ICONS: Record<ComponentView, typeof Hash> = { number: Hash, meter: Gauge, bar: ChartBarBig, line: ChartLine, donut: ChartPie, table: Table2, matrix: Grid3x3 };
const FILTER_OPS: { v: FilterCondition['operator']; l: string; noValue?: boolean }[] = [
  { v: 'equals', l: 'is' },
  { v: 'notEquals', l: 'is not' },
  { v: 'contains', l: 'contains' },
  { v: 'greaterThan', l: 'is more than' },
  { v: 'lessThan', l: 'is less than' },
  { v: 'isBlank', l: 'is empty', noValue: true },
  { v: 'isNotBlank', l: 'is not empty', noValue: true },
];

export function ComponentBuilder({
  objects,
  initial,
  onApply,
  onCancel,
}: {
  objects: { apiName: string; label: string }[];
  initial: DashboardComponent;
  onApply: (c: DashboardComponent) => void;
  onCancel: () => void;
}) {
  const [c, setC] = useState<DashboardComponent>(initial);
  const [fields, setFields] = useState<ReportField[]>([]);
  const [preview, setPreview] = useState<{ component: DashboardComponent; result: ComponentResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [titleTouched, setTitleTouched] = useState(initial.title !== '');
  const run = useRef(0);
  const set = (patch: Partial<DashboardComponent>) => setC((x) => ({ ...x, ...patch }));

  // The object's fields, when the object changes.
  useEffect(() => {
    let live = true;
    fieldsForComponent(c.object).then((r) => {
      if (!live) return;
      if (r.ok) setFields(r.fields);
      else setError(r.error);
    });
    return () => {
      live = false;
    };
  }, [c.object]);

  // The preview, a moment after each change.
  useEffect(() => {
    const n = ++run.current;
    const t = setTimeout(async () => {
      setBusy(true);
      const r = await previewComponent(c);
      if (n !== run.current) return;
      setBusy(false);
      if (r.ok) {
        setPreview(r);
        setError(null);
      } else setError(r.error);
    }, 350);
    return () => clearTimeout(t);
  }, [c]);

  // A title that says what it shows, until the user writes their own.
  const fieldLabel = (api?: string) => fields.find((f) => f.apiName === api)?.label ?? '';
  const objectLabel = objects.find((o) => o.apiName === c.object)?.label ?? c.object;
  const what = c.measure.op === 'count' ? objectLabel : `${AGG_OPS.find((o) => o.v === c.measure.op)?.l} of ${fieldLabel(c.measure.field).toLowerCase() || '…'}`;
  const by = c.groupBy ? ` by ${fieldLabel(c.groupBy.field).toLowerCase()}` : '';
  const title = titleTouched ? c.title : `${what}${by}`.slice(0, 80);

  const numeric = fields.filter((f) => f.numericKind);
  const groupable = fields.filter(canGroupBy);
  const dates = fields.filter((f) => f.isDate);
  const need = viewInfo(c.view).group;
  const groupChoices = need === 'date' ? dates : groupable;
  const gField = fields.find((f) => f.apiName === c.groupBy?.field);

  const apply = async () => {
    setBusy(true);
    const r = await previewComponent({ ...c, title });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onApply(r.component);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="Dashboard component">
      <div className="card w-full max-w-5xl">
        <div className="flex items-center gap-2 border-b border-line px-5 py-3">
          <h2 className="font-semibold">{initial.title ? 'Edit component' : 'New component'}</h2>
          <button type="button" className="btn-ghost ml-auto !p-1.5" onClick={onCancel} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="space-y-4">
            <Field label="Title">
              <input
                className="field-input"
                value={title}
                maxLength={80}
                onChange={(e) => {
                  setTitleTouched(true);
                  set({ title: e.target.value });
                }}
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Records from">
                <select className="field-input" value={c.object} onChange={(e) => set({ object: e.target.value, measure: { op: 'count' }, groupBy: undefined, groupBy2: undefined, filters: [], period: undefined })}>
                  {objects.map((o) => (
                    <option key={o.apiName} value={o.apiName}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Measure">
                <div className="flex gap-2">
                  <select
                    className="field-input !w-auto"
                    value={c.measure.op}
                    onChange={(e) => {
                      const op = e.target.value as DashboardComponent['measure']['op'];
                      set({ measure: op === 'count' ? { op } : { op, field: c.measure.field ?? numeric[0]?.apiName } });
                    }}
                  >
                    {AGG_OPS.filter((o) => o.v === 'count' || numeric.length).map((o) => (
                      <option key={o.v} value={o.v}>
                        {o.l}
                      </option>
                    ))}
                  </select>
                  {c.measure.op !== 'count' && (
                    <select className="field-input min-w-0 flex-1" value={c.measure.field ?? ''} onChange={(e) => set({ measure: { ...c.measure, field: e.target.value } })} aria-label="Field to add up">
                      {numeric.map((f) => (
                        <option key={f.apiName} value={f.apiName}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </Field>
            </div>

            <Field label="Show as">
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                {VIEWS.map((v) => {
                  const Icon = VIEW_ICONS[v.v];
                  const on = c.view === v.v;
                  return (
                    <button
                      key={v.v}
                      type="button"
                      title={v.hint}
                      aria-pressed={on}
                      onClick={() => {
                        const want = v.group;
                        const patch: Partial<DashboardComponent> = { view: v.v };
                        if (want === 'date' && !dates.some((d) => d.apiName === c.groupBy?.field)) patch.groupBy = dates[0] ? { field: dates.find((d) => d.apiName === 'createdAt')?.apiName ?? dates[0].apiName, dateBucket: 'month' } : undefined;
                        if ((want === 'one' || want === 'two') && !c.groupBy) patch.groupBy = groupable.find((f) => f.type === 'picklist') ? { field: groupable.find((f) => f.type === 'picklist')!.apiName } : undefined;
                        if (want === 'two' && !c.groupBy2) {
                          const other = groupable.find((f) => f.type === 'picklist' && f.apiName !== (patch.groupBy ?? c.groupBy)?.field);
                          patch.groupBy2 = other ? { field: other.apiName } : undefined;
                        }
                        set(patch);
                      }}
                      className={`flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[11px] leading-tight ${on ? 'border-el bg-el-tint font-medium text-el-dark' : 'border-line hover:bg-gray-50'}`}
                    >
                      <Icon className="h-5 w-5" />
                      {v.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-xs text-muted">{viewInfo(c.view).hint}</p>
            </Field>

            {need !== 'none' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={need === 'two' ? 'Rows' : need === 'date' ? 'Over time, by' : 'Group by'}>
                  <div className="flex gap-2">
                    <select className="field-input min-w-0 flex-1" value={c.groupBy?.field ?? ''} onChange={(e) => {
                      const f = fields.find((x) => x.apiName === e.target.value);
                      set({ groupBy: f ? (f.isDate ? { field: f.apiName, dateBucket: c.groupBy?.dateBucket ?? 'month' } : { field: f.apiName }) : undefined });
                    }}>
                      <option value="">Choose a field…</option>
                      {groupChoices.map((f) => (
                        <option key={f.apiName} value={f.apiName}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                    {gField?.isDate && (
                      <select className="field-input !w-auto" value={c.groupBy?.dateBucket ?? 'month'} onChange={(e) => set({ groupBy: { field: gField.apiName, dateBucket: e.target.value as DateBucket } })} aria-label="Date grouping">
                        {DATE_BUCKETS.map((b) => (
                          <option key={b.v} value={b.v}>
                            {b.l}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </Field>
                {need === 'two' && (
                  <Field label="Columns">
                    <select className="field-input" value={c.groupBy2?.field ?? ''} onChange={(e) => {
                      const f = fields.find((x) => x.apiName === e.target.value);
                      set({ groupBy2: f ? (f.isDate ? { field: f.apiName, dateBucket: 'month' } : { field: f.apiName }) : undefined });
                    }}>
                      <option value="">Choose a field…</option>
                      {groupable.filter((f) => f.apiName !== c.groupBy?.field).map((f) => (
                        <option key={f.apiName} value={f.apiName}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </div>
            )}

            {c.view === 'meter' && (
              <Field label="Target">
                <input type="number" min={0} inputMode="decimal" className="field-input" value={c.target ?? ''} placeholder="e.g. 500000" onChange={(e) => set({ target: e.target.value ? Number(e.target.value) : undefined })} />
              </Field>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Period">
                <div className="flex gap-2">
                  <select
                    className="field-input min-w-0 flex-1"
                    value={c.period?.range ?? 'all'}
                    onChange={(e) => {
                      const range = e.target.value as NonNullable<DashboardComponent['period']>['range'];
                      const field = c.period?.field ?? (dates.find((d) => d.apiName !== 'updatedAt' && d.apiName !== 'createdAt') ?? dates[0])?.apiName;
                      set({ period: range === 'all' || !field ? undefined : { field, range } });
                    }}
                  >
                    {PERIODS.map((p) => (
                      <option key={p.v} value={p.v}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  {c.period && (
                    <select className="field-input min-w-0 flex-1" value={c.period.field} onChange={(e) => set({ period: { ...c.period!, field: e.target.value } })} aria-label="Date the period is on">
                      {dates.map((d) => (
                        <option key={d.apiName} value={d.apiName}>
                          by {d.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </Field>
              <Field label="Whose records">
                <select className="field-input" value={c.scope} onChange={(e) => set({ scope: e.target.value === 'mine' ? 'mine' : 'all' })}>
                  <option value="all">All I can see</option>
                  <option value="mine">Only mine</option>
                </select>
              </Field>
            </div>

            <Field label="Only records where">
              <div className="space-y-2">
                {c.filters.length === 0 && <p className="text-xs text-muted">All records. Add a condition to narrow them down.</p>}
                {c.filters.map((fl, i) => {
                  const f = fields.find((x) => x.apiName === fl.field);
                  const op = FILTER_OPS.find((o) => o.v === fl.operator);
                  const upd = (patch: Partial<FilterCondition>) => set({ filters: c.filters.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                  return (
                    <div key={i} className="flex flex-wrap gap-2">
                      <select className="field-input !w-40" value={fl.field} onChange={(e) => upd({ field: e.target.value, value: '' })} aria-label="Field">
                        {fields.filter((x) => canGroupBy(x) || x.numericKind).map((x) => (
                          <option key={x.apiName} value={x.apiName}>
                            {x.label}
                          </option>
                        ))}
                      </select>
                      <select className="field-input !w-32" value={fl.operator} onChange={(e) => upd({ operator: e.target.value as FilterCondition['operator'] })} aria-label="Condition">
                        {FILTER_OPS.map((o) => (
                          <option key={o.v} value={o.v}>
                            {o.l}
                          </option>
                        ))}
                      </select>
                      {!op?.noValue &&
                        (f?.values?.length ? (
                          <select className="field-input min-w-0 flex-1" value={fl.value ?? ''} onChange={(e) => upd({ value: e.target.value })} aria-label="Value">
                            <option value="">Choose…</option>
                            {f.values.map((v) => (
                              <option key={v} value={v}>
                                {v}
                              </option>
                            ))}
                          </select>
                        ) : f?.type === 'checkbox' ? (
                          <select className="field-input min-w-0 flex-1" value={fl.value ?? ''} onChange={(e) => upd({ value: e.target.value })} aria-label="Value">
                            <option value="true">Yes</option>
                            <option value="false">No</option>
                          </select>
                        ) : (
                          <input className="field-input min-w-0 flex-1" type={f?.isDate ? 'date' : f?.numericKind ? 'number' : 'text'} value={fl.value ?? ''} onChange={(e) => upd({ value: e.target.value })} aria-label="Value" />
                        ))}
                      <button type="button" className="btn-ghost !p-1.5 !text-red-600" onClick={() => set({ filters: c.filters.filter((_, j) => j !== i) })} aria-label="Remove condition">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
                {c.filters.length < MAX_FILTERS && fields.length > 0 && (
                  <button
                    type="button"
                    className="btn-ghost !px-2 !py-1 text-sm"
                    onClick={() => {
                      const f = groupable.find((x) => x.type === 'picklist') ?? groupable[0];
                      if (f) set({ filters: [...c.filters, { field: f.apiName, operator: 'equals', value: f.type === 'checkbox' ? 'true' : '' }] });
                    }}
                  >
                    <Plus className="h-4 w-4" /> Add condition
                  </button>
                )}
              </div>
            </Field>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-muted">Preview {busy && <span className="font-normal">· working it out…</span>}</p>
            {preview ? <ComponentCard component={{ ...preview.component, title: title || preview.component.title }} result={preview.result} /> : <div className="card h-60 animate-pulse" />}
            {preview && preview.component.view !== c.view && (
              <p className="text-xs text-amber-700">
                {viewInfo(c.view).label} needs {viewInfo(c.view).group === 'date' ? 'a date to group by' : viewInfo(c.view).group === 'two' ? 'two different fields' : 'a field to group by'}; it shows as {viewInfo(preview.component.view).label.toLowerCase()} until you choose one.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-red-600">
                {error}
              </p>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-line bg-gray-50 px-5 py-3">
          <button type="button" className="btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn-primary" onClick={apply} disabled={busy && !preview}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="mb-1 block text-xs font-medium text-gray-700">{label}</span>
      {children}
    </div>
  );
}
