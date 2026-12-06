/**
 * Report engine: reads the records a report covers (with sharing, formulas and totals applied by the
 * record service) and groups and totals them in memory. Server-only.
 */
import { and, asc, eq, or, isNull } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { hasSystemPermission } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { matchCondition } from '@/lib/data/conditions';
import { columnFields } from '@/lib/data/layout-view';
import { listAllRecords, type RecordView } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { reports, type FilterCondition, type ReportAggregate, type ReportGrouping } from '@/lib/db/schema';
import { describeObject, getObjectById, type FieldDef, type ObjectDef } from '@/lib/metadata/describe';
import { isNumeric } from '@/lib/metadata/field-types';
import { formatDateIN } from '@/lib/india';
import {
  aggregateLabel,
  SORT_BY_VALUE,
  type AggregateMeta,
  type AggValues,
  type GroupNode,
  type ReportDefinition,
  type ReportField,
  type ReportResult,
} from './types';

type CU = NonNullable<CurrentUser>;

export const MAX_ROWS = 20000;
/** Detail rows sent to the page; totals still cover every record. */
const MAX_DETAIL_ROWS = 2000;

const OPERATORS = new Set(['equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'isBlank', 'isNotBlank', 'in']);
const BUCKETS = new Set(['day', 'week', 'month', 'quarter', 'year', 'fiscalQuarter', 'fiscalYear']);
const CHARTS = new Set(['none', 'bar', 'column', 'stackedColumn', 'line', 'pie', 'donut', 'funnel']);
const IN_MEMORY = new Set(['formula', 'rollup']);
const NOT_SORTABLE = new Set(['formula', 'rollup', 'multipicklist', 'encrypted', 'geolocation']);
const NOT_GROUPABLE = new Set(['encrypted', 'geolocation', 'longtext', 'richtext', 'textarea']);

export class ReportError extends Error {}

/* ------------------------------------------------------------------ */
/* Permissions                                                         */
/* ------------------------------------------------------------------ */

/** May create and change shared reports. */
export function canManageShared(cu: CU) {
  return hasSystemPermission(cu, 'manageReports') || hasSystemPermission(cu, 'modifyAllData');
}

export function canEditItem(cu: CU, item: { ownerId: string | null }) {
  return item.ownerId ? item.ownerId === cu.user.id : canManageShared(cu);
}

/** Reports the user can see: shared ones and their own, on objects they can read. */
export async function listReportsForUser(cu: CU) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(reports)
    .where(and(eq(reports.orgId, cu.org.id), or(isNull(reports.ownerId), eq(reports.ownerId, cu.user.id))))
    .orderBy(asc(reports.name));
  return rows;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A report the user may open, with its object; null when missing or not allowed. */
export async function getReportForUser(cu: CU, id: string) {
  if (!UUID_RE.test(id)) return null;
  const db = await getDb();
  const [row] = await db.select().from(reports).where(and(eq(reports.id, id), eq(reports.orgId, cu.org.id))).limit(1);
  if (!row || (row.ownerId && row.ownerId !== cu.user.id)) return null;
  const base = await getObjectById(cu.org.id, row.objectId);
  if (!base) return null;
  const obj = await describeObject(cu.org.id, base.apiName);
  if (!obj || !objectAccess(cu, obj.apiName).read) return null;
  return { row, obj };
}

export function definitionOf(row: typeof reports.$inferSelect): ReportDefinition {
  return {
    format: (['tabular', 'summary', 'matrix'].includes(row.format) ? row.format : 'tabular') as ReportDefinition['format'],
    scope: row.scope === 'mine' ? 'mine' : 'all',
    filters: row.filters || [],
    columns: row.columns || [],
    groupRows: row.groupRows || [],
    groupColumns: row.groupColumns || [],
    aggregates: row.aggregates?.length ? row.aggregates : [{ op: 'count' }],
    sortField: row.sortField,
    sortDir: row.sortDir === 'asc' ? 'asc' : 'desc',
    chart: row.chart || { type: 'none' },
  };
}

/* ------------------------------------------------------------------ */
/* Fields                                                              */
/* ------------------------------------------------------------------ */

function numericKindOf(f: FieldDef): ReportField['numericKind'] {
  if (isNumeric(f.type)) return f.type as ReportField['numericKind'];
  if (f.type === 'formula' || f.type === 'rollup') {
    const rt = f.settings.returnType;
    if (rt && isNumeric(rt)) return rt as ReportField['numericKind'];
    if (f.type === 'rollup' && !rt) return 'number';
  }
  return undefined;
}

export function toReportField(f: FieldDef): ReportField {
  return {
    apiName: f.apiName,
    label: f.label,
    type: f.type,
    numericKind: numericKindOf(f),
    isDate: f.type === 'date' || f.type === 'datetime' || (f.type === 'formula' && (f.settings.returnType === 'date' || f.settings.returnType === 'datetime')),
    values: f.settings.values?.filter((v) => v.isActive !== false).map((v) => v.value),
    settings: { scale: f.settings.scale, returnType: f.settings.returnType, referenceTo: f.settings.referenceTo, values: f.settings.values },
  };
}

/** Fields the user may read, for the builder and results. */
export function reportFields(cu: CU, obj: ObjectDef): ReportField[] {
  return columnFields(
    cu,
    obj,
    obj.fields.map((f) => f.apiName),
  )
    .filter((f) => f.type !== 'encrypted')
    .map(toReportField);
}

/** Clean a submitted definition against the object's fields. */
export function normalizeDefinition(fields: ReportField[], input: Partial<ReportDefinition>): ReportDefinition {
  const by = new Map(fields.map((f) => [f.apiName, f]));
  const format = input.format === 'summary' || input.format === 'matrix' ? input.format : 'tabular';
  const grouping = (list: ReportGrouping[] | undefined, max: number) =>
    (list || [])
      .filter((g) => by.has(g.field) && !NOT_GROUPABLE.has(by.get(g.field)!.type))
      .slice(0, max)
      .map((g) => (by.get(g.field)!.isDate ? { field: g.field, dateBucket: g.dateBucket && BUCKETS.has(g.dateBucket) ? g.dateBucket : 'month' } : { field: g.field }));
  const aggregates = (input.aggregates || [])
    .filter((a) => a.op === 'count' || (['sum', 'avg', 'min', 'max'].includes(a.op) && a.field && by.get(a.field)?.numericKind))
    .slice(0, 6)
    .map((a) => (a.op === 'count' ? { op: 'count' as const } : { op: a.op, field: a.field }));
  const filters: FilterCondition[] = (input.filters || [])
    .filter((c) => by.has(c.field) && OPERATORS.has(c.operator))
    .slice(0, 15)
    .map((c) => ({ field: c.field, operator: c.operator, value: typeof c.value === 'string' ? c.value.slice(0, 255) : '' }));
  const chartType = input.chart?.type && CHARTS.has(input.chart.type) ? input.chart.type : 'none';
  const groupRows = format === 'tabular' ? [] : grouping(input.groupRows, 2);
  const groupColumns = format === 'matrix' ? grouping(input.groupColumns, 1) : [];
  const sortField = input.sortField === SORT_BY_VALUE || (input.sortField && by.has(input.sortField)) ? input.sortField : null;
  return {
    format,
    scope: input.scope === 'mine' ? 'mine' : 'all',
    filters,
    columns: [...new Set(input.columns || [])].filter((c) => by.has(c)).slice(0, 20),
    groupRows,
    groupColumns,
    aggregates: aggregates.length ? aggregates : [{ op: 'count' }],
    sortField,
    sortDir: input.sortDir === 'asc' ? 'asc' : 'desc',
    chart: { type: groupRows.length ? chartType : 'none', aggregate: Math.max(0, Math.min(Number(input.chart?.aggregate) || 0, aggregates.length - 1)) },
  };
}

/* ------------------------------------------------------------------ */
/* Grouping                                                            */
/* ------------------------------------------------------------------ */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** YYYY-MM-DD in India for a date or date-time value. */
function istDate(v: unknown): string | null {
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function fyLabel(startYear: number, startMonth: number) {
  return startMonth === 1 ? `FY ${startYear}` : `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/** Key (sorts in date order) and label of a date in a bucket. */
export function dateBucket(ymd: string, bucket: NonNullable<ReportGrouping['dateBucket']>, fyStartMonth: number): { key: string; label: string } {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  switch (bucket) {
    case 'day':
      return { key: ymd, label: formatDateIN(`${ymd}T00:00:00+05:30`) };
    case 'week': {
      const d = new Date(`${ymd}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      const start = d.toISOString().slice(0, 10);
      return { key: start, label: `Week of ${formatDateIN(`${start}T00:00:00+05:30`)}` };
    }
    case 'month':
      return { key: ymd.slice(0, 7), label: `${MONTHS[m - 1]} ${y}` };
    case 'quarter': {
      const q = Math.floor((m - 1) / 3) + 1;
      return { key: `${y}-Q${q}`, label: `Q${q} ${y}` };
    }
    case 'year':
      return { key: String(y), label: String(y) };
    case 'fiscalYear':
    case 'fiscalQuarter': {
      const start = m >= fyStartMonth ? y : y - 1;
      if (bucket === 'fiscalYear') return { key: String(start), label: fyLabel(start, fyStartMonth) };
      const q = Math.floor(((m - fyStartMonth + 12) % 12) / 3) + 1;
      return { key: `${start}-Q${q}`, label: `Q${q} ${fyLabel(start, fyStartMonth)}` };
    }
  }
}

interface Grouper {
  label: string;
  keyOf: (r: RecordView) => { key: string; label: string };
  compare: (a: { key: string; label: string }, b: { key: string; label: string }) => number;
}

const BLANK = { key: '', label: '(Blank)' };

function makeGrouper(f: ReportField, g: ReportGrouping, fyStart: number): Grouper {
  const order = new Map((f.settings.values || []).map((v, i) => [v.value, i]));
  const labelOf = new Map((f.settings.values || []).map((v) => [v.value, v.label || v.value]));
  const kind = f.isDate ? 'date' : f.type === 'picklist' ? 'picklist' : f.numericKind ? 'number' : 'text';
  const keyOf = (r: RecordView) => {
    const v = r.values[g.field];
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return BLANK;
    if (kind === 'date') {
      const d = istDate(v);
      return d ? dateBucket(d, g.dateBucket || 'month', fyStart) : BLANK;
    }
    if (f.type === 'lookup' || f.type === 'masterdetail') return { key: String(v), label: r.refNames[g.field] || '(Unknown)' };
    if (f.type === 'checkbox') return v === true || v === 'true' ? { key: 'true', label: 'Yes' } : { key: 'false', label: 'No' };
    if (Array.isArray(v)) {
      const s = v.map(String).join('; ');
      return { key: s, label: s };
    }
    if (kind === 'picklist') return { key: String(v), label: labelOf.get(String(v)) || String(v) };
    return { key: String(v), label: String(v) };
  };
  const compare = (a: { key: string; label: string }, b: { key: string; label: string }) => {
    if (a.key === '' || b.key === '') return a.key === b.key ? 0 : a.key === '' ? 1 : -1;
    if (kind === 'date') return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    if (kind === 'picklist') return (order.get(a.key) ?? 999) - (order.get(b.key) ?? 999) || a.label.localeCompare(b.label, 'en-IN');
    if (kind === 'number') return Number(a.key) - Number(b.key);
    if (f.type === 'checkbox') return a.key === 'true' ? -1 : 1;
    return a.label.localeCompare(b.label, 'en-IN', { sensitivity: 'base' });
  };
  return { label: f.label, keyOf, compare };
}

/* ------------------------------------------------------------------ */
/* Totals                                                              */
/* ------------------------------------------------------------------ */

class Acc {
  n = 0;
  sum: number[];
  cnt: number[];
  min: (number | null)[];
  max: (number | null)[];
  constructor(private aggs: ReportAggregate[]) {
    this.sum = aggs.map(() => 0);
    this.cnt = aggs.map(() => 0);
    this.min = aggs.map(() => null);
    this.max = aggs.map(() => null);
  }
  add(r: RecordView) {
    this.n++;
    this.aggs.forEach((a, i) => {
      if (a.op === 'count' || !a.field) return;
      const raw = r.values[a.field];
      if (raw === null || raw === undefined || raw === '') return;
      const v = Number(raw);
      if (!Number.isFinite(v)) return;
      this.sum[i] += v;
      this.cnt[i]++;
      this.min[i] = this.min[i] === null ? v : Math.min(this.min[i]!, v);
      this.max[i] = this.max[i] === null ? v : Math.max(this.max[i]!, v);
    });
  }
  values(): AggValues {
    return this.aggs.map((a, i) => {
      switch (a.op) {
        case 'count':
          return this.n;
        case 'sum':
          return this.cnt[i] ? Math.round(this.sum[i] * 100) / 100 : 0;
        case 'avg':
          return this.cnt[i] ? Math.round((this.sum[i] / this.cnt[i]) * 100) / 100 : null;
        case 'min':
          return this.min[i];
        case 'max':
          return this.max[i];
      }
    });
  }
}

/* ------------------------------------------------------------------ */
/* Run                                                                 */
/* ------------------------------------------------------------------ */

export async function runReport(cu: CU, obj: ObjectDef, def: ReportDefinition): Promise<ReportResult> {
  if (!objectAccess(cu, obj.apiName).read) throw new ReportError(`You don't have access to ${obj.pluralLabel}`);
  const fields = reportFields(cu, obj);
  const by = new Map(fields.map((f) => [f.apiName, f]));

  // Formula and total fields can't be filtered in the database; those filters run here.
  const sqlFilters = def.filters.filter((c) => !IN_MEMORY.has(by.get(c.field)?.type || ''));
  const memFilters = def.filters.filter((c) => IN_MEMORY.has(by.get(c.field)?.type || ''));
  const sortF = def.sortField && def.sortField !== SORT_BY_VALUE ? by.get(def.sortField) : undefined;
  const sortable = sortF && !NOT_SORTABLE.has(sortF.type);

  const fetched = await listAllRecords(
    cu,
    obj.apiName,
    { scope: def.scope, filters: sqlFilters, sortField: sortable ? sortF!.apiName : 'createdAt', sortDir: sortable ? def.sortDir : 'desc' },
    MAX_ROWS,
  );
  let rows = fetched.records;
  if (memFilters.length) rows = rows.filter((r) => memFilters.every((c) => matchCondition(r.values[c.field], c)));
  // In-memory sort for formula / total fields.
  if (sortF && !sortable) {
    const dir = def.sortDir === 'asc' ? 1 : -1;
    rows = [...rows].sort((a, b) => {
      const x = a.values[sortF.apiName];
      const y = b.values[sortF.apiName];
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      return (sortF.numericKind ? Number(x) - Number(y) : String(x).localeCompare(String(y), 'en-IN')) * dir;
    });
  }

  const aggregates = def.aggregates;
  const aggMeta: AggregateMeta[] = aggregates.map((a) => {
    const f = a.field ? by.get(a.field) : undefined;
    return { label: aggregateLabel(a, f?.label), op: a.op, field: a.field, kind: a.op === 'count' ? 'count' : f?.numericKind || 'number', scale: f?.settings.scale };
  });

  const fy = cu.org.fiscalYearStartMonth || 4;
  const rowGroupers = def.groupRows.map((g) => makeGrouper(by.get(g.field)!, g, fy));
  const colGrouper = def.format === 'matrix' && def.groupColumns[0] ? makeGrouper(by.get(def.groupColumns[0].field)!, def.groupColumns[0], fy) : null;

  const wantDetails = def.format === 'tabular' || (def.format === 'summary' && def.columns.length > 0);
  const detailRows = wantDetails ? rows.slice(0, MAX_DETAIL_ROWS) : [];
  const detailIndex = new Map(detailRows.map((r, i) => [r.id, i]));

  // Column groups (matrix).
  const colKeys = new Map<string, { key: string; label: string }>();
  const colOf = new Map<string, string>();
  if (colGrouper) {
    for (const r of rows) {
      const k = colGrouper.keyOf(r);
      colKeys.set(k.key, k);
      colOf.set(r.id, k.key);
    }
  }
  const colGroups = [...colKeys.values()].sort(colGrouper ? colGrouper.compare : () => 0);

  const total = new Acc(aggregates);
  const colTotalAcc = new Map(colGroups.map((c) => [c.key, new Acc(aggregates)]));
  for (const r of rows) {
    total.add(r);
    if (colGrouper) colTotalAcc.get(colOf.get(r.id)!)!.add(r);
  }

  const build = (list: RecordView[], level: number): GroupNode[] => {
    const g = rowGroupers[level];
    const buckets = new Map<string, { k: { key: string; label: string }; rows: RecordView[] }>();
    for (const r of list) {
      const k = g.keyOf(r);
      const b = buckets.get(k.key);
      if (b) b.rows.push(r);
      else buckets.set(k.key, { k, rows: [r] });
    }
    const nodes = [...buckets.values()].map(({ k, rows: rs }) => {
      const acc = new Acc(aggregates);
      rs.forEach((r) => acc.add(r));
      const node: GroupNode = { key: k.key, label: k.label, count: rs.length, values: acc.values() };
      if (colGrouper) {
        const cells = new Map<string, Acc>();
        for (const r of rs) {
          const ck = colOf.get(r.id)!;
          if (!cells.has(ck)) cells.set(ck, new Acc(aggregates));
          cells.get(ck)!.add(r);
        }
        node.cells = Object.fromEntries([...cells].map(([ck, a]) => [ck, a.values()]));
      }
      if (level + 1 < rowGroupers.length) node.children = build(rs, level + 1);
      else if (wantDetails && def.format === 'summary') node.rowIdx = rs.map((r) => detailIndex.get(r.id)).filter((i): i is number => i !== undefined);
      return { node, k };
    });
    nodes.sort((a, b) => g.compare(a.k, b.k));
    if (def.sortField === SORT_BY_VALUE) {
      const dir = def.sortDir === 'asc' ? 1 : -1;
      nodes.sort((a, b) => {
        if (a.k.key === '' || b.k.key === '') return a.k.key === b.k.key ? 0 : a.k.key === '' ? 1 : -1;
        return ((a.node.values[0] ?? -Infinity) - (b.node.values[0] ?? -Infinity)) * dir;
      });
    }
    return nodes.map((n) => n.node);
  };
  const groups = rowGroupers.length ? build(rows, 0) : [];

  const columns = (def.columns.length ? def.columns : def.format === 'tabular' ? ['name'] : []).map((c) => by.get(c)).filter((f): f is ReportField => Boolean(f));

  return {
    format: def.format,
    objectApi: obj.apiName,
    objectLabel: obj.pluralLabel,
    aggregates: aggMeta,
    columns,
    rows: detailRows.map((r) => ({ id: r.id, values: pick(r.values, columns), refNames: r.refNames })),
    rowsOmitted: wantDetails && rows.length > detailRows.length,
    groupLabels: rowGroupers.map((g) => g.label),
    groups,
    colGroupLabel: colGrouper?.label,
    colGroups,
    colTotals: Object.fromEntries([...colTotalAcc].map(([k, a]) => [k, a.values()])),
    totals: total.values(),
    count: rows.length,
    truncated: fetched.truncated,
    maxRows: MAX_ROWS,
    chart: def.chart,
  };
}

function pick(values: Record<string, unknown>, cols: ReportField[]) {
  return Object.fromEntries(cols.map((c) => [c.apiName, values[c.apiName] ?? null]));
}
