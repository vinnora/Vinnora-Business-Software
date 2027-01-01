/**
 * The period a dashboard shows: today, this or last week, month or year, or custom dates. A week runs
 * Monday to Sunday and a year is the Indian financial year (1 April to 31 March). Client-safe.
 */
export const PERIODS = [
  ['today', 'Today'],
  ['this_week', 'This Week'],
  ['this_month', 'This Month'],
  ['last_week', 'Last Week'],
  ['last_month', 'Last Month'],
  ['this_year', 'This Year'],
  ['last_year', 'Last Year'],
  ['custom', 'Custom'],
] as const;
export type PeriodKey = (typeof PERIODS)[number][0];
/** The choices every home dashboard offers (older links to last week or last year still work). */
export const DASHBOARD_PERIODS = PERIODS.filter(([k]) => ['today', 'this_week', 'this_month', 'last_month', 'this_year', 'custom'].includes(k));
export const DEFAULT_PERIOD: PeriodKey = 'this_month';

export interface Period {
  key: PeriodKey;
  label: string;
  /** In a sentence: "this month", "in the selected dates". */
  phrase: string;
  /** What it is compared with: "last month", "the days before". */
  previous: string;
  from: string;
  to: string;
  /** The period just before it, of the same kind or length. */
  prevFrom: string;
  prevTo: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => iso(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000));
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
function addMonths(ym: string, n: number) {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
const monthEnd = (ym: string) => addDays(`${addMonths(ym, 1)}-01`, -1);
/** The year the financial year of a date starts in. */
const fyYear = (day: string) => (Number(day.slice(5, 7)) >= 4 ? Number(day.slice(0, 4)) : Number(day.slice(0, 4)) - 1);

export function resolvePeriod(input: { period?: unknown; from?: unknown; to?: unknown }, today: string): Period {
  const wanted = PERIODS.find(([k]) => k === input.period)?.[0] ?? DEFAULT_PERIOD;
  const key: PeriodKey = wanted === 'custom' && !(isDay(input.from) && isDay(input.to) && input.from <= input.to) ? DEFAULT_PERIOD : wanted;
  const label = PERIODS.find(([k]) => k === key)![1];
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const ym = today.slice(0, 7);
  const fy = fyYear(today);
  const make = (from: string, to: string, prevFrom: string, prevTo: string, phrase: string, previous: string): Period => ({ key, label, phrase, previous, from, to, prevFrom, prevTo });
  switch (key) {
    case 'today':
      return make(today, today, addDays(today, -1), addDays(today, -1), 'today', 'yesterday');
    case 'this_week':
      return make(monday, addDays(monday, 6), addDays(monday, -7), addDays(monday, -1), 'this week', 'last week');
    case 'last_week':
      return make(addDays(monday, -7), addDays(monday, -1), addDays(monday, -14), addDays(monday, -8), 'last week', 'the week before');
    case 'last_month':
      return make(`${addMonths(ym, -1)}-01`, monthEnd(addMonths(ym, -1)), `${addMonths(ym, -2)}-01`, monthEnd(addMonths(ym, -2)), 'last month', 'the month before');
    case 'this_year':
      return make(`${fy}-04-01`, `${fy + 1}-03-31`, `${fy - 1}-04-01`, `${fy}-03-31`, 'this year', 'last year');
    case 'last_year':
      return make(`${fy - 1}-04-01`, `${fy}-03-31`, `${fy - 2}-04-01`, `${fy - 1}-03-31`, 'last year', 'the year before');
    case 'custom': {
      const from = input.from as string;
      const to = input.to as string;
      const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
      return make(from, to, addDays(from, -days), addDays(from, -1), 'in the selected dates', `the ${days} days before`);
    }
    default:
      return make(`${ym}-01`, monthEnd(ym), `${addMonths(ym, -1)}-01`, monthEnd(addMonths(ym, -1)), 'this month', 'last month');
  }
}
