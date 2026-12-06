'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2, X } from 'lucide-react';
import { OPERATOR_LABELS } from '@/lib/data/conditions';
import type { FilterCondition, ReportAggregate, ReportGrouping } from '@/lib/db/schema';
import { deleteReport, previewReport, saveReport } from '@/lib/reports/actions';
import { AGG_OPS, aggregateLabel, CHART_TYPES, DATE_BUCKETS, SORT_BY_VALUE, type ReportDefinition, type ReportField, type ReportResult } from '@/lib/reports/types';
import { ReportResultView } from './report-result';

export interface BuilderInitial extends ReportDefinition {
  name: string;
  description: string;
  shared: boolean;
}

const NO_GROUP = new Set(['encrypted', 'geolocation', 'longtext', 'richtext', 'textarea']);

export function ReportBuilder({
  appHref,
  objectApi,
  objectLabel,
  id,
  initial,
  fields,
  canShare,
  canEdit,
}: {
  appHref: string;
  objectApi: string;
  objectLabel: string;
  id: string | null;
  initial: BuilderInitial;
  fields: ReportField[];
  canShare: boolean;
  /** Can save over this report (otherwise only Save As). */
  canEdit: boolean;
}) {
  const router = useRouter();
  const [d, setD] = useState<BuilderInitial>(initial);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, startSave] = useTransition();
  const seq = useRef(0);

  const by = Object.fromEntries(fields.map((f) => [f.apiName, f]));
  const groupable = fields.filter((f) => !NO_GROUP.has(f.type));
  const numeric = fields.filter((f) => f.numericKind);
  const patch = (p: Partial<BuilderInitial>) => setD((x) => ({ ...x, ...p }));

  // Live preview, a moment after the last change.
  const defKey = JSON.stringify({ ...d, name: undefined, description: undefined, shared: undefined });
  useEffect(() => {
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await previewReport(objectApi, JSON.parse(defKey));
        if (n !== seq.current) return;
        if (r.ok) {
          setResult(r.result);
          setPreviewError(null);
        } else setPreviewError(r.error);
      } catch {
        if (n === seq.current) setPreviewError('The preview could not run. Try again.');
      } finally {
        if (n === seq.current) setLoading(false);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [defKey, objectApi]);

  const save = (asNew: boolean) =>
    startSave(async () => {
      setError(null);
      const r = await saveReport(objectApi, asNew ? null : id, { ...d, shared: canShare && d.shared, name: asNew && id ? `${d.name} (copy)` : d.name });
      if (!r.ok) return setError(r.error);
      router.push(`${appHref}/reports/${r.id}`);
      router.refresh();
    });

  const groupingEditor = (list: ReportGrouping[], max: number, set: (g: ReportGrouping[]) => void, title: string, hint: string) => (
    <div className="space-y-2">
      <div className="text-xs font-medium">{title}</div>
      {list.map((g, i) => (
        <div key={i} className="flex gap-1.5">
          <select className="field-input" value={g.field} onChange={(e) => set(list.map((x, j) => (j === i ? { field: e.target.value } : x)))} aria-label={`${title} ${i + 1}`}>
            {groupable.map((f) => (
              <option key={f.apiName} value={f.apiName}>
                {f.label}
              </option>
            ))}
          </select>
          {by[g.field]?.isDate && (
            <select className="field-input !w-40" value={g.dateBucket || 'month'} onChange={(e) => set(list.map((x, j) => (j === i ? { ...x, dateBucket: e.target.value as ReportGrouping['dateBucket'] } : x)))} aria-label="Group dates by">
              {DATE_BUCKETS.map((b) => (
                <option key={b.v} value={b.v}>
                  {b.l}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn-ghost !px-2 !text-red-600" onClick={() => set(list.filter((_, j) => j !== i))} aria-label="Remove grouping">
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
      {list.length < max && (
        <button type="button" className="btn-secondary !py-1.5 text-xs" onClick={() => set([...list, { field: (groupable.find((f) => f.type === 'picklist') || groupable[0])?.apiName || 'name' }])}>
          <Plus className="h-3.5 w-3.5" /> Add grouping
        </button>
      )}
      {!list.length && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
      {/* Settings */}
      <div className="space-y-3 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:pr-1">
        {error && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <section className="card space-y-3 p-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Report name *</span>
            <input className="field-input" value={d.name} onChange={(e) => patch({ name: e.target.value })} placeholder={`e.g. ${objectLabel} by stage`} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Description</span>
            <input className="field-input" value={d.description} onChange={(e) => patch({ description: e.target.value })} />
          </label>
          <div>
            <span className="mb-1 block text-xs font-medium">Format</span>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-gray-100 p-1 text-sm" role="radiogroup" aria-label="Report format">
              {(
                [
                  ['tabular', 'List'],
                  ['summary', 'Summary'],
                  ['matrix', 'Matrix'],
                ] as const
              ).map(([v, l]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={d.format === v}
                  className={`rounded-md py-1.5 ${d.format === v ? 'bg-white font-medium shadow-sm' : 'text-gray-600'}`}
                  onClick={() =>
                    patch({
                      format: v,
                      // Summaries start as subtotals only; lists need at least the name column.
                      columns: v === 'tabular' ? (d.columns.length ? d.columns : ['name']) : v === 'summary' && d.format === 'tabular' ? [] : d.columns,
                      groupRows: v === 'tabular' ? [] : d.groupRows.length ? d.groupRows : [{ field: (groupable.find((f) => f.type === 'picklist') || groupable[0]).apiName }],
                      groupColumns: v === 'matrix' ? (d.groupColumns.length ? d.groupColumns : [{ field: (groupable.find((f) => f.isDate) || groupable[0]).apiName, dateBucket: 'month' }]) : [],
                      chart: v === 'tabular' ? { type: 'none' } : d.chart.type === 'none' ? { type: 'column' } : d.chart,
                    })
                  }
                >
                  {l}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-muted">{d.format === 'tabular' ? 'A list of records with totals.' : d.format === 'summary' ? 'Records grouped into rows, with subtotals.' : 'A pivot: groups down the side and across the top.'}</p>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Show</span>
            <select className="field-input" value={d.scope} onChange={(e) => patch({ scope: e.target.value as 'all' })}>
              <option value="all">All {objectLabel.toLowerCase()} I can see</option>
              <option value="mine">Only ones I own</option>
            </select>
          </label>
        </section>

        <section className="card space-y-2 p-4">
          <h3 className="text-sm font-semibold">Filters</h3>
          {d.filters.map((f, i) => {
            const fd = by[f.field];
            const upd = (p: Partial<FilterCondition>) => patch({ filters: d.filters.map((x, j) => (j === i ? { ...x, ...p } : x)) });
            return (
              <div key={i} className="space-y-1.5 rounded-md border border-line p-2">
                <div className="flex gap-1.5">
                  <select className="field-input" value={f.field} onChange={(e) => upd({ field: e.target.value, value: '' })} aria-label="Filter field">
                    {fields.map((x) => (
                      <option key={x.apiName} value={x.apiName}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="btn-ghost !px-2 !text-red-600" onClick={() => patch({ filters: d.filters.filter((_, j) => j !== i) })} aria-label="Remove filter">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <select className="field-input" value={f.operator} onChange={(e) => upd({ operator: e.target.value as FilterCondition['operator'] })} aria-label="Operator">
                  {OPERATOR_LABELS.map((o) => (
                    <option key={o.v} value={o.v}>
                      {o.l}
                    </option>
                  ))}
                </select>
                {!['isBlank', 'isNotBlank'].includes(f.operator) &&
                  (fd?.values?.length && f.operator !== 'in' ? (
                    <select className="field-input" value={f.value || ''} onChange={(e) => upd({ value: e.target.value })} aria-label="Value">
                      <option value="">Choose…</option>
                      {fd.values.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  ) : fd?.type === 'checkbox' ? (
                    <select className="field-input" value={f.value || 'true'} onChange={(e) => upd({ value: e.target.value })} aria-label="Value">
                      <option value="true">Ticked</option>
                      <option value="false">Not ticked</option>
                    </select>
                  ) : (
                    <input
                      className="field-input"
                      value={f.value || ''}
                      onChange={(e) => upd({ value: e.target.value })}
                      placeholder={fd?.isDate ? 'YYYY-MM-DD, TODAY or TODAY-30' : fd?.type === 'lookup' ? 'Record id, or $User.Id for me' : 'Value'}
                      aria-label="Value"
                    />
                  ))}
              </div>
            );
          })}
          {d.filters.length < 15 && (
            <button type="button" className="btn-secondary !py-1.5 text-xs" onClick={() => patch({ filters: [...d.filters, { field: fields[0]?.apiName || 'name', operator: 'equals', value: '' }] })}>
              <Plus className="h-3.5 w-3.5" /> Add filter
            </button>
          )}
          <p className="text-xs text-muted">All filters must match. Dates accept TODAY, TODAY+7 or TODAY-30.</p>
        </section>

        {d.format !== 'tabular' && (
          <section className="card space-y-3 p-4">
            <h3 className="text-sm font-semibold">Groups</h3>
            {groupingEditor(d.groupRows, 2, (g) => patch({ groupRows: g, chart: g.length ? d.chart : { type: 'none' } }), 'Group rows by', 'Add a grouping to see subtotals.')}
            {d.format === 'matrix' && groupingEditor(d.groupColumns, 1, (g) => patch({ groupColumns: g }), 'Group columns by', 'Add a grouping across the top.')}
          </section>
        )}

        <section className="card space-y-2 p-4">
          <h3 className="text-sm font-semibold">Totals</h3>
          {d.aggregates.map((a, i) => {
            const upd = (p: Partial<ReportAggregate>) => patch({ aggregates: d.aggregates.map((x, j) => (j === i ? { ...x, ...p } : x)) });
            return (
              <div key={i} className="flex gap-1.5">
                <select
                  className="field-input !w-32"
                  value={a.op}
                  onChange={(e) => upd({ op: e.target.value as ReportAggregate['op'], field: e.target.value === 'count' ? undefined : a.field || numeric[0]?.apiName })}
                  aria-label="Total type"
                >
                  {AGG_OPS.filter((o) => o.v === 'count' || numeric.length).map((o) => (
                    <option key={o.v} value={o.v}>
                      {o.l}
                    </option>
                  ))}
                </select>
                {a.op !== 'count' && (
                  <select className="field-input" value={a.field || ''} onChange={(e) => upd({ field: e.target.value })} aria-label="Of field">
                    {numeric.map((f) => (
                      <option key={f.apiName} value={f.apiName}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                )}
                <button type="button" className="btn-ghost !px-2 !text-red-600" disabled={d.aggregates.length === 1} onClick={() => patch({ aggregates: d.aggregates.filter((_, j) => j !== i) })} aria-label="Remove total">
                  <X className="h-4 w-4" />
                </button>
              </div>
            );
          })}
          {d.aggregates.length < 6 && (
            <button type="button" className="btn-secondary !py-1.5 text-xs" onClick={() => patch({ aggregates: [...d.aggregates, numeric.length ? { op: 'sum', field: numeric[0].apiName } : { op: 'count' }] })}>
              <Plus className="h-3.5 w-3.5" /> Add total
            </button>
          )}
          {!numeric.length && <p className="text-xs text-muted">This object has no number or amount fields, so only record counts are available.</p>}
        </section>

        {d.format !== 'matrix' && (
          <section className="card space-y-2 p-4">
            <h3 className="text-sm font-semibold">{d.format === 'tabular' ? 'Columns' : 'Detail rows'}</h3>
            {d.format === 'summary' && <p className="text-xs text-muted">Leave empty to show only the group subtotals.</p>}
            <ul className="space-y-1">
              {d.columns.map((c, i) => (
                <li key={c} className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-sm">
                  <span className="flex-1 truncate">{by[c]?.label || c}</span>
                  <button type="button" className="btn-ghost !p-1" disabled={i === 0} onClick={() => patch({ columns: swap(d.columns, i, i - 1) })} aria-label="Move up">
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" className="btn-ghost !p-1" disabled={i === d.columns.length - 1} onClick={() => patch({ columns: swap(d.columns, i, i + 1) })} aria-label="Move down">
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" className="btn-ghost !p-1 !text-red-600" onClick={() => patch({ columns: d.columns.filter((x) => x !== c) })} aria-label="Remove column">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
            {d.columns.length < 20 && (
              <select className="field-input" value="" onChange={(e) => e.target.value && patch({ columns: [...d.columns, e.target.value] })} aria-label="Add column">
                <option value="">+ Add a column…</option>
                {fields
                  .filter((f) => !d.columns.includes(f.apiName))
                  .map((f) => (
                    <option key={f.apiName} value={f.apiName}>
                      {f.label}
                    </option>
                  ))}
              </select>
            )}
          </section>
        )}

        <section className="card space-y-2 p-4">
          <h3 className="text-sm font-semibold">Sort &amp; chart</h3>
          <div className="flex gap-1.5">
            <select className="field-input" value={d.sortField || ''} onChange={(e) => patch({ sortField: e.target.value || null })} aria-label="Sort by">
              <option value="">{d.format === 'tabular' ? 'Newest first' : 'Group name'}</option>
              {d.format !== 'tabular' && <option value={SORT_BY_VALUE}>Group total ({aggregateLabel(d.aggregates[0], by[d.aggregates[0]?.field || '']?.label)})</option>}
              {d.format === 'tabular' &&
                fields.map((f) => (
                  <option key={f.apiName} value={f.apiName}>
                    {f.label}
                  </option>
                ))}
            </select>
            <select className="field-input !w-32" value={d.sortDir} onChange={(e) => patch({ sortDir: e.target.value as 'asc' })} aria-label="Order">
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
            </select>
          </div>
          {d.format !== 'tabular' && d.groupRows.length > 0 ? (
            <>
              <label className="block">
                <span className="mb-1 block text-xs font-medium">Chart</span>
                <select className="field-input" value={d.chart.type} onChange={(e) => patch({ chart: { ...d.chart, type: e.target.value as BuilderInitial['chart']['type'] } })}>
                  {CHART_TYPES.map((c) => (
                    <option key={c.v} value={c.v}>
                      {c.l}
                    </option>
                  ))}
                </select>
              </label>
              {d.aggregates.length > 1 && d.chart.type !== 'none' && (
                <label className="block">
                  <span className="mb-1 block text-xs font-medium">Chart value</span>
                  <select className="field-input" value={d.chart.aggregate ?? 0} onChange={(e) => patch({ chart: { ...d.chart, aggregate: Number(e.target.value) } })}>
                    {d.aggregates.map((a, i) => (
                      <option key={i} value={i}>
                        {aggregateLabel(a, by[a.field || '']?.label)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          ) : (
            <p className="text-xs text-muted">Charts need a Summary or Matrix report with at least one grouping.</p>
          )}
        </section>

        <section className="card space-y-3 p-4">
          {canShare && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={d.shared} onChange={(e) => patch({ shared: e.target.checked })} />
              Visible to everyone
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {(canEdit || !id) && (
              <button type="button" className="btn-primary" disabled={saving} onClick={() => save(false)}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            )}
            {id && (
              <button type="button" className="btn-secondary" disabled={saving} onClick={() => save(true)}>
                Save As
              </button>
            )}
            <Link href={id ? `${appHref}/reports/${id}` : `${appHref}/reports`} className="btn-secondary">
              Cancel
            </Link>
            {id && canEdit && (
              <button
                type="button"
                className="btn-danger ml-auto"
                disabled={saving}
                onClick={() =>
                  startSave(async () => {
                    if (!confirm('Delete this report?')) return;
                    const r = await deleteReport(id);
                    if (!r.ok) return setError(r.error);
                    router.push(`${appHref}/reports`);
                    router.refresh();
                  })
                }
              >
                <Trash2 className="h-4 w-4" /> Delete
              </button>
            )}
          </div>
        </section>
      </div>

      {/* Preview */}
      <div className="min-w-0 space-y-2">
        <div className="flex items-center gap-2 text-sm text-muted">
          <span className="font-medium text-ink">Preview</span>
          {loading && <Loader2 className="h-4 w-4 animate-spin" aria-label="Updating preview" />}
          {result && !loading && (
            <span>
              {result.count.toLocaleString('en-IN')} {result.count === 1 ? 'record' : 'records'}
            </span>
          )}
        </div>
        {previewError && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {previewError}
          </p>
        )}
        {result ? <ReportResultView result={result} /> : !previewError && <div className="card h-80 animate-pulse" />}
      </div>
    </div>
  );
}

function swap<T>(list: T[], a: number, b: number) {
  const c = [...list];
  [c[a], c[b]] = [c[b], c[a]];
  return c;
}
