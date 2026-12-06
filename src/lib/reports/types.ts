/** Report definitions and results as pages and charts use them. Client-safe. */
import type { FilterCondition, ReportAggregate, ReportChart, ReportGrouping } from '@/lib/db/schema';
import { formatINR, formatINRShort, formatNumberIN } from '@/lib/india';

export type ReportFormat = 'tabular' | 'summary' | 'matrix';
export type ChartType = ReportChart['type'];

/** Sort groups by their first total instead of by label. */
export const SORT_BY_VALUE = '__value';

export interface ReportDefinition {
  format: ReportFormat;
  scope: 'all' | 'mine';
  filters: FilterCondition[];
  columns: string[];
  groupRows: ReportGrouping[];
  groupColumns: ReportGrouping[];
  aggregates: ReportAggregate[];
  sortField?: string | null;
  sortDir: 'asc' | 'desc';
  chart: ReportChart;
}

/** A field as the builder and result tables see it. */
export interface ReportField {
  apiName: string;
  label: string;
  type: string;
  /** Number-like for totals (number, currency, percent, numeric formulas and totals). */
  numericKind?: 'number' | 'currency' | 'percent';
  isDate?: boolean;
  values?: string[];
  settings: { scale?: number; returnType?: string; referenceTo?: string; values?: { value: string; label?: string; color?: string }[] };
}

export interface AggregateMeta {
  label: string;
  op: ReportAggregate['op'];
  field?: string;
  kind: 'count' | 'number' | 'currency' | 'percent';
  scale?: number;
}

export type AggValues = (number | null)[];

export interface GroupNode {
  key: string;
  label: string;
  count: number;
  values: AggValues;
  /** Matrix: totals per column group key. */
  cells?: Record<string, AggValues>;
  children?: GroupNode[];
  /** Summary with detail rows: indexes into `rows`. */
  rowIdx?: number[];
}

export interface ResultRow {
  id: string;
  values: Record<string, unknown>;
  refNames: Record<string, string>;
}

export interface ReportResult {
  format: ReportFormat;
  objectApi: string;
  objectLabel: string;
  aggregates: AggregateMeta[];
  /** Detail columns (tabular, and summary when columns are chosen). */
  columns: ReportField[];
  rows: ResultRow[];
  /** Detail rows were left out because there were too many. */
  rowsOmitted: boolean;
  groupLabels: string[];
  groups: GroupNode[];
  colGroupLabel?: string;
  colGroups: { key: string; label: string }[];
  colTotals: Record<string, AggValues>;
  totals: AggValues;
  count: number;
  /** More records matched than the report reads. */
  truncated: boolean;
  maxRows: number;
  chart: ReportChart;
}

/** Full value: ₹12,34,567 · 1,234 · 12.5% */
export function formatAgg(v: number | null | undefined, m: AggregateMeta): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  if (m.kind === 'currency') return formatINR(v, { decimals: m.op === 'avg' ? 2 : Math.min(m.scale ?? 2, 2) });
  if (m.kind === 'percent') return `${formatNumberIN(v, m.scale ?? 2)}%`;
  if (m.kind === 'count') return formatNumberIN(v, 0);
  const d = m.op === 'avg' ? 2 : (m.scale ?? (Number.isInteger(v) ? 0 : 2));
  return formatNumberIN(v, d);
}

/** Compact Indian form for axes and tiles: 9,500 · 12K · 4.5 L · 1.2 Cr (₹ for currency). */
export function formatCompact(v: number, m: AggregateMeta): string {
  if (!Number.isFinite(v)) return '';
  if (m.kind === 'currency') return Math.abs(v) < 1e5 && Math.abs(v) >= 1e4 ? `₹${trim(v / 1e3)}K` : formatINRShort(v);
  if (m.kind === 'percent') return `${formatNumberIN(v, Number.isInteger(v) ? 0 : 1)}%`;
  const a = Math.abs(v);
  if (a >= 1e7) return `${trim(v / 1e7)} Cr`;
  if (a >= 1e5) return `${trim(v / 1e5)} L`;
  if (a >= 1e4) return `${trim(v / 1e3)}K`;
  return formatNumberIN(v, Number.isInteger(v) ? 0 : 1);
}

function trim(n: number) {
  return n.toFixed(Math.abs(n) >= 100 ? 0 : 1).replace(/\.0$/, '');
}

export const AGG_OPS: { v: ReportAggregate['op']; l: string }[] = [
  { v: 'count', l: 'Record count' },
  { v: 'sum', l: 'Sum' },
  { v: 'avg', l: 'Average' },
  { v: 'min', l: 'Smallest' },
  { v: 'max', l: 'Largest' },
];

export const DATE_BUCKETS: { v: NonNullable<ReportGrouping['dateBucket']>; l: string }[] = [
  { v: 'day', l: 'Day' },
  { v: 'week', l: 'Week' },
  { v: 'month', l: 'Month' },
  { v: 'quarter', l: 'Quarter' },
  { v: 'year', l: 'Year' },
  { v: 'fiscalQuarter', l: 'Financial quarter' },
  { v: 'fiscalYear', l: 'Financial year' },
];

export const CHART_TYPES: { v: ChartType; l: string }[] = [
  { v: 'none', l: 'No chart' },
  { v: 'column', l: 'Columns' },
  { v: 'bar', l: 'Bars' },
  { v: 'stackedColumn', l: 'Stacked columns' },
  { v: 'line', l: 'Line' },
  { v: 'pie', l: 'Pie' },
  { v: 'donut', l: 'Donut' },
  { v: 'funnel', l: 'Funnel' },
];

export function aggregateLabel(a: { op: ReportAggregate['op']; field?: string }, fieldLabel?: string) {
  if (a.op === 'count') return 'Record Count';
  const op = { sum: 'Sum', avg: 'Average', min: 'Smallest', max: 'Largest' }[a.op];
  return `${op} of ${fieldLabel || a.field}`;
}
