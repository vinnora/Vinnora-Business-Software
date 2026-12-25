/**
 * Dashboard components: one object's records measured (a count, or the sum / average / smallest /
 * largest of a number field), optionally grouped, filtered and limited to a period, and shown one of
 * seven ways. Shared by the builder (browser) and the engine (server). Client-safe.
 */
import type { FilterCondition, ReportAggregate, ReportGrouping } from '@/lib/db/schema';
import type { ReportField } from '@/lib/reports/types';

export type ComponentView = 'number' | 'meter' | 'bar' | 'line' | 'donut' | 'table' | 'matrix';
export type DateBucket = NonNullable<ReportGrouping['dateBucket']>;
export type PeriodRange = 'all' | 'thisMonth' | 'lastMonth' | 'thisQuarter' | 'thisYear' | 'last30' | 'last90' | 'last12m';

export interface DashboardComponent {
  id: string;
  title: string;
  object: string;
  view: ComponentView;
  measure: { op: ReportAggregate['op']; field?: string };
  /** Rows (bar, line, donut, table, matrix). */
  groupBy?: ReportGrouping;
  /** Columns of a matrix. */
  groupBy2?: ReportGrouping;
  filters: FilterCondition[];
  /** Only records whose date field falls in the period. */
  period?: { field: string; range: PeriodRange };
  /** Everyone's records the user can see, or only their own. */
  scope: 'all' | 'mine';
  /** Meter: the value the needle aims at. */
  target?: number;
}

/** The seven ways to show a component, with what each needs. Kept short on purpose. */
export const VIEWS: { v: ComponentView; label: string; hint: string; group: 'none' | 'one' | 'date' | 'two' }[] = [
  { v: 'number', label: 'Number', hint: 'One figure: a count or a total.', group: 'none' },
  { v: 'meter', label: 'Meter', hint: 'One figure against a target.', group: 'none' },
  { v: 'bar', label: 'Bar chart', hint: 'Compare groups side by side.', group: 'one' },
  { v: 'line', label: 'Line chart', hint: 'A figure over time.', group: 'date' },
  { v: 'donut', label: 'Donut', hint: 'Each group’s share of the whole.', group: 'one' },
  { v: 'table', label: 'Summary table', hint: 'Groups with their figures, in rows.', group: 'one' },
  { v: 'matrix', label: 'Matrix', hint: 'Rows by columns, like a pivot table.', group: 'two' },
];
export const viewInfo = (v: ComponentView) => VIEWS.find((x) => x.v === v) ?? VIEWS[0];
/** Shown with the number tiles; the rest with the charts. */
export const isTileView = (v: ComponentView) => v === 'number' || v === 'meter';

export const PERIODS: { v: PeriodRange; label: string }[] = [
  { v: 'all', label: 'All time' },
  { v: 'thisMonth', label: 'This month' },
  { v: 'lastMonth', label: 'Last month' },
  { v: 'thisQuarter', label: 'This quarter' },
  { v: 'thisYear', label: 'This financial year' },
  { v: 'last30', label: 'Last 30 days' },
  { v: 'last90', label: 'Last 90 days' },
  { v: 'last12m', label: 'Last 12 months' },
];

const OPS = new Set(['count', 'sum', 'avg', 'min', 'max']);
const BUCKETS = new Set<DateBucket>(['day', 'week', 'month', 'quarter', 'year', 'fiscalQuarter', 'fiscalYear']);
const OPERATORS = new Set(['equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'isBlank', 'isNotBlank', 'in']);
const NOT_GROUPABLE = new Set(['encrypted', 'geolocation', 'longtext', 'richtext', 'textarea', 'url', 'email', 'phone']);
export const MAX_COMPONENTS = 24;
export const MAX_FILTERS = 5;

export const canGroupBy = (f: ReportField) => !NOT_GROUPABLE.has(f.type) && f.apiName !== 'id';

/**
 * A component made safe against the object's readable fields: unknown fields dropped, the grouping
 * the view needs filled in (or the view changed to one that works), sizes capped. Returns null when
 * nothing sensible is left.
 */
export function normalizeComponent(input: Partial<DashboardComponent>, fields: ReportField[]): DashboardComponent | null {
  const by = new Map(fields.map((f) => [f.apiName, f]));
  const str = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
  const id = /^[A-Za-z0-9_-]{1,40}$/.test(String(input.id)) ? String(input.id) : `c${Date.now().toString(36)}`;
  const object = str(input.object, 80);
  if (!object) return null;

  const m = input.measure;
  const measure: DashboardComponent['measure'] =
    m && OPS.has(m.op) && m.op !== 'count' && m.field && by.get(m.field)?.numericKind ? { op: m.op, field: m.field } : { op: 'count' };

  const grouping = (g: ReportGrouping | undefined): ReportGrouping | undefined => {
    const f = g?.field ? by.get(g.field) : undefined;
    if (!f || !canGroupBy(f)) return undefined;
    return f.isDate ? { field: f.apiName, dateBucket: g!.dateBucket && BUCKETS.has(g!.dateBucket) ? g!.dateBucket : 'month' } : { field: f.apiName };
  };
  let view: ComponentView = VIEWS.some((x) => x.v === input.view) ? input.view! : 'number';
  let groupBy = grouping(input.groupBy);
  let groupBy2 = grouping(input.groupBy2);
  const need = viewInfo(view).group;
  if (need === 'none') groupBy = groupBy2 = undefined;
  if (need === 'date' && !(groupBy && by.get(groupBy.field)?.isDate)) {
    const d = fields.find((f) => f.isDate && f.apiName === 'createdAt') ?? fields.find((f) => f.isDate);
    groupBy = d ? { field: d.apiName, dateBucket: groupBy?.dateBucket ?? 'month' } : undefined;
  }
  if ((need === 'one' || need === 'date') && view !== 'matrix') groupBy2 = undefined;
  if (need !== 'none' && !groupBy) view = 'number';
  if (view === 'matrix' && (!groupBy2 || groupBy2.field === groupBy?.field)) view = groupBy ? 'table' : 'number';
  if (view !== 'matrix') groupBy2 = undefined;

  const filters: FilterCondition[] = (Array.isArray(input.filters) ? input.filters : [])
    .filter((c) => c && by.has(c.field) && OPERATORS.has(c.operator))
    .slice(0, MAX_FILTERS)
    .map((c) => ({ field: c.field, operator: c.operator, value: typeof c.value === 'string' ? c.value.slice(0, 255) : '' }));
  const p = input.period;
  const period = p && p.range !== 'all' && PERIODS.some((x) => x.v === p.range) && by.get(p.field)?.isDate ? { field: p.field, range: p.range } : undefined;
  const target = view === 'meter' && Number(input.target) > 0 ? Math.min(Number(input.target), 1e13) : undefined;

  return {
    id,
    title: str(input.title, 80) || 'Untitled component',
    object,
    view,
    measure,
    ...(groupBy ? { groupBy } : {}),
    ...(groupBy2 ? { groupBy2 } : {}),
    filters,
    ...(period ? { period } : {}),
    scope: input.scope === 'mine' ? 'mine' : 'all',
    ...(target ? { target } : {}),
  };
}
