/**
 * Home dashboards for Finance, Operations, Marketing and People (CRM's is src/lib/crm/home.ts,
 * Fleet's src/lib/fleet/home.ts): the
 * numbers each team tracks, a trend with a forecast, and the lists that need action. Built from the
 * records the user can see, so access and sharing apply. Server-only.
 */
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { listAllRecords, type RecordView } from '@/lib/data/records';
import { dateFromToday, formatDateIN, formatINRShort } from '@/lib/india';
import { isClosedStage, isWonStage, STAGE_PROBABILITY } from '@/lib/crm/pipeline';

import type { PeriodKey } from '@/lib/fleet/period';

type CU = NonNullable<CurrentUser>;

/** Red: expired or overdue. Amber: due soon. Green: in order. Blue: information. Grey: inactive. */
export type HomeTone = 'red' | 'amber' | 'green' | 'blue' | 'grey';
export interface HomeMetric {
  key: string;
  label: string;
  value: string;
  sub?: string;
  alert?: boolean;
  href: string;
  /** Coloured tile (src/components/home/home-colour.tsx); plain when absent. */
  tone?: HomeTone;
  icon?: 'gauge' | 'fuel' | 'rupee' | 'wallet' | 'up' | 'down' | 'road';
}
/** One subject at a glance (documents, services, vehicles): counts by colour, drawn as a split bar. */
export interface HomeHealth {
  key: string;
  title: string;
  href: string;
  segments: { label: string; value: number; tone: HomeTone }[];
}
export interface HomeRow {
  id: string;
  href: string;
  name: string;
  detail?: string;
  right?: string;
  late?: boolean;
  /** A coloured dot and a coloured pill on the right. */
  tone?: HomeTone;
}
export interface HomeList {
  key: string;
  title: string;
  icon: 'alert' | 'clock' | 'calendar' | 'trend' | 'users' | 'box' | 'send' | 'check';
  href?: string;
  empty: string;
  rows: HomeRow[];
  total?: number;
}
/** Months (or weeks) of actual values followed by forecast ones. */
export interface HomeTrend {
  title: string;
  note: string;
  kind: 'currency' | 'count';
  points: { label: string; actual: number | null; forecast: number | null }[];
}
export interface AppHomeData {
  summary: string;
  /** Set by dashboards with a period filter (Fleet): the home shows the filter in place of the New buttons. */
  period?: { key: PeriodKey; from: string; to: string };
  /** Status bars shown above the numbers. */
  health?: HomeHealth[];
  metrics: HomeMetric[];
  trend: HomeTrend | null;
  lists: HomeList[];
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const num = (v: unknown) => Number(v) || 0;
const day = (v: unknown) => (typeof v === 'string' ? v.slice(0, 10) : v instanceof Date ? v.toISOString().slice(0, 10) : '');
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const top = <T>(list: T[], n: number, by: (x: T) => number) => [...list].sort((a, b) => by(b) - by(a)).slice(0, n);

async function all(cu: CU, api: string): Promise<RecordView[] | null> {
  if (!objectAccess(cu, api).read) return null;
  try {
    return (await listAllRecords(cu, api, {}, 5000)).records;
  } catch {
    return null;
  }
}

/** "2026-12" for a date string, and the months around a month. */
const monthOf = (d: string) => d.slice(0, 7);
function shiftMonth(month: string, by: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}
const monthLabel = (month: string) => new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
function daysInMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
const lastDay = (month: string) => `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
const pctChange = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);
const vs = (now: number, before: number, what = 'last month') => {
  const p = pctChange(now, before);
  return p === null ? undefined : `${p >= 0 ? '+' : ''}${p}% vs ${what}`;
};

function ctx(cu: CU) {
  const today = dateFromToday(cu.org.timezone, 0);
  return {
    today,
    month: monthOf(today),
    in7: dateFromToday(cu.org.timezone, 7),
    in30: dateFromToday(cu.org.timezone, 30),
    ago30: dateFromToday(cu.org.timezone, -30),
    ago60: dateFromToday(cu.org.timezone, -60),
    ago90: dateFromToday(cu.org.timezone, -90),
    ago365: dateFromToday(cu.org.timezone, -365),
  };
}

/** Records grouped by a label, with their count and a summed amount, largest first. */
function breakdown<T>(list: T[], label: (x: T) => string, amount: (x: T) => number = () => 0) {
  const g = new Map<string, { n: number; sum: number }>();
  for (const x of list) {
    const k = label(x) || 'Not set';
    const cur = g.get(k) ?? { n: 0, sum: 0 };
    cur.n += 1;
    cur.sum += amount(x);
    g.set(k, cur);
  }
  return [...g].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.sum - a.sum || b.n - a.n);
}
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');
/** First day of the Indian financial year (1 April) that a date falls in. */
const fyStart = (d: string) => (Number(d.slice(5, 7)) >= 4 ? `${d.slice(0, 4)}-04-01` : `${Number(d.slice(0, 4)) - 1}-04-01`);

/** Where this month's enquiries came from. */
function sourceList(enquiries: RecordView[], month: string, base: string): HomeList {
  const now = enquiries.filter((e) => monthOf(day(e.values.createdAt)) === month);
  return {
    key: 'sources',
    title: 'Where enquiries come from this month',
    icon: 'trend',
    href: `${base}/Enquiry`,
    empty: 'No enquiries yet this month.',
    rows: breakdown(now, (e) => str(e.values.source))
      .slice(0, 6)
      .map((s) => ({ id: s.name, href: `${base}/Enquiry`, name: s.name, right: `${s.n} · ${pct(s.n, now.length)}` })),
  };
}

/* ------------------------------------------------------------------ */
/* CRM: the won-revenue trend and forecast (the rest is crm/home.ts)    */
/* ------------------------------------------------------------------ */

export async function salesTrend(cu: CU): Promise<HomeTrend | null> {
  const deals = await all(cu, 'Deal');
  if (!deals) return null;
  const { month } = ctx(cu);
  const points = [];
  for (let i = -5; i <= 2; i++) {
    const m = shiftMonth(month, i);
    const won = i <= 0 ? deals.filter((d) => isWonStage(d.values.stage) && monthOf(day(d.values.closeDate)) === m).reduce((a, d) => a + num(d.values.amount), 0) : null;
    // Open deals expected to close that month, weighted by probability (overdue ones count this month).
    const expected =
      i >= 0
        ? deals
            .filter((d) => !isClosedStage(d.values.stage) && d.values.forecastCategory !== 'Omitted')
            .filter((d) => {
              const c = monthOf(day(d.values.closeDate));
              return c === m || (i === 0 && c !== '' && c < m);
            })
            .reduce((a, d) => {
              const p = d.values.probability !== undefined && d.values.probability !== null && d.values.probability !== '' ? num(d.values.probability) : (STAGE_PROBABILITY[str(d.values.stage)] ?? 0);
              return a + (num(d.values.amount) * p) / 100;
            }, 0)
        : null;
    points.push({ label: monthLabel(m), actual: won, forecast: expected });
  }
  return { title: 'Won revenue and forecast', note: 'Forecast: open deals by close date, weighted by their probability.', kind: 'currency', points };
}

/**
 * The sales and service numbers a team would otherwise build reports for: win rate, deal size,
 * pipeline by stage, top sellers, service levels and customer ratings. `inApp` keeps each to the
 * apps that show its records.
 */
export async function crmExtras(cu: CU, base: string, inApp: (k: string) => boolean): Promise<{ metrics: HomeMetric[]; lists: HomeList[] }> {
  const t = ctx(cu);
  const [deals, tickets, enquiries] = await Promise.all([inApp('Deal') ? all(cu, 'Deal') : null, inApp('Ticket') ? all(cu, 'Ticket') : null, inApp('Enquiry') ? all(cu, 'Enquiry') : null]);
  const metrics: HomeMetric[] = [];
  const lists: HomeList[] = [];

  if (deals) {
    const closed90 = deals.filter((d) => isClosedStage(d.values.stage) && day(d.values.closeDate) >= t.ago90 && day(d.values.closeDate) <= t.today);
    const won90 = closed90.filter((d) => isWonStage(d.values.stage));
    metrics.push({ key: 'winrate', label: 'Win rate, 90 days', value: pct(won90.length, closed90.length), sub: `${won90.length} won of ${closed90.length} closed`, href: `${base}/Deal` });
    const wonValue = won90.reduce((a, d) => a + num(d.values.amount), 0);
    metrics.push({ key: 'size', label: 'Average deal won, 90 days', value: won90.length ? formatINRShort(wonValue / won90.length) : '—', sub: `${formatINRShort(wonValue)} won in all`, href: `${base}/Deal` });

    const open = deals.filter((d) => !isClosedStage(d.values.stage));
    const stages = breakdown(open, (d) => str(d.values.stage), (d) => num(d.values.amount)).sort((a, b) => (STAGE_PROBABILITY[a.name] ?? 50) - (STAGE_PROBABILITY[b.name] ?? 50));
    lists.push({
      key: 'stages',
      title: 'Pipeline by stage',
      icon: 'trend',
      href: `${base}/Deal`,
      empty: 'No open deals.',
      rows: stages.map((s) => ({ id: s.name, href: `${base}/Deal`, name: s.name, detail: plural(s.n, 'deal'), right: formatINRShort(s.sum) })),
    });
    const wonMonth = deals.filter((d) => isWonStage(d.values.stage) && monthOf(day(d.values.closeDate)) === t.month);
    lists.push({
      key: 'sellers',
      title: 'Top sellers this month',
      icon: 'users',
      href: `${base}/Deal`,
      empty: 'No deals won yet this month.',
      rows: breakdown(wonMonth, (d) => d.refNames.ownerId ?? 'Unassigned', (d) => num(d.values.amount))
        .slice(0, 6)
        .map((s) => ({ id: s.name, href: `${base}/Deal`, name: s.name, detail: plural(s.n, 'deal'), right: formatINRShort(s.sum) })),
    });
  }
  if (tickets) {
    const resolved = tickets.filter((x) => day(x.values.resolvedAt) >= t.ago30 && day(x.values.createdAt));
    const hours = resolved.map((x) => (new Date(str(x.values.resolvedAt)).getTime() - new Date(str(x.values.createdAt)).getTime()) / 3_600_000).filter((h) => h >= 0);
    const avg = hours.length ? hours.reduce((a, h) => a + h, 0) / hours.length : 0;
    const inSla = resolved.filter((x) => x.values.slaBreached !== true).length;
    metrics.push({
      key: 'resolved',
      label: 'Tickets resolved, 30 days',
      value: String(resolved.length),
      sub: resolved.length ? `${avg >= 48 ? `${Math.round(avg / 24)} days` : `${Math.round(avg)} h`} average · ${pct(inSla, resolved.length)} within SLA` : 'None resolved',
      alert: resolved.length > 0 && inSla / resolved.length < 0.8,
      href: `${base}/Ticket`,
    });
    const rated = tickets.filter((x) => x.values.satisfaction && day(x.values.resolvedAt || x.values.updatedAt) >= t.ago90).map((x) => num(str(x.values.satisfaction).slice(0, 1)));
    if (rated.length) {
      const score = rated.reduce((a, r) => a + r, 0) / rated.length;
      metrics.push({ key: 'csat', label: 'Customer rating, 90 days', value: `${score.toFixed(1)} / 5`, sub: `${plural(rated.length, 'rating')} · ${pct(rated.filter((r) => r >= 4).length, rated.length)} happy`, alert: score < 3.5, href: `${base}/Ticket` });
    }
    const open = tickets.filter((x) => !['Resolved', 'Closed'].includes(str(x.values.status)));
    lists.push({
      key: 'reasons',
      title: 'Open tickets by reason',
      icon: 'alert',
      href: `${base}/Ticket`,
      empty: 'No open tickets.',
      total: open.length,
      rows: breakdown(open, (x) => str(x.values.reason) || str(x.values.ticketType)).slice(0, 6).map((s) => ({ id: s.name, href: `${base}/Ticket`, name: s.name, right: `${s.n} · ${pct(s.n, open.length)}` })),
    });
  }
  if (enquiries) lists.push(sourceList(enquiries, t.month, base));
  return { metrics, lists };
}

/* ------------------------------------------------------------------ */
/* Finance                                                             */
/* ------------------------------------------------------------------ */

const OPEN_INVOICE = (i: RecordView) => !['Paid', 'Cancelled', 'Draft'].includes(str(i.values.status)) && i.values.invoiceType !== 'Proforma' && num(i.values.balanceDue) > 0;
const ISSUED_INVOICE = (i: RecordView) => !['Cancelled', 'Draft'].includes(str(i.values.status)) && i.values.invoiceType !== 'Proforma';
const OPEN_BILL = (b: RecordView) => ['Approved', 'Partly Paid', 'On Hold'].includes(str(b.values.status)) && num(b.values.balanceDue) > 0;
const GOOD_PAYMENT = (p: RecordView) => !['Bounced', 'Refunded'].includes(str(p.values.status));
const MONTHS_PER: Record<string, number> = { Monthly: 1, Quarterly: 3, 'Half-Yearly': 6, Yearly: 12 };

export async function financeHome(cu: CU, base: string): Promise<AppHomeData> {
  const t = ctx(cu);
  const [invoices, bills, payments, subs, claims, expenses] = await Promise.all([all(cu, 'Invoice'), all(cu, 'VendorBill'), all(cu, 'Payment'), all(cu, 'Subscription'), all(cu, 'ExpenseClaim'), all(cu, 'Expense')]);
  const metrics: HomeMetric[] = [];
  const lists: HomeList[] = [];
  let cashIn = 0;
  let cashOut = 0;

  if (invoices) {
    const open = invoices.filter(OPEN_INVOICE);
    const overdue = open.filter((i) => day(i.values.dueDate) && day(i.values.dueDate) < t.today);
    const due = open.reduce((a, i) => a + num(i.values.balanceDue), 0);
    const late = overdue.reduce((a, i) => a + num(i.values.balanceDue), 0);
    metrics.push({ key: 'ar', label: 'To collect', value: formatINRShort(due), sub: overdue.length ? `${formatINRShort(late)} overdue on ${plural(overdue.length, 'invoice')}` : 'Nothing overdue', alert: overdue.length > 0, href: `${base}/Invoice` });
    const issued = invoices.filter(ISSUED_INVOICE);
    const thisMonth = issued.filter((i) => monthOf(day(i.values.invoiceDate)) === t.month).reduce((a, i) => a + num(i.values.grandTotal), 0);
    const lastMonth = issued.filter((i) => monthOf(day(i.values.invoiceDate)) === shiftMonth(t.month, -1)).reduce((a, i) => a + num(i.values.grandTotal), 0);
    metrics.push({ key: 'sales', label: 'Invoiced this month', value: formatINRShort(thisMonth), sub: vs(thisMonth, lastMonth), href: `${base}/Invoice` });
    cashIn = open.filter((i) => !day(i.values.dueDate) || day(i.values.dueDate) <= t.in30).reduce((a, i) => a + num(i.values.balanceDue), 0);
    lists.push({
      key: 'overdue',
      title: 'Overdue invoices',
      icon: 'alert',
      href: `${base}/Invoice`,
      empty: 'No overdue invoices.',
      total: overdue.length,
      rows: top(overdue, 6, (i) => num(i.values.balanceDue)).map((i) => ({ id: i.id, href: `${base}/Invoice/${i.id}`, name: `${str(i.values.name)} · ${i.refNames.customer ?? ''}`, detail: `Due ${formatDateIN(day(i.values.dueDate))}`, right: formatINRShort(num(i.values.balanceDue)), late: true })),
    });
  }
  if (payments) {
    const received = (m: string) => payments.filter((p) => GOOD_PAYMENT(p) && monthOf(day(p.values.paymentDate)) === m).reduce((a, p) => a + num(p.values.amount), 0);
    const now = received(t.month);
    metrics.push({ key: 'received', label: 'Received this month', value: formatINRShort(now), sub: vs(now, received(shiftMonth(t.month, -1))), href: `${base}/Payment` });
  }
  if (bills) {
    const open = bills.filter(OPEN_BILL);
    const overdue = open.filter((b) => day(b.values.dueDate) && day(b.values.dueDate) < t.today);
    metrics.push({
      key: 'ap',
      label: 'To pay',
      value: formatINRShort(open.reduce((a, b) => a + num(b.values.balanceDue), 0)),
      sub: overdue.length ? `${plural(overdue.length, 'bill')} overdue` : 'Nothing overdue',
      alert: overdue.length > 0,
      href: `${base}/VendorBill`,
    });
    cashOut = open.filter((b) => !day(b.values.dueDate) || day(b.values.dueDate) <= t.in30).reduce((a, b) => a + num(b.values.balanceDue), 0);
    const soon = open.filter((b) => !day(b.values.dueDate) || day(b.values.dueDate) <= t.in7).sort((a, b) => day(a.values.dueDate).localeCompare(day(b.values.dueDate)));
    lists.push({
      key: 'bills',
      title: 'Bills due this week',
      icon: 'clock',
      href: `${base}/VendorBill`,
      empty: 'No bills due in the next 7 days.',
      total: soon.length,
      rows: soon.slice(0, 6).map((b) => {
        const d = day(b.values.dueDate);
        return { id: b.id, href: `${base}/VendorBill/${b.id}`, name: `${b.refNames.vendor ?? str(b.values.name)}`, detail: d ? `${d < t.today ? 'Was due' : 'Due'} ${formatDateIN(d)}` : 'No due date', right: formatINRShort(num(b.values.balanceDue)), late: Boolean(d && d < t.today) };
      }),
    });
  }
  if (invoices && bills) {
    const net = cashIn - cashOut;
    metrics.push({ key: 'cash', label: 'Cash forecast, next 30 days', value: `${net < 0 ? '−' : '+'}${formatINRShort(Math.abs(net))}`, sub: `${formatINRShort(cashIn)} in · ${formatINRShort(cashOut)} out`, alert: net < 0, href: `${base}/Invoice` });
  }
  if (subs) {
    const mrr = subs.filter((s) => s.values.status === 'Active').reduce((a, s) => a + num(s.values.recurringAmount) / (MONTHS_PER[str(s.values.billingPeriod)] ?? 1), 0);
    const active = subs.filter((s) => s.values.status === 'Active').length;
    if (active) metrics.push({ key: 'mrr', label: 'Monthly recurring revenue', value: formatINRShort(mrr), sub: plural(active, 'active subscription'), href: `${base}/Subscription` });
  }
  if (claims) {
    const toPay = claims.filter((c) => c.values.status === 'Approved');
    if (toPay.length || objectAccess(cu, 'ExpenseClaim').edit)
      lists.push({
        key: 'claims',
        title: 'Expense claims to reimburse',
        icon: 'check',
        href: `${base}/ExpenseClaim`,
        empty: 'Nothing waiting to be reimbursed.',
        total: toPay.length,
        rows: toPay.slice(0, 6).map((c) => ({ id: c.id, href: `${base}/ExpenseClaim/${c.id}`, name: c.refNames.employee ?? str(c.values.name), detail: str(c.values.purpose), right: formatINRShort(num(c.values.toReimburse) || num(c.values.totalAmount)) })),
      });
  }

  // This month's books: GST to pay and what the business earned before tax.
  const BOOKED_BILL = (b: RecordView) => !['Draft', 'Cancelled', 'Rejected'].includes(str(b.values.status));
  const billsMonth = (bills ?? []).filter((b) => BOOKED_BILL(b) && monthOf(day(b.values.billDate)) === t.month);
  const invMonth = (invoices ?? []).filter((i) => ISSUED_INVOICE(i) && monthOf(day(i.values.invoiceDate)) === t.month);
  const expMonth = (expenses ?? []).filter((e) => monthOf(day(e.values.expenseDate)) === t.month);
  if (invoices) {
    const rcm = (r: RecordView) => r.values.reverseCharge === true && r.values.taxInTotal !== true;
    // Sales under reverse charge collect no tax; purchases under it are paid here and usually claimed back.
    const gstOut = invMonth.reduce((a, i) => a + (rcm(i) ? 0 : num(i.values.totalTax) + num(i.values.freightTax)), 0);
    const gstRcm = billsMonth.filter(rcm).reduce((a, b) => a + num(b.values.gstAmount), 0);
    const gstIn = billsMonth.filter((b) => b.values.itcEligible !== false).reduce((a, b) => a + num(b.values.gstAmount), 0) + expMonth.reduce((a, e) => a + (e.values.vendorGstin ? num(e.values.gstAmount) : 0), 0);
    const net = gstOut + gstRcm - gstIn;
    metrics.push({ key: 'gst', label: 'GST payable this month', value: net < 0 ? `${formatINRShort(-net)} credit` : formatINRShort(net), sub: `${formatINRShort(gstOut)} collected · ${gstRcm ? `${formatINRShort(gstRcm)} reverse charge · ` : ''}${formatINRShort(gstIn)} input credit`, href: `${base}/Invoice` });
    const sales = invMonth.reduce((a, i) => a + num(i.values.subtotal), 0);
    const costs = billsMonth.reduce((a, b) => a + num(b.values.taxableAmount), 0) + expMonth.reduce((a, e) => a + num(e.values.amount) - num(e.values.gstAmount), 0);
    metrics.push({ key: 'earned', label: 'Earned this month', value: `${sales - costs < 0 ? '−' : ''}${formatINRShort(Math.abs(sales - costs))}`, sub: `${formatINRShort(sales)} sales − ${formatINRShort(costs)} bills & expenses, before tax`, alert: sales - costs < 0, href: `${base}/statements` });

    // Unpaid invoices by how late they are.
    const open = invoices.filter(OPEN_INVOICE);
    const late = (i: RecordView) => {
      const d = day(i.values.dueDate);
      return d && d < t.today ? Math.floor((Date.parse(t.today) - Date.parse(d)) / 86_400_000) : 0;
    };
    const buckets: [string, (n: number) => boolean][] = [
      ['Not yet due', (n) => n === 0],
      ['1–30 days late', (n) => n >= 1 && n <= 30],
      ['31–60 days late', (n) => n > 30 && n <= 60],
      ['61–90 days late', (n) => n > 60 && n <= 90],
      ['Over 90 days late', (n) => n > 90],
    ];
    lists.push({
      key: 'ageing',
      title: 'Receivables ageing',
      icon: 'clock',
      href: `${base}/Invoice`,
      empty: 'Nothing to collect.',
      rows: open.length
        ? buckets.map(([name, test], ix) => {
            const inB = open.filter((i) => test(late(i)));
            return { id: name, href: `${base}/Invoice`, name, detail: plural(inB.length, 'invoice'), right: formatINRShort(inB.reduce((a, i) => a + num(i.values.balanceDue), 0)), late: ix >= 2 && inB.length > 0 };
          })
        : [],
    });
    const fy = fyStart(t.today);
    const fyInv = invoices.filter((i) => ISSUED_INVOICE(i) && day(i.values.invoiceDate) >= fy);
    const fyTotal = fyInv.reduce((a, i) => a + num(i.values.grandTotal), 0);
    lists.push({
      key: 'customers',
      title: `Top customers, FY ${fy.slice(0, 4)}–${String(Number(fy.slice(0, 4)) + 1).slice(2)}`,
      icon: 'users',
      href: `${base}/Invoice`,
      empty: 'No invoices this financial year.',
      rows: breakdown(fyInv, (i) => i.refNames.customer ?? '', (i) => num(i.values.grandTotal))
        .slice(0, 6)
        .map((c) => ({ id: c.name, href: `${base}/Invoice`, name: c.name, detail: `${plural(c.n, 'invoice')} · ${pct(c.sum, fyTotal)} of sales`, right: formatINRShort(c.sum) })),
    });
  }
  if (bills || expenses) {
    const spend = [
      ...(bills ?? []).filter((b) => BOOKED_BILL(b) && day(b.values.billDate) >= t.ago90).map((b) => ({ head: b.refNames.expenseHead ?? str(b.values.expenseHead), amount: num(b.values.taxableAmount) })),
      ...(expenses ?? []).filter((e) => day(e.values.expenseDate) >= t.ago90).map((e) => ({ head: e.refNames.category ?? str(e.values.category), amount: num(e.values.amount) - num(e.values.gstAmount) })),
    ];
    const total = spend.reduce((a, s) => a + s.amount, 0);
    lists.push({
      key: 'spend',
      title: 'Spending by category, 90 days',
      icon: 'trend',
      href: bills ? `${base}/VendorBill` : `${base}/Expense`,
      empty: 'No bills or expenses in the last 90 days.',
      rows: breakdown(spend, (s) => s.head, (s) => s.amount)
        .slice(0, 6)
        .map((s) => ({ id: s.name, href: bills ? `${base}/VendorBill` : `${base}/Expense`, name: s.name, detail: pct(s.sum, total), right: formatINRShort(s.sum) })),
    });
  }

  // Money in: received per month, then open invoices by due month (overdue ones count this month).
  let trend: HomeTrend | null = null;
  if (payments && invoices) {
    const open = invoices.filter(OPEN_INVOICE);
    const points = [];
    for (let i = -5; i <= 2; i++) {
      const m = shiftMonth(t.month, i);
      const actual = i <= 0 ? payments.filter((p) => GOOD_PAYMENT(p) && monthOf(day(p.values.paymentDate)) === m).reduce((a, p) => a + num(p.values.amount), 0) : null;
      const forecast =
        i >= 0
          ? open
              .filter((x) => {
                const d = monthOf(day(x.values.dueDate) || t.today);
                return d === m || (i === 0 && d < m);
              })
              .reduce((a, x) => a + num(x.values.balanceDue), 0)
          : null;
      points.push({ label: monthLabel(m), actual, forecast });
    }
    trend = { title: 'Money in: received and due', note: 'Expected: unpaid invoices by due date; overdue ones count in this month.', kind: 'currency', points };
  }
  return { summary: 'Cash, receivables and payables at a glance.', metrics, trend, lists };
}

/* ------------------------------------------------------------------ */
/* Operations                                                          */
/* ------------------------------------------------------------------ */

const SO_OPEN = ['Confirmed', 'In Production', 'Ready to Dispatch', 'Partially Dispatched'];
const PO_OPEN = ['Sent', 'Confirmed', 'Partly Received'];
const WO_OPEN = ['Confirmed', 'Materials Issued', 'In Progress'];
const MR_OPEN = ['New', 'In Progress', 'Waiting for Parts'];

export async function operationsHome(cu: CU, base: string): Promise<AppHomeData> {
  const t = ctx(cu);
  const [products, sos, pos, wos, alerts, maint, moves] = await Promise.all([all(cu, 'Product'), all(cu, 'SalesOrder'), all(cu, 'PurchaseOrder'), all(cu, 'WorkOrder'), all(cu, 'QualityAlert'), all(cu, 'MaintenanceRequest'), all(cu, 'StockMove')]);
  const metrics: HomeMetric[] = [];
  const lists: HomeList[] = [];

  if (products) {
    const goods = products.filter((p) => p.values.productType !== 'Service' && p.values.isActive !== false);
    const value = goods.reduce((a, p) => a + Math.max(0, num(p.values.stockOnHand)) * num(p.values.costPrice), 0);
    const low = goods.filter((p) => num(p.values.reorderLevel) > 0 && num(p.values.stockOnHand) <= num(p.values.reorderLevel));
    const out = low.filter((p) => num(p.values.stockOnHand) <= 0).length;
    metrics.push({ key: 'value', label: 'Stock value', value: formatINRShort(value), sub: `${plural(goods.filter((p) => num(p.values.stockOnHand) > 0).length, 'item')} in stock`, href: `${base}/inventory?view=valuation` });
    metrics.push({ key: 'low', label: 'Below reorder level', value: String(low.length), sub: out ? `${out} out of stock` : 'None out of stock', alert: out > 0, href: `${base}/inventory?view=forecast` });
    lists.push({
      key: 'low',
      title: 'Running low',
      icon: 'box',
      href: `${base}/inventory?view=forecast`,
      empty: 'Everything is above its reorder level.',
      total: low.length,
      rows: [...low]
        .sort((a, b) => num(a.values.stockOnHand) / num(a.values.reorderLevel) - num(b.values.stockOnHand) / num(b.values.reorderLevel))
        .slice(0, 6)
        .map((p) => ({ id: p.id, href: `${base}/Product/${p.id}`, name: str(p.values.name), detail: str(p.values.sku), right: `${num(p.values.stockOnHand)} / ${num(p.values.reorderLevel)} ${str(p.values.unit)}`.trim(), late: num(p.values.stockOnHand) <= 0 })),
    });
  }
  if (sos) {
    const open = sos.filter((s) => SO_OPEN.includes(str(s.values.status)));
    const late = open.filter((s) => day(s.values.expectedDelivery) && day(s.values.expectedDelivery) < t.today);
    metrics.push({ key: 'dispatch', label: 'Orders to dispatch', value: String(open.length), sub: late.length ? `${late.length} late` : 'None late', alert: late.length > 0, href: `${base}/SalesOrder` });
    lists.push({
      key: 'late',
      title: 'Late deliveries',
      icon: 'alert',
      href: `${base}/SalesOrder`,
      empty: 'No orders past their delivery date.',
      total: late.length,
      rows: [...late]
        .sort((a, b) => day(a.values.expectedDelivery).localeCompare(day(b.values.expectedDelivery)))
        .slice(0, 6)
        .map((s) => ({ id: s.id, href: `${base}/SalesOrder/${s.id}`, name: `${str(s.values.name)} · ${s.refNames.customer ?? ''}`, detail: str(s.values.status), right: `Due ${formatDateIN(day(s.values.expectedDelivery))}`, late: true })),
    });
  }
  if (pos) {
    const open = pos.filter((p) => PO_OPEN.includes(str(p.values.status)));
    const late = open.filter((p) => day(p.values.expectedDate) && day(p.values.expectedDate) < t.today);
    lists.push({
      key: 'latepo',
      title: 'Late purchase orders',
      icon: 'alert',
      href: `${base}/PurchaseOrder`,
      empty: 'No purchases past their expected date.',
      total: late.length,
      rows: [...late]
        .sort((a, b) => day(a.values.expectedDate).localeCompare(day(b.values.expectedDate)))
        .slice(0, 6)
        .map((p) => ({ id: p.id, href: `${base}/PurchaseOrder/${p.id}`, name: `${str(p.values.name)} · ${p.refNames.vendor ?? ''}`, detail: str(p.values.status), right: `Due ${formatDateIN(day(p.values.expectedDate))}`, late: true })),
    });
    metrics.push({ key: 'po', label: 'Purchases on the way', value: formatINRShort(open.reduce((a, p) => a + num(p.values.grandTotal), 0)), sub: `${plural(open.length, 'order')}${late.length ? ` · ${late.length} late` : ''}`, alert: late.length > 0, href: `${base}/PurchaseOrder` });
  }
  if (wos) {
    const open = wos.filter((w) => WO_OPEN.includes(str(w.values.status)));
    const late = open.filter((w) => day(w.values.plannedEnd) && day(w.values.plannedEnd) < t.today);
    metrics.push({ key: 'wo', label: 'Work orders in production', value: String(open.length), sub: late.length ? `${late.length} behind plan` : 'All on plan', alert: late.length > 0, href: `${base}/manufacturing` });
    const week = open.filter((w) => day(w.values.plannedEnd) && day(w.values.plannedEnd) <= t.in7).sort((a, b) => day(a.values.plannedEnd).localeCompare(day(b.values.plannedEnd)));
    lists.push({
      key: 'wo',
      title: 'Work orders due this week',
      icon: 'clock',
      href: `${base}/manufacturing`,
      empty: 'No work orders due in the next 7 days.',
      total: week.length,
      rows: week.slice(0, 6).map((w) => ({
        id: w.id,
        href: `${base}/WorkOrder/${w.id}`,
        name: `${str(w.values.name)} · ${w.refNames.product ?? ''}`,
        detail: `${num(w.values.producedQty)} of ${num(w.values.quantity)} made · ${str(w.values.status)}`,
        right: formatDateIN(day(w.values.plannedEnd)),
        late: day(w.values.plannedEnd) < t.today,
      })),
    });
  }
  if (alerts || maint) {
    const openAlerts = (alerts ?? []).filter((a) => a.values.stage !== 'Closed');
    const openMaint = (maint ?? []).filter((m) => MR_OPEN.includes(str(m.values.stage)));
    const stopped = openMaint.filter((m) => m.values.machineStopped === true).length;
    metrics.push({
      key: 'quality',
      label: 'Quality & maintenance',
      value: String(openAlerts.length + openMaint.length),
      sub: stopped ? `${stopped} machine${stopped > 1 ? 's' : ''} stopped` : `${plural(openAlerts.length, 'quality alert')} · ${openMaint.length} repairs`,
      alert: stopped > 0 || openAlerts.some((a) => a.values.severity === 'Critical'),
      href: alerts ? `${base}/QualityAlert` : `${base}/MaintenanceRequest`,
    });
  }

  if (moves) {
    const done = moves.filter((m) => !['Cancelled', 'Draft'].includes(str(m.values.status)));
    const shipped = (from: string, to: string) => done.filter((m) => m.values.moveType === 'Delivery' && day(m.values.moveDate) >= from && day(m.values.moveDate) < to);
    const value = (list: RecordView[]) => list.reduce((a, m) => a + Math.abs(num(m.values.value) || num(m.values.quantity) * num(m.values.unitCost)), 0);
    const now = shipped(t.ago30, t.in7);
    metrics.push({ key: 'shipped', label: 'Shipped, 30 days', value: formatINRShort(value(now)), sub: vs(value(now), value(shipped(t.ago60, t.ago30)), 'the 30 days before') ?? plural(now.length, 'delivery', 'deliveries'), href: `${base}/inventory?view=moves` });
    const scrap = done.filter((m) => m.values.moveType === 'Scrap' && day(m.values.moveDate) >= t.ago30);
    if (scrap.length) metrics.push({ key: 'scrap', label: 'Scrapped, 30 days', value: formatINRShort(value(scrap)), sub: plural(scrap.length, 'scrap entry', 'scrap entries'), alert: value(scrap) > value(now) * 0.02, href: `${base}/inventory?view=scrap` });
    const out90 = shipped(t.ago90, t.in7);
    lists.push({
      key: 'movers',
      title: 'Top products shipped, 90 days',
      icon: 'box',
      href: `${base}/inventory?view=moves`,
      empty: 'Nothing shipped in the last 90 days.',
      rows: breakdown(out90, (m) => m.refNames.product ?? '', (m) => Math.abs(num(m.values.quantity)))
        .slice(0, 6)
        .map((x) => ({ id: x.name, href: `${base}/inventory?view=moves`, name: x.name, detail: plural(x.n, 'delivery', 'deliveries'), right: `${Math.round(x.sum * 100) / 100} units` })),
    });
  }

  // Dispatch workload: open sales orders by delivery week, late ones first.
  let trend: HomeTrend | null = null;
  if (sos) {
    const open = sos.filter((s) => SO_OPEN.includes(str(s.values.status)));
    const weekStart = (offset: number) => dateFromToday(cu.org.timezone, offset * 7);
    const points: HomeTrend['points'] = [{ label: 'Late', actual: open.filter((s) => day(s.values.expectedDelivery) && day(s.values.expectedDelivery) < t.today).length, forecast: null }];
    for (let w = 0; w < 6; w++) {
      const from = weekStart(w);
      const to = weekStart(w + 1);
      points.push({ label: w === 0 ? 'Next 7 days' : `Wk of ${formatDateIN(from).replace(/ \d{4}$/, '')}`, actual: null, forecast: open.filter((s) => day(s.values.expectedDelivery) >= from && day(s.values.expectedDelivery) < to).length });
    }
    trend = { title: 'Orders to dispatch, by week', note: 'Open sales orders by expected delivery date.', kind: 'count', points };
  }
  return { summary: 'Stock, orders, production and quality at a glance.', metrics, trend, lists };
}

/* ------------------------------------------------------------------ */
/* Marketing                                                           */
/* ------------------------------------------------------------------ */

export async function marketingHome(cu: CU, base: string): Promise<AppHomeData> {
  const t = ctx(cu);
  const [enquiries, emails, campaigns, journeys, posts, sms, wa] = await Promise.all([
    all(cu, 'Enquiry'),
    all(cu, 'EmailCampaign'),
    all(cu, 'Campaign'),
    all(cu, 'MarketingJourney'),
    all(cu, 'SocialPost'),
    all(cu, 'SmsCampaign'),
    all(cu, 'WhatsappCampaign'),
  ]);
  const metrics: HomeMetric[] = [];
  const lists: HomeList[] = [];
  let trend: HomeTrend | null = null;

  if (enquiries) {
    const created = (e: RecordView) => day(e.values.createdAt);
    const inMonth = (m: string) => enquiries.filter((e) => monthOf(created(e)) === m).length;
    const now = inMonth(t.month);
    const dayNo = Number(t.today.slice(8, 10));
    const projected = Math.round((now / dayNo) * daysInMonth(t.month));
    metrics.push({ key: 'enq', label: 'New enquiries this month', value: String(now), sub: `On track for ${projected}${vs(projected, inMonth(shiftMonth(t.month, -1))) ? ` · ${vs(projected, inMonth(shiftMonth(t.month, -1)))}` : ''}`, href: `${base}/Enquiry` });
    const recent = enquiries.filter((e) => created(e) >= t.ago90);
    const converted = recent.filter((e) => e.values.isConverted === true || e.values.status === 'Converted').length;
    metrics.push({ key: 'conv', label: 'Enquiry to customer, 90 days', value: recent.length ? `${Math.round((converted / recent.length) * 100)}%` : '—', sub: `${converted} of ${recent.length} converted`, href: `${base}/Enquiry` });

    // Monthly enquiries; this month splits into so far + the rest at the current pace; next month at the 3-month average.
    const points = [];
    for (let i = -5; i <= 1; i++) {
      const m = shiftMonth(t.month, i);
      if (i < 0) points.push({ label: monthLabel(m), actual: inMonth(m), forecast: null });
      else if (i === 0) points.push({ label: monthLabel(m), actual: now, forecast: Math.max(0, projected - now) });
      else points.push({ label: monthLabel(m), actual: null, forecast: Math.round((inMonth(shiftMonth(t.month, -1)) + inMonth(shiftMonth(t.month, -2)) + inMonth(shiftMonth(t.month, -3))) / 3) });
    }
    trend = { title: 'New enquiries and forecast', note: 'This month at the current pace; next month at the average of the last three.', kind: 'count', points };

    lists.push(sourceList(enquiries, t.month, base));
    const funnel = ['New', 'Contacted', 'Qualified', 'Converted', 'Not Interested'];
    lists.push({
      key: 'funnel',
      title: 'Enquiry funnel, 90 days',
      icon: 'trend',
      href: `${base}/Enquiry`,
      empty: 'No enquiries in the last 90 days.',
      rows: recent.length
        ? funnel.map((s) => {
            const n = recent.filter((e) => (s === 'Converted' ? e.values.isConverted === true || e.values.status === 'Converted' : e.values.status === s && e.values.isConverted !== true)).length;
            return { id: s, href: `${base}/Enquiry`, name: s, right: `${n} · ${pct(n, recent.length)}` };
          })
        : [],
    });
  }
  if (emails) {
    const sent = emails.filter((e) => e.values.status === 'Sent' && day(e.values.scheduledAt) >= t.ago30);
    const s = sent.reduce((a, e) => a + num(e.values.sentCount), 0);
    const delivered = sent.reduce((a, e) => a + num(e.values.deliveredCount), 0) || s;
    const opened = sent.reduce((a, e) => a + num(e.values.openedCount), 0);
    const clicked = sent.reduce((a, e) => a + num(e.values.clickedCount), 0);
    metrics.push({
      key: 'email',
      label: 'Emails sent, 30 days',
      value: s.toLocaleString('en-IN'),
      sub: delivered ? `${Math.round((opened / delivered) * 100)}% opened · ${Math.round((clicked / delivered) * 1000) / 10}% clicked` : 'No campaigns sent',
      href: `${base}/mailings`,
    });
  }
  if (campaigns) {
    const active = campaigns.filter((c) => c.values.status === 'Active');
    const budget = active.reduce((a, c) => a + num(c.values.budget), 0);
    const spent = active.reduce((a, c) => a + num(c.values.actualCost), 0);
    metrics.push({ key: 'camp', label: 'Active campaigns', value: String(active.length), sub: budget ? `${formatINRShort(spent)} of ${formatINRShort(budget)} spent` : `${formatINRShort(spent)} spent`, alert: budget > 0 && spent > budget, href: `${base}/Campaign` });
    const recent = campaigns.filter((c) => ['Active', 'Completed'].includes(str(c.values.status)) && (!day(c.values.startDate) || day(c.values.startDate) >= t.ago90));
    const cost = recent.reduce((a, c) => a + num(c.values.actualCost), 0);
    const got = recent.reduce((a, c) => a + num(c.values.enquiryCount), 0);
    if (got) metrics.push({ key: 'cpe', label: 'Cost per enquiry, 90 days', value: formatINRShort(cost / got), sub: `${got} enquiries from campaigns`, href: `${base}/Campaign` });
    lists.push({
      key: 'best',
      title: 'Campaigns bringing in enquiries',
      icon: 'trend',
      href: `${base}/Campaign`,
      empty: 'No campaigns with enquiries yet.',
      rows: top(
        campaigns.filter((c) => num(c.values.enquiryCount) > 0),
        6,
        (c) => num(c.values.enquiryCount),
      ).map((c) => ({ id: c.id, href: `${base}/Campaign/${c.id}`, name: str(c.values.name), detail: `${num(c.values.convertedCount)} converted · ${str(c.values.status)}`, right: plural(num(c.values.enquiryCount), 'enquiry', 'enquiries') })),
    });
  }
  if (journeys) {
    const active = journeys.filter((j) => j.values.status === 'Active');
    metrics.push({ key: 'journeys', label: 'Journeys running', value: String(active.length), sub: `${active.reduce((a, j) => a + num(j.values.enrolled), 0).toLocaleString('en-IN')} enrolled · ${active.reduce((a, j) => a + num(j.values.converted), 0)} converted`, href: `${base}/MarketingJourney` });
  }
  // Everything scheduled to go out, soonest first.
  const queued = [
    ...(emails ?? []).map((r) => ({ r, api: 'EmailCampaign', kind: 'Email', name: str(r.values.subject) || str(r.values.name) })),
    ...(sms ?? []).map((r) => ({ r, api: 'SmsCampaign', kind: 'SMS', name: str(r.values.name) })),
    ...(wa ?? []).map((r) => ({ r, api: 'WhatsappCampaign', kind: 'WhatsApp', name: str(r.values.name) })),
    ...(posts ?? []).map((r) => ({ r, api: 'SocialPost', kind: 'Social post', name: str(r.values.name) })),
  ]
    .filter((x) => x.r.values.status === 'Scheduled')
    .sort((a, b) => str(a.r.values.scheduledAt).localeCompare(str(b.r.values.scheduledAt)));
  if (emails || posts || sms || wa)
    lists.push({
      key: 'queue',
      title: 'Going out next',
      icon: 'send',
      empty: 'Nothing scheduled.',
      total: queued.length,
      rows: queued.slice(0, 6).map((x) => ({ id: x.r.id, href: `${base}/${x.api}/${x.r.id}`, name: x.name || '(untitled)', detail: x.kind, right: x.r.values.scheduledAt ? formatDateIN(day(x.r.values.scheduledAt)) : '' })),
    });
  return { summary: 'Enquiries, campaigns and what goes out next.', metrics, trend, lists };
}

/* ------------------------------------------------------------------ */
/* People                                                              */
/* ------------------------------------------------------------------ */

const ON_ROLL = ['Active', 'On Probation', 'On Notice'];
const IN_PIPELINE = ['New', 'Screening', 'Interview', 'Technical Round', 'HR Round', 'Offer Made'];

export async function peopleHome(cu: CU, base: string): Promise<AppHomeData> {
  const t = ctx(cu);
  const [emps, leave, runs, jobs, applicants, claims] = await Promise.all([all(cu, 'Employee'), all(cu, 'LeaveRequest'), all(cu, 'PayrollRun'), all(cu, 'JobOpening'), all(cu, 'Applicant'), all(cu, 'ExpenseClaim')]);
  const metrics: HomeMetric[] = [];
  const lists: HomeList[] = [];
  let trend: HomeTrend | null = null;

  if (emps) {
    const onRoll = emps.filter((e) => ON_ROLL.includes(str(e.values.status)));
    const joined = emps.filter((e) => monthOf(day(e.values.dateOfJoining)) === t.month).length;
    const left = emps.filter((e) => monthOf(day(e.values.lastWorkingDay)) === t.month && !ON_ROLL.includes(str(e.values.status))).length;
    metrics.push({ key: 'head', label: 'Headcount', value: String(onRoll.length), sub: `+${joined} joined · −${left} left this month`, href: `${base}/hr` });
    const leftYear = emps.filter((e) => !ON_ROLL.includes(str(e.values.status)) && day(e.values.lastWorkingDay) >= t.ago365 && day(e.values.lastWorkingDay) <= t.today).length;
    const startYear = emps.filter((e) => day(e.values.dateOfJoining) && day(e.values.dateOfJoining) <= t.ago365 && (!day(e.values.lastWorkingDay) || day(e.values.lastWorkingDay) > t.ago365)).length;
    const avgHead = (startYear + onRoll.length) / 2;
    const tenure = onRoll.filter((e) => day(e.values.dateOfJoining)).map((e) => (Date.parse(t.today) - Date.parse(day(e.values.dateOfJoining))) / (365.25 * 86_400_000));
    metrics.push({
      key: 'attrition',
      label: 'Attrition, 12 months',
      value: avgHead ? `${Math.round((leftYear / avgHead) * 100)}%` : '—',
      sub: `${plural(leftYear, 'person', 'people')} left${tenure.length ? ` · average tenure ${(tenure.reduce((a, x) => a + x, 0) / tenure.length).toFixed(1)} yrs` : ''}`,
      alert: avgHead > 0 && leftYear / avgHead > 0.2,
      href: `${base}/Employee`,
    });
    const cost = onRoll.reduce((a, e) => a + num(e.values.monthlyCtc), 0);
    if (cost) metrics.push({ key: 'ctc', label: 'Monthly salary cost (CTC)', value: formatINRShort(cost), sub: `${formatINRShort(cost / Math.max(1, onRoll.length))} per person`, href: `${base}/payroll` });
    lists.push({
      key: 'depts',
      title: 'Headcount by department',
      icon: 'users',
      href: `${base}/hr`,
      empty: 'Nobody on the rolls yet.',
      rows: breakdown(onRoll, (e) => e.refNames.department ?? '', (e) => num(e.values.monthlyCtc))
        .sort((a, b) => b.n - a.n)
        .slice(0, 8)
        .map((d) => ({ id: d.name, href: `${base}/hr`, name: d.name, detail: cost ? `${formatINRShort(d.sum)} a month` : undefined, right: `${d.n} · ${pct(d.n, onRoll.length)}` })),
    });

    // On the rolls at each month end: joined by then and not gone by then. Ahead: notice periods ending and accepted offers joining.
    const onRollAt = (d: string) => emps.filter((e) => day(e.values.dateOfJoining) && day(e.values.dateOfJoining) <= d && (!day(e.values.lastWorkingDay) || day(e.values.lastWorkingDay) > d) && (ON_ROLL.includes(str(e.values.status)) || day(e.values.lastWorkingDay))).length;
    const joining = (applicants ?? []).filter((a) => ['Offer Made', 'Hired'].includes(str(a.values.stage)) && !a.values.employee && day(a.values.joiningDate) > t.today);
    const points = [];
    for (let i = -5; i <= 2; i++) {
      const m = shiftMonth(t.month, i);
      if (i <= 0) points.push({ label: monthLabel(m), actual: i === 0 ? onRoll.length : onRollAt(lastDay(m)), forecast: null });
      else {
        const end = lastDay(m);
        const leaving = onRoll.filter((e) => day(e.values.lastWorkingDay) && day(e.values.lastWorkingDay) <= end).length;
        points.push({ label: monthLabel(m), actual: null, forecast: onRoll.length - leaving + joining.filter((a) => day(a.values.joiningDate) <= end).length });
      }
    }
    trend = { title: 'Headcount and outlook', note: 'Outlook: notice periods ending and accepted offers by joining date.', kind: 'count', points };

    // Coming up: joinings, last days, birthdays and work anniversaries in the next two weeks.
    const in14 = dateFromToday(cu.org.timezone, 14);
    const next = (mmdd: string) => {
      const y = Number(t.today.slice(0, 4));
      const d = `${y}-${mmdd}`;
      return d >= t.today ? d : `${y + 1}-${mmdd}`;
    };
    const events: (HomeRow & { at: string })[] = [];
    for (const e of onRoll) {
      const name = str(e.values.name);
      const href = `${base}/Employee/${e.id}`;
      const lwd = day(e.values.lastWorkingDay);
      if (lwd && lwd >= t.today && lwd <= in14) events.push({ id: `${e.id}-l`, href, name, detail: 'Last working day', right: formatDateIN(lwd), at: lwd });
      const doj = day(e.values.dateOfJoining);
      if (doj && doj >= t.today && doj <= in14) events.push({ id: `${e.id}-j`, href, name, detail: 'Joins', right: formatDateIN(doj), at: doj });
      else if (doj && doj < t.today) {
        const a = next(doj.slice(5));
        const years = Number(a.slice(0, 4)) - Number(doj.slice(0, 4));
        if (a <= in14 && years > 0) events.push({ id: `${e.id}-a`, href, name, detail: `${plural(years, 'year')} with you`, right: formatDateIN(a), at: a });
      }
      const dob = day(e.values.dateOfBirth);
      if (dob) {
        const b = next(dob.slice(5));
        if (b <= in14) events.push({ id: `${e.id}-b`, href, name, detail: 'Birthday', right: formatDateIN(b), at: b });
      }
    }
    for (const a of joining.filter((x) => day(x.values.joiningDate) <= in14)) events.push({ id: `${a.id}-n`, href: `${base}/Applicant/${a.id}`, name: str(a.values.name), detail: 'New joiner', right: formatDateIN(day(a.values.joiningDate)), at: day(a.values.joiningDate) });
    lists.push({ key: 'soon', title: 'Coming up in two weeks', icon: 'calendar', empty: 'No joinings, last days, birthdays or anniversaries.', total: events.length, rows: events.sort((a, b) => a.at.localeCompare(b.at)).slice(0, 8).map(({ at: _a, ...r }) => (void _a, r)) });
  }
  if (leave) {
    const out = leave.filter((l) => l.values.status === 'Approved' && day(l.values.fromDate) <= t.today && day(l.values.toDate) >= t.today);
    const pending = leave.filter((l) => l.values.status === 'Submitted');
    metrics.push({ key: 'out', label: 'Out today', value: String(out.length), sub: out.length ? out.slice(0, 2).map((l) => l.refNames.employee).filter(Boolean).join(', ') + (out.length > 2 ? '…' : '') : 'Everyone is in', href: `${base}/timeoff` });
    metrics.push({ key: 'leave', label: 'Leave to approve', value: String(pending.length), sub: `${pending.reduce((a, l) => a + num(l.values.days), 0)} days requested`, alert: pending.some((l) => day(l.values.fromDate) <= t.in7), href: `${base}/timeoff` });
    const week = leave.filter((l) => l.values.status === 'Approved' && day(l.values.toDate) >= t.today && day(l.values.fromDate) <= t.in7).sort((a, b) => day(a.values.fromDate).localeCompare(day(b.values.fromDate)));
    lists.push({
      key: 'away',
      title: 'Away this week',
      icon: 'users',
      href: `${base}/timeoff`,
      empty: 'Nobody is on leave this week.',
      total: week.length,
      rows: week.slice(0, 6).map((l) => ({ id: l.id, href: `${base}/LeaveRequest/${l.id}`, name: l.refNames.employee ?? str(l.values.name), detail: l.refNames.leaveType ?? '', right: day(l.values.fromDate) === day(l.values.toDate) ? formatDateIN(day(l.values.fromDate)) : `${formatDateIN(day(l.values.fromDate))} – ${formatDateIN(day(l.values.toDate))}` })),
    });
  }
  if (runs) {
    const paid = runs.filter((r) => ['Approved', 'Paid'].includes(str(r.values.status))).sort((a, b) => day(b.values.periodEnd).localeCompare(day(a.values.periodEnd)))[0];
    const next = runs.filter((r) => ['Draft', 'Processing'].includes(str(r.values.status))).sort((a, b) => day(a.values.payDate).localeCompare(day(b.values.payDate)))[0];
    metrics.push({
      key: 'payroll',
      label: 'Last payroll (net)',
      value: paid ? formatINRShort(num(paid.values.totalNet)) : '—',
      sub: next?.values.payDate ? `Next pay day ${formatDateIN(day(next.values.payDate))}` : paid ? `${plural(num(paid.values.payslipCount), 'payslip')}` : 'No payroll run yet',
      href: `${base}/payroll`,
    });
  }
  if (jobs) {
    const open = jobs.filter((j) => j.values.status === 'Open');
    const inPipe = (applicants ?? []).filter((a) => IN_PIPELINE.includes(str(a.values.stage)));
    metrics.push({ key: 'hiring', label: 'Open positions', value: String(open.reduce((a, j) => a + Math.max(1, num(j.values.openings)), 0)), sub: `${plural(inPipe.length, 'candidate')} in the pipeline`, href: `${base}/JobOpening` });
  }
  if (claims || leave) {
    const waiting = [
      ...(leave ?? []).filter((l) => l.values.status === 'Submitted').map((l) => ({ id: l.id, href: `${base}/LeaveRequest/${l.id}`, name: l.refNames.employee ?? str(l.values.name), detail: `Leave · ${num(l.values.days)} day${num(l.values.days) === 1 ? '' : 's'} from ${formatDateIN(day(l.values.fromDate))}`, when: day(l.values.fromDate) })),
      ...(claims ?? []).filter((c) => c.values.status === 'Submitted').map((c) => ({ id: c.id, href: `${base}/ExpenseClaim/${c.id}`, name: c.refNames.employee ?? str(c.values.name), detail: `Expense claim · ${formatINRShort(num(c.values.totalAmount))}`, when: day(c.values.submittedOn) })),
    ].sort((a, b) => a.when.localeCompare(b.when));
    if (claims) {
      const sub = claims.filter((c) => c.values.status === 'Submitted');
      metrics.push({ key: 'claims', label: 'Claims to approve', value: String(sub.length), sub: formatINRShort(sub.reduce((a, c) => a + num(c.values.totalAmount), 0)), href: `${base}/ExpenseClaim` });
    }
    lists.push({ key: 'approve', title: 'Waiting for approval', icon: 'check', empty: 'Nothing waiting. Well done!', total: waiting.length, rows: waiting.slice(0, 6).map(({ when: _w, ...r }) => (void _w, r)) });
  }
  return { summary: 'Your team, time off, payroll and hiring at a glance.', metrics, trend, lists };
}

export async function appHome(cu: CU, app: string, base: string, filter: { period?: unknown; from?: unknown; to?: unknown } = {}): Promise<AppHomeData | null> {
  if (app === 'finance') return financeHome(cu, base);
  if (app === 'operations') return operationsHome(cu, base);
  if (app === 'marketing') return marketingHome(cu, base);
  if (app === 'people') return peopleHome(cu, base);
  if (app === 'fleet') return (await import('@/lib/fleet/home')).fleetHome(cu, base, filter);
  return null;
}
