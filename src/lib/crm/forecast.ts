/**
 * Sales forecast and pipeline insights, worked out from the deals and enquiries the user can see.
 * Server-only.
 */
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { listAllRecords, type RecordView } from '@/lib/data/records';
import { dateFromToday } from '@/lib/india';
import { isLostStage, isWonStage, STAGE_PROBABILITY } from './pipeline';

type CU = NonNullable<CurrentUser>;

export const FORECAST_SERIES = ['Won', 'Commit', 'Best Case', 'Pipeline'] as const;
export type ForecastSeries = (typeof FORECAST_SERIES)[number];


export interface MonthRow {
  key: string; // YYYY-MM
  label: string;
  values: Record<ForecastSeries, number>;
  weighted: number;
  deals: number;
}

export interface RepRow {
  ownerId: string;
  name: string;
  openDeals: number;
  pipeline: number;
  won: number;
  wonDeals: number;
  lostDeals: number;
  avgCycleDays: number | null;
}

export interface Forecast {
  months: MonthRow[];
  overdue: { deals: number; amount: number };
  kpis: {
    pipeline: number;
    weighted: number;
    wonThisQuarter: number;
    quarterLabel: string;
    winRate: number | null;
    avgCycleDays: number | null;
    enquiries: number;
    conversionRate: number | null;
  };
  reps: RepRow[];
  truncated: boolean;
}

const amountOf = (r: RecordView) => Number(r.values.amount) || 0;
const closeOf = (r: RecordView) => (typeof r.values.closeDate === 'string' ? r.values.closeDate.slice(0, 10) : null);
const probabilityOf = (r: RecordView) => {
  const p = Number(r.values.probability);
  return Number.isFinite(p) && r.values.probability !== null && r.values.probability !== undefined && r.values.probability !== '' ? p : (STAGE_PROBABILITY[String(r.values.stage)] ?? 0);
};
const daysBetween = (a: string, b: string) => Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000));

function addMonths(ym: string, n: number) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Start (inclusive) and end (exclusive) of the current quarter of the financial year. */
function fiscalQuarter(today: string, fyStartMonth: number) {
  const [y, m] = today.split('-').map(Number);
  const offset = (m - fyStartMonth + 12) % 12;
  const startMonth = ((fyStartMonth - 1 + Math.floor(offset / 3) * 3) % 12) + 1;
  const start = `${startMonth > m ? y - 1 : y}-${String(startMonth).padStart(2, '0')}`;
  const fyStartYear = m >= fyStartMonth ? y : y - 1;
  const label = `Q${Math.floor(offset / 3) + 1} FY${String(fyStartYear + 1).slice(-2)}`;
  return { start: `${start}-01`, end: `${addMonths(start, 3)}-01`, label };
}

export async function buildForecast(cu: CU, scope: 'all' | 'mine', monthsAhead = 6): Promise<Forecast> {
  const deals = await listAllRecords(cu, 'Deal', { scope: scope === 'mine' ? 'mine' : 'all' });
  const enquiries = objectAccess(cu, 'Enquiry').read ? await listAllRecords(cu, 'Enquiry', { scope: scope === 'mine' ? 'mine' : 'all' }) : null;

  const today = dateFromToday(cu.org.timezone, 0);
  const thisMonth = today.slice(0, 7);
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const quarter = fiscalQuarter(today, cu.org.fiscalYearStartMonth || 4);

  const months: MonthRow[] = Array.from({ length: monthsAhead }, (_, i) => {
    const key = addMonths(thisMonth, i);
    return { key, label: monthLabel(key), values: { Won: 0, Commit: 0, 'Best Case': 0, Pipeline: 0 }, weighted: 0, deals: 0 };
  });
  const byMonth = new Map(months.map((m) => [m.key, m]));
  const overdue = { deals: 0, amount: 0 };
  let pipeline = 0;
  let weighted = 0;
  let wonThisQuarter = 0;
  let won12 = 0;
  let lost12 = 0;
  const cycles: number[] = [];
  const reps = new Map<string, RepRow & { cycles: number[] }>();
  const rep = (r: RecordView) => {
    const id = String(r.values.ownerId || '');
    if (!reps.has(id)) reps.set(id, { ownerId: id, name: r.refNames.ownerId || 'Unassigned', openDeals: 0, pipeline: 0, won: 0, wonDeals: 0, lostDeals: 0, avgCycleDays: null, cycles: [] });
    return reps.get(id)!;
  };

  for (const d of deals.records) {
    const stage = String(d.values.stage || '');
    const amount = amountOf(d);
    const close = closeOf(d);
    const owner = rep(d);
    if (isWonStage(stage)) {
      if (close && close >= quarter.start && close < quarter.end) wonThisQuarter += amount;
      if (close && close >= yearAgo) {
        won12++;
        owner.wonDeals++;
        owner.won += amount;
        const created = typeof d.values.createdAt === 'string' ? d.values.createdAt.slice(0, 10) : d.values.createdAt instanceof Date ? d.values.createdAt.toISOString().slice(0, 10) : null;
        if (created) {
          const c = daysBetween(created, close);
          cycles.push(c);
          owner.cycles.push(c);
        }
      }
      const m = close ? byMonth.get(close.slice(0, 7)) : undefined;
      if (m) {
        m.values.Won += amount;
        m.weighted += amount;
        m.deals++;
      }
      continue;
    }
    if (isLostStage(stage)) {
      if (close && close >= yearAgo) {
        lost12++;
        owner.lostDeals++;
      }
      continue;
    }
    // Open deal.
    const category = String(d.values.forecastCategory || 'Pipeline');
    if (category === 'Omitted') continue;
    const w = (amount * probabilityOf(d)) / 100;
    pipeline += amount;
    weighted += w;
    owner.openDeals++;
    owner.pipeline += amount;
    if (close && close < today) {
      overdue.deals++;
      overdue.amount += amount;
      continue;
    }
    const m = close ? byMonth.get(close.slice(0, 7)) : undefined;
    if (!m) continue;
    const series: ForecastSeries = category === 'Commit' ? 'Commit' : category === 'Best Case' ? 'Best Case' : 'Pipeline';
    m.values[series] += amount;
    m.weighted += w;
    m.deals++;
  }

  let enquiryCount = 0;
  let converted = 0;
  for (const e of enquiries?.records ?? []) {
    const created = typeof e.values.createdAt === 'string' ? e.values.createdAt.slice(0, 10) : e.values.createdAt instanceof Date ? e.values.createdAt.toISOString().slice(0, 10) : '';
    if (created < yearAgo) continue;
    enquiryCount++;
    if (e.values.isConverted === true || e.values.status === 'Converted') converted++;
  }

  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
  return {
    months,
    overdue,
    kpis: {
      pipeline,
      weighted: Math.round(weighted),
      wonThisQuarter,
      quarterLabel: quarter.label,
      winRate: won12 + lost12 ? Math.round((won12 / (won12 + lost12)) * 100) : null,
      avgCycleDays: avg(cycles),
      enquiries: enquiryCount,
      conversionRate: enquiryCount ? Math.round((converted / enquiryCount) * 100) : null,
    },
    reps: [...reps.values()]
      .map(({ cycles: c, ...r }) => ({ ...r, avgCycleDays: avg(c) }))
      .filter((r) => r.openDeals || r.wonDeals || r.lostDeals)
      .sort((a, b) => b.won - a.won || b.pipeline - a.pipeline),
    truncated: deals.truncated || Boolean(enquiries?.truncated),
  };
}
