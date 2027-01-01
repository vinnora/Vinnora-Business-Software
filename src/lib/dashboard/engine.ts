/**
 * Works out dashboard components from the records the user can see (sharing, formulas and totals
 * applied by the record service), grouped and totalled in memory. Server-only.
 */
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { matchCondition } from '@/lib/data/conditions';
import { columnFields } from '@/lib/data/layout-view';
import { listAllRecords, type RecordView } from '@/lib/data/records';
import type { FilterCondition, ReportGrouping } from '@/lib/db/schema';
import { dateFromToday, formatDateIN } from '@/lib/india';
import { describeObject, type FieldDef, type ObjectDef } from '@/lib/metadata/describe';
import { isNumeric } from '@/lib/metadata/field-types';
import { aggregateLabel, type AggregateMeta, type ReportField } from '@/lib/reports/types';
import type { DashboardComponent, DateBucket, PeriodRange } from './types';

type CU = NonNullable<CurrentUser>;

/** Records read per component; past this the figures cover the latest ones and say so. */
export const MAX_ROWS = 20000;
const IN_MEMORY = new Set(['formula', 'rollup']);

export interface ComponentGroup {
  key: string;
  label: string;
  value: number | null;
  count: number;
  /** Matrix: the value per column group key. */
  cells?: Record<string, number | null>;
}
export interface ComponentResult {
  objectLabel: string;
  meta: AggregateMeta;
  total: number | null;
  count: number;
  rowLabel?: string;
  colLabel?: string;
  groups: ComponentGroup[];
  colGroups: { key: string; label: string }[];
  colTotals: Record<string, number | null>;
  /** More records matched than were read. */
  truncated: boolean;
  /** The period covered, e.g. "1 Dec 2026 – 31 Dec 2026". */
  periodLabel?: string;
  error?: string;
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

function toReportField(f: FieldDef): ReportField {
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

/** Fields of an object the user may read, for the builder and the engine. */
export function componentFields(cu: CU, obj: ObjectDef): ReportField[] {
  return columnFields(cu, obj, obj.fields.map((f) => f.apiName))
    .filter((f) => f.type !== 'encrypted')
    .map(toReportField);
}

/* ------------------------------------------------------------------ */
/* Periods                                                             */
/* ------------------------------------------------------------------ */

const ymd = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const addDays = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** First and last day (inclusive, YYYY-MM-DD) of a period in the company's time zone. */
export function periodDates(range: PeriodRange, timeZone: string | null | undefined, fyStartMonth: number): { from: string; to: string } | null {
  const today = dateFromToday(timeZone, 0);
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const monthEnd = (yy: number, mm: number) => ymd(yy, mm + 1, 0);
  switch (range) {
    case 'all':
      return null;
    case 'thisMonth':
      return { from: ymd(y, m, 1), to: monthEnd(y, m) };
    case 'lastMonth': {
      const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
      return { from: ymd(py, pm, 1), to: monthEnd(py, pm) };
    }
    case 'thisQuarter': {
      // Quarters of the financial year (April–June, … when it starts in April).
      const into = (m - fyStartMonth + 12) % 12;
      const startM = m - (into % 3);
      const [sy, sm] = startM < 1 ? [y - 1, startM + 12] : [y, startM];
      const [ey, em] = sm + 2 > 12 ? [sy + 1, sm + 2 - 12] : [sy, sm + 2];
      return { from: ymd(sy, sm, 1), to: monthEnd(ey, em) };
    }
    case 'thisYear': {
      const sy = m >= fyStartMonth ? y : y - 1;
      return { from: ymd(sy, fyStartMonth, 1), to: addDays(ymd(sy + 1, fyStartMonth, 1), -1) };
    }
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'last90':
      return { from: addDays(today, -89), to: today };
    case 'last12m':
      return { from: addDays(ymd(y - 1, m, Number(today.slice(8, 10))), 1), to: today };
  }
}

/** YYYY-MM-DD in India for a date or date-time value. */
function istDate(v: unknown): string | null {
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ */
/* Grouping                                                            */
/* ------------------------------------------------------------------ */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fyLabel = (startYear: number, startMonth: number) => (startMonth === 1 ? `FY ${startYear}` : `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`);

function dateBucket(d: string, bucket: DateBucket, fyStartMonth: number): { key: string; label: string } {
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7));
  switch (bucket) {
    case 'day':
      return { key: d, label: formatDateIN(`${d}T00:00:00+05:30`) };
    case 'week': {
      const start = addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
      return { key: start, label: `Week of ${formatDateIN(`${start}T00:00:00+05:30`)}` };
    }
    case 'month':
      return { key: d.slice(0, 7), label: `${MONTHS[m - 1]} ${y}` };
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
  /** Picklists keep their own order and dates run in time; other groups sort by their figure. */
  ordered: boolean;
  keyOf: (r: RecordView) => { key: string; label: string };
  compare: (a: { key: string }, b: { key: string }) => number;
}
const BLANK = { key: '', label: '(Blank)' };

function makeGrouper(f: ReportField, g: ReportGrouping, fy: number): Grouper {
  const order = new Map((f.settings.values || []).map((v, i) => [v.value, i]));
  const labelOf = new Map((f.settings.values || []).map((v) => [v.value, v.label || v.value]));
  const kind = f.isDate ? 'date' : f.type === 'picklist' ? 'picklist' : f.numericKind ? 'number' : f.type === 'checkbox' ? 'checkbox' : 'text';
  const keyOf = (r: RecordView) => {
    const v = r.values[g.field];
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return BLANK;
    if (kind === 'date') {
      const d = istDate(v);
      return d ? dateBucket(d, g.dateBucket || 'month', fy) : BLANK;
    }
    if (f.type === 'lookup' || f.type === 'masterdetail') return { key: String(v), label: r.refNames[g.field] || '(Unknown)' };
    if (kind === 'checkbox') return v === true || v === 'true' ? { key: 'true', label: 'Yes' } : { key: 'false', label: 'No' };
    if (Array.isArray(v)) {
      const s = v.map(String).join('; ');
      return { key: s, label: s };
    }
    if (kind === 'picklist') return { key: String(v), label: labelOf.get(String(v)) || String(v) };
    return { key: String(v), label: String(v) };
  };
  const compare = (a: { key: string }, b: { key: string }) => {
    if (a.key === '' || b.key === '') return a.key === b.key ? 0 : a.key === '' ? 1 : -1;
    if (kind === 'picklist') return (order.get(a.key) ?? 999) - (order.get(b.key) ?? 999) || a.key.localeCompare(b.key, 'en-IN');
    if (kind === 'number') return Number(a.key) - Number(b.key);
    if (kind === 'checkbox') return a.key === 'true' ? -1 : 1;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  };
  return { label: f.label, ordered: kind === 'date' || kind === 'picklist' || kind === 'number' || kind === 'checkbox', keyOf, compare };
}

/** One running total: a count, or the sum / average / smallest / largest of a field. */
class Acc {
  n = 0;
  private sum = 0;
  private cnt = 0;
  private lo: number | null = null;
  private hi: number | null = null;
  constructor(private m: DashboardComponent['measure']) {}
  add(r: RecordView) {
    this.n++;
    if (this.m.op === 'count' || !this.m.field) return;
    const raw = r.values[this.m.field];
    if (raw === null || raw === undefined || raw === '') return;
    const v = Number(raw);
    if (!Number.isFinite(v)) return;
    this.sum += v;
    this.cnt++;
    this.lo = this.lo === null ? v : Math.min(this.lo, v);
    this.hi = this.hi === null ? v : Math.max(this.hi, v);
  }
  value(): number | null {
    switch (this.m.op) {
      case 'count':
        return this.n;
      case 'sum':
        return Math.round(this.sum * 100) / 100;
      case 'avg':
        return this.cnt ? Math.round((this.sum / this.cnt) * 100) / 100 : null;
      case 'min':
        return this.lo;
      case 'max':
        return this.hi;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Run                                                                 */
/* ------------------------------------------------------------------ */

const MAX_GROUPS = 50;

/**
 * `override`: the dashboard's period filter (inclusive YYYY-MM-DD). It replaces the period of components
 * that have one; components without a period (current figures such as open pipeline) ignore it.
 */
export async function runComponent(cu: CU, c: DashboardComponent, override?: { from: string; to: string }): Promise<ComponentResult> {
  const dashboardSpan = override;
  const obj = await describeObject(cu.org.id, c.object);
  const blank = (error: string): ComponentResult => ({ objectLabel: obj?.pluralLabel ?? c.object, meta: { label: '', op: 'count', kind: 'count' }, total: null, count: 0, groups: [], colGroups: [], colTotals: {}, truncated: false, error });
  if (!obj || !objectAccess(cu, obj.apiName).read) return blank("You don't have access to these records.");
  const fields = componentFields(cu, obj);
  const by = new Map(fields.map((f) => [f.apiName, f]));
  const mf = c.measure.field ? by.get(c.measure.field) : undefined;
  if (c.measure.op !== 'count' && !mf) return blank('The field this figure adds up is no longer available.');
  const meta: AggregateMeta = { label: aggregateLabel(c.measure, mf?.label), op: c.measure.op, field: c.measure.field, kind: c.measure.op === 'count' ? 'count' : mf?.numericKind || 'number', scale: mf?.settings.scale };

  // Filters on stored fields run in the database; formulas and totals here. The period is narrowed in
  // the database a day either side (date-times are kept in UTC) and then exactly by the Indian date.
  const usable = c.filters.filter((f) => by.has(f.field));
  const sqlFilters: FilterCondition[] = usable.filter((f) => !IN_MEMORY.has(by.get(f.field)!.type));
  const memFilters = usable.filter((f) => IN_MEMORY.has(by.get(f.field)!.type));
  const pf = c.period ? by.get(c.period.field) : undefined;
  const span = pf && c.period ? (dashboardSpan ?? periodDates(c.period.range, cu.org.timezone, cu.org.fiscalYearStartMonth || 4)) : null;
  if (span && pf && !IN_MEMORY.has(pf.type)) {
    sqlFilters.push({ field: pf.apiName, operator: 'greaterOrEqual', value: addDays(span.from, -1) }, { field: pf.apiName, operator: 'lessThan', value: addDays(span.to, 2) });
  }

  let fetched;
  try {
    fetched = await listAllRecords(cu, obj.apiName, { scope: c.scope, filters: sqlFilters, sortField: 'createdAt', sortDir: 'desc' }, MAX_ROWS);
  } catch {
    return blank("These records couldn't be read.");
  }
  let rows = fetched.records;
  if (memFilters.length) rows = rows.filter((r) => memFilters.every((f) => matchCondition(r.values[f.field], f)));
  if (span && pf) rows = rows.filter((r) => {
    const d = istDate(r.values[pf.apiName]);
    return d !== null && d >= span.from && d <= span.to;
  });

  const fy = cu.org.fiscalYearStartMonth || 4;
  const rg = c.groupBy && by.get(c.groupBy.field) ? makeGrouper(by.get(c.groupBy.field)!, c.groupBy, fy) : null;
  const cg = c.view === 'matrix' && c.groupBy2 && by.get(c.groupBy2.field) ? makeGrouper(by.get(c.groupBy2.field)!, c.groupBy2, fy) : null;

  const total = new Acc(c.measure);
  const rowAcc = new Map<string, { k: { key: string; label: string }; acc: Acc; cells: Map<string, Acc> }>();
  const colKeys = new Map<string, { key: string; label: string }>();
  const colAcc = new Map<string, Acc>();
  for (const r of rows) {
    total.add(r);
    if (!rg) continue;
    const k = rg.keyOf(r);
    let b = rowAcc.get(k.key);
    if (!b) rowAcc.set(k.key, (b = { k, acc: new Acc(c.measure), cells: new Map() }));
    b.acc.add(r);
    if (cg) {
      const ck = cg.keyOf(r);
      colKeys.set(ck.key, ck);
      if (!colAcc.has(ck.key)) colAcc.set(ck.key, new Acc(c.measure));
      colAcc.get(ck.key)!.add(r);
      if (!b.cells.has(ck.key)) b.cells.set(ck.key, new Acc(c.measure));
      b.cells.get(ck.key)!.add(r);
    }
  }

  let groups: ComponentGroup[] = [...rowAcc.values()].map(({ k, acc, cells }) => ({
    key: k.key,
    label: k.label,
    value: acc.value(),
    count: acc.n,
    ...(cg ? { cells: Object.fromEntries([...cells].map(([ck, a]) => [ck, a.value()])) } : {}),
  }));
  if (rg) {
    if (rg.ordered) groups.sort((a, b) => rg.compare(a, b));
    else groups.sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : (b.value ?? -Infinity) - (a.value ?? -Infinity)));
  }
  groups = groups.slice(0, MAX_GROUPS);
  const colGroups = cg ? [...colKeys.values()].sort((a, b) => cg.compare(a, b)).slice(0, 12) : [];

  return {
    objectLabel: obj.pluralLabel,
    meta,
    total: total.value(),
    count: rows.length,
    rowLabel: rg?.label,
    colLabel: cg?.label,
    groups,
    colGroups,
    colTotals: Object.fromEntries([...colAcc].map(([k, a]) => [k, a.value()])),
    truncated: fetched.truncated,
    periodLabel: span ? `${formatDateIN(`${span.from}T00:00:00+05:30`)} – ${formatDateIN(`${span.to}T00:00:00+05:30`)}` : undefined,
  };
}
