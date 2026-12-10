/**
 * Sales reporting beyond the pipeline: a KPI dashboard (invoiced, collected, MRR, churn, CAC…), an
 * overview of activities and next actions, and order and invoice analysis grouped by product type,
 * salesperson, country, team and more. Reads through the record service, so each person sees only
 * what they may see. Server-only.
 */
import { and, eq } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { listAllRecords, type RecordView } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { isId, num, rawRecords, str } from '@/lib/finance/system';
import { periodMonths } from './analysis';

type CU = NonNullable<CurrentUser>;

export interface ReportFilters {
  months: number;
  team?: string;
  owner?: string;
}

async function all(cu: CU, object: string): Promise<RecordView[]> {
  if (!objectAccess(cu, object).read) return [];
  try {
    return (await listAllRecords(cu, object, {}, 20000)).records;
  } catch {
    return [];
  }
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const monthOf = (d: unknown) => str(d).slice(0, 7);
const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
const monthEnd = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
};
const PERIOD: Record<string, number> = { Quarterly: 3, 'Half-Yearly': 6, Yearly: 12 };
/** Per month: the plan and its options, yearly plans counting a twelfth. */
export const subscriptionMrr = (s: RecordView) =>
  (num(s.values.recurringAmount) || (Math.max(num(s.values.quantity), 0) || 1) * num(s.values.unitPrice)) / (PERIOD[str(s.values.billingPeriod)] ?? 1);
/** Was the subscription running on that day? */
const activeOn = (s: RecordView, day: string) => s.values.status !== 'Draft' && str(s.values.startDate) !== '' && str(s.values.startDate) <= day && (!str(s.values.endDate) || str(s.values.endDate) >= day);
const BILLED = (v: Record<string, unknown>) => v.status !== 'Draft' && v.status !== 'Cancelled';

/** The sales team of each salesperson (their first active membership). */
async function teamOfUser(cu: CU) {
  if (!objectAccess(cu, 'SalesTeamMember').read) return new Map<string, string>();
  const members = await rawRecords(cu.org.id, 'SalesTeamMember', undefined, 2000);
  const out = new Map<string, string>();
  for (const m of members.sort((a, b) => a.name.localeCompare(b.name))) if (m.data.isActive !== false && isId(m.data.user) && isId(m.data.team) && !out.has(m.data.user)) out.set(m.data.user, m.data.team);
  return out;
}

export async function people(cu: CU) {
  const db = await getDb();
  return db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.orgId, cu.org.id), eq(users.isActive, true)));
}

/* ------------------------------------------------------------------ */
/* KPI dashboard                                                       */
/* ------------------------------------------------------------------ */

export async function kpiDashboard(cu: CU, f: ReportFilters) {
  const months = periodMonths(f.months);
  const from = `${months[0]}-01`;
  const to = monthEnd(months[months.length - 1]);
  const [invoicesAll, payments, subs, campaigns, quotations, orders, customers] = await Promise.all([
    all(cu, 'Invoice'),
    all(cu, 'Payment'),
    all(cu, 'Subscription'),
    all(cu, 'Campaign'),
    all(cu, 'Quotation'),
    all(cu, 'SalesOrder'),
    all(cu, 'Customer'),
  ]);
  const teams = await teamOfUser(cu);
  const keep = (r: RecordView) => (!f.owner || r.values.ownerId === f.owner) && (!f.team || teams.get(str(r.values.ownerId)) === f.team);
  const invoices = invoicesAll.filter((i) => BILLED(i.values));
  const inPeriod = (d: unknown) => str(d) >= from && str(d) <= to;
  const periodInvoices = invoices.filter((i) => inPeriod(i.values.invoiceDate) && keep(i));
  const invoiced = periodInvoices.reduce((s, i) => s + num(i.values.subtotal), 0);
  const invoicedGross = periodInvoices.reduce((s, i) => s + num(i.values.grandTotal), 0);
  const collected = payments.filter((p) => inPeriod(p.values.paymentDate) && p.values.status !== 'Bounced' && keep(p)).reduce((s, p) => s + num(p.values.amount), 0);
  const outstanding = invoices.filter(keep).reduce((s, i) => s + Math.max(0, num(i.values.balanceDue)), 0);
  const today = new Date().toISOString().slice(0, 10);
  const overdue = invoices.filter((i) => keep(i) && num(i.values.balanceDue) > 0 && str(i.values.dueDate) && str(i.values.dueDate) < today);

  // Customers acquired: whose first invoice falls in the period.
  const firstInvoice = new Map<string, string>();
  for (const i of invoices) {
    const c = str(i.values.customer);
    const d = str(i.values.invoiceDate);
    if (c && d && (!firstInvoice.has(c) || d < firstInvoice.get(c)!)) firstInvoice.set(c, d);
  }
  const acquired = [...firstInvoice.entries()].filter(([, d]) => inPeriod(d));
  const acquiredByMonth = (m: string) => acquired.filter(([, d]) => monthOf(d) === m).length;
  // Acquisition cost: campaigns that started in the period (actual cost, else budget).
  const periodCampaigns = campaigns.filter((c) => inPeriod(c.values.startDate) && keep(c));
  const spend = periodCampaigns.reduce((s, c) => s + (num(c.values.actualCost) || num(c.values.budget)), 0);

  // Recurring revenue and churn.
  const mySubs = subs.filter(keep);
  const mrrOn = (day: string) => mySubs.filter((s) => activeOn(s, day)).reduce((t, s) => t + subscriptionMrr(s), 0);
  const startDay = dayBefore(from);
  const atStart = mySubs.filter((s) => activeOn(s, startDay));
  const endDay = to < today ? to : today;
  const churned = atStart.filter((s) => !activeOn(s, endDay) || s.values.status === 'Cancelled');
  const startMrr = atStart.reduce((t, s) => t + subscriptionMrr(s), 0);
  const churnedMrr = churned.reduce((t, s) => t + subscriptionMrr(s), 0);
  const newMrr = mySubs.filter((s) => inPeriod(s.values.startDate) && activeOn(s, endDay)).reduce((t, s) => t + subscriptionMrr(s), 0);
  const mrrNow = mrrOn(endDay);

  // Quotations and orders.
  const periodQuotes = quotations.filter((q) => inPeriod(q.values.quoteDate) && keep(q) && q.values.status !== 'Draft');
  const accepted = periodQuotes.filter((q) => q.values.status === 'Accepted' || isId(q.values.salesOrder));
  const periodOrders = orders.filter((o) => inPeriod(o.values.orderDate) && keep(o) && o.values.status !== 'Draft' && o.values.status !== 'Cancelled');

  const trend = months.map((m) => {
    const inv = periodInvoices.filter((i) => monthOf(i.values.invoiceDate) === m);
    return {
      month: m,
      invoiced: inv.reduce((s, i) => s + num(i.values.subtotal), 0),
      orders: periodOrders.filter((o) => monthOf(o.values.orderDate) === m).reduce((s, o) => s + num(o.values.subtotal), 0),
      mrr: Math.round(mrrOn(monthEnd(m) < today ? monthEnd(m) : today)),
      newCustomers: acquiredByMonth(m),
    };
  });

  return {
    months,
    from,
    to,
    kpis: {
      invoiced,
      invoicedGross,
      invoiceCount: periodInvoices.length,
      collected,
      outstanding,
      overdue: overdue.reduce((s, i) => s + num(i.values.balanceDue), 0),
      overdueCount: overdue.length,
      mrr: Math.round(mrrNow),
      arr: Math.round(mrrNow * 12),
      newMrr: Math.round(newMrr),
      churnedMrr: Math.round(churnedMrr),
      churnRate: pct(churnedMrr, startMrr),
      customerChurn: pct(new Set(churned.map((s) => str(s.values.customer))).size, new Set(atStart.map((s) => str(s.values.customer))).size),
      newCustomers: acquired.length,
      spend,
      cac: acquired.length ? Math.round(spend / acquired.length) : null,
      arpa: firstInvoice.size ? Math.round(invoiced / Math.max(1, new Set(periodInvoices.map((i) => str(i.values.customer))).size)) : null,
      quotes: periodQuotes.length,
      quoteConversion: pct(accepted.length, periodQuotes.length),
      orders: periodOrders.length,
      ordered: periodOrders.reduce((s, o) => s + num(o.values.subtotal), 0),
      customers: customers.length,
    },
    trend,
  };
}

/* ------------------------------------------------------------------ */
/* Activities and next actions                                         */
/* ------------------------------------------------------------------ */

export interface ActivityItem {
  id: string;
  object: 'FollowUp' | 'Meeting' | 'Deal' | 'Enquiry';
  title: string;
  kind: string;
  due: string;
  owner: string;
  relatedObject?: string;
  relatedId?: string;
  overdue: boolean;
}

export async function activityOverview(cu: CU, f: ReportFilters) {
  const months = periodMonths(f.months);
  const from = `${months[0]}-01`;
  const [followUps, meetings, deals, enquiries, ppl, teams] = await Promise.all([all(cu, 'FollowUp'), all(cu, 'Meeting'), all(cu, 'Deal'), all(cu, 'Enquiry'), people(cu), teamOfUser(cu)]);
  const keep = (r: RecordView) => (!f.owner || r.values.ownerId === f.owner) && (!f.team || teams.get(str(r.values.ownerId)) === f.team || r.values.team === f.team);
  const today = new Date().toISOString().slice(0, 10);
  const in7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const open = (s: unknown) => s === 'Open' || s === 'In Progress' || !s;
  const items: ActivityItem[] = [];
  for (const x of followUps.filter((x) => keep(x) && open(x.values.status))) {
    const due = str(x.values.dueDate);
    items.push({ id: x.id, object: 'FollowUp', title: str(x.values.name), kind: str(x.values.type) || 'To-do', due, owner: str(x.values.ownerId), relatedObject: str(x.values.relatedObject) || undefined, relatedId: str(x.values.relatedId) || undefined, overdue: Boolean(due) && due < today });
  }
  for (const m of meetings.filter((m) => keep(m) && str(m.values.startAt).slice(0, 10) >= today)) {
    items.push({ id: m.id, object: 'Meeting', title: str(m.values.name), kind: 'Meeting', due: str(m.values.startAt).slice(0, 10), owner: str(m.values.ownerId), relatedObject: str(m.values.relatedObject) || undefined, relatedId: str(m.values.relatedId) || undefined, overdue: false });
  }
  for (const d of deals.filter((d) => keep(d) && d.values.stage !== 'Won' && d.values.stage !== 'Lost' && str(d.values.nextActionDate))) {
    const due = str(d.values.nextActionDate);
    items.push({ id: d.id, object: 'Deal', title: `${str(d.values.name)}${str(d.values.nextStep) ? `: ${str(d.values.nextStep)}` : ''}`, kind: 'Deal next action', due, owner: str(d.values.ownerId), overdue: due < today });
  }
  for (const e of enquiries.filter((e) => keep(e) && e.values.status !== 'Converted' && e.values.status !== 'Not Interested' && str(e.values.nextActionDate))) {
    const due = str(e.values.nextActionDate);
    items.push({ id: e.id, object: 'Enquiry', title: `${str(e.values.name)}${str(e.values.nextAction) ? `: ${str(e.values.nextAction)}` : ''}`, kind: 'Enquiry next action', due, owner: str(e.values.ownerId), overdue: due < today });
  }
  items.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  const bucket = (i: ActivityItem) => (i.overdue ? 'overdue' : i.due === today ? 'today' : i.due && i.due <= in7 ? 'week' : 'later');
  // Done in the period, by person and type.
  const done = followUps.filter((x) => keep(x) && x.values.status === 'Completed' && str(x.values.updatedAt).slice(0, 10) >= from);
  const heldMeetings = meetings.filter((m) => keep(m) && str(m.values.startAt).slice(0, 10) >= from && str(m.values.startAt).slice(0, 10) < today);
  // Open deals and enquiries with nothing planned.
  const planned = new Set(items.flatMap((i) => (i.relatedId ? [i.relatedId] : i.object === 'Deal' || i.object === 'Enquiry' ? [i.id] : [])));
  const idle = [
    ...deals.filter((d) => keep(d) && d.values.stage !== 'Won' && d.values.stage !== 'Lost' && !planned.has(d.id)).map((d) => ({ id: d.id, object: 'Deal' as const, name: str(d.values.name), owner: str(d.values.ownerId), since: str(d.values.updatedAt).slice(0, 10) })),
    ...enquiries.filter((e) => keep(e) && (e.values.status === 'New' || e.values.status === 'Contacted' || e.values.status === 'Qualified') && !planned.has(e.id)).map((e) => ({ id: e.id, object: 'Enquiry' as const, name: str(e.values.name), owner: str(e.values.ownerId), since: str(e.values.updatedAt).slice(0, 10) })),
  ].sort((a, b) => a.since.localeCompare(b.since));
  const byPerson = ppl
    .filter((p) => !f.owner || p.id === f.owner)
    .map((p) => {
      const mine = items.filter((i) => i.owner === p.id);
      const did = done.filter((x) => x.values.ownerId === p.id);
      const kind = (k: string) => did.filter((x) => x.values.type === k).length;
      return {
        id: p.id,
        name: p.name,
        overdue: mine.filter((i) => bucket(i) === 'overdue').length,
        today: mine.filter((i) => bucket(i) === 'today').length,
        week: mine.filter((i) => bucket(i) === 'week').length,
        calls: kind('Call'),
        emails: kind('Email') + kind('WhatsApp'),
        visits: kind('Visit'),
        meetings: heldMeetings.filter((m) => m.values.ownerId === p.id).length,
        done: did.length,
        idle: idle.filter((i) => i.owner === p.id).length,
      };
    })
    .filter((r) => r.overdue || r.today || r.week || r.done || r.meetings || r.idle);
  return {
    people: ppl,
    counts: { overdue: items.filter((i) => bucket(i) === 'overdue').length, today: items.filter((i) => bucket(i) === 'today').length, week: items.filter((i) => bucket(i) === 'week').length, later: items.filter((i) => bucket(i) === 'later').length, done: done.length, idle: idle.length },
    items: items.map((i) => ({ ...i, bucket: bucket(i) })),
    byPerson,
    idle: idle.slice(0, 200),
  };
}

/* ------------------------------------------------------------------ */
/* Orders and invoices                                                 */
/* ------------------------------------------------------------------ */

export const GROUPS = {
  productType: 'Product type',
  product: 'Product',
  category: 'Product category',
  salesperson: 'Salesperson',
  team: 'Sales team',
  customer: 'Customer',
  segment: 'Customer segment',
  country: 'Country',
  state: 'State',
  month: 'Month',
} as const;
export type GroupBy = keyof typeof GROUPS;
export type Basis = 'orders' | 'invoices' | 'both';

interface Row {
  key: string;
  label: string;
  orders: { amount: number; qty: number; docs: Set<string> };
  invoices: { amount: number; qty: number; docs: Set<string> };
}

export async function orderInvoiceAnalysis(cu: CU, f: ReportFilters & { basis: Basis; groupBy: GroupBy; drill?: string }) {
  const months = periodMonths(f.months);
  const from = `${months[0]}-01`;
  const to = monthEnd(months[months.length - 1]);
  const orgId = cu.org.id;
  const wantOrders = f.basis !== 'invoices';
  const wantInvoices = f.basis !== 'orders';
  const [ordersAll, invoicesAll, customers, products, deals, ppl, teams, teamRecords] = await Promise.all([
    wantOrders ? all(cu, 'SalesOrder') : Promise.resolve([]),
    wantInvoices ? all(cu, 'Invoice') : Promise.resolve([]),
    all(cu, 'Customer'),
    rawRecords(orgId, 'Product', undefined, 20000),
    all(cu, 'Deal'),
    people(cu),
    teamOfUser(cu),
    objectAccess(cu, 'SalesTeam').read ? rawRecords(orgId, 'SalesTeam', undefined, 500) : Promise.resolve([]),
  ]);
  const customerById = new Map(customers.map((c) => [c.id, c]));
  const productById = new Map(products.map((p) => [p.id, p]));
  const dealById = new Map(deals.map((d) => [d.id, d]));
  const personName = new Map(ppl.map((p) => [p.id, p.name]));
  const teamName = new Map(teamRecords.map((t) => [t.id, t.name]));
  const teamOf = (doc: RecordView) => {
    const d = dealById.get(str(doc.values.deal));
    return str(d?.values.team) || teams.get(str(doc.values.ownerId)) || '';
  };
  const keepDoc = (doc: RecordView) => (!f.owner || doc.values.ownerId === f.owner) && (!f.team || teamOf(doc) === f.team);
  const inPeriod = (d: unknown) => str(d) >= from && str(d) <= to;
  const orders = ordersAll.filter((o) => o.values.status !== 'Draft' && o.values.status !== 'Cancelled' && inPeriod(o.values.orderDate) && keepDoc(o));
  const invoices = invoicesAll.filter((i) => BILLED(i.values) && inPeriod(i.values.invoiceDate) && keepDoc(i));

  const keyOf = (doc: RecordView, date: unknown, line: Record<string, unknown>): [string, string] => {
    const product = productById.get(str(line.product));
    const customer = customerById.get(str(doc.values.customer));
    switch (f.groupBy) {
      case 'productType':
        return [str(product?.data.productType) || 'Not set', str(product?.data.productType) || 'Not set'];
      case 'product':
        return [str(line.product) || 'none', product?.name ?? (str(line.description) || 'No product')];
      case 'category':
        return [str(product?.data.category) || 'Not set', str(product?.data.category) || 'Not set'];
      case 'salesperson':
        return [str(doc.values.ownerId) || 'none', personName.get(str(doc.values.ownerId)) ?? 'Unassigned'];
      case 'team': {
        const t = teamOf(doc);
        return [t || 'none', teamName.get(t) ?? 'No team'];
      }
      case 'customer':
        return [str(doc.values.customer) || 'none', customer ? str(customer.values.name) : 'Unknown'];
      case 'segment':
        return [str(customer?.values.segment) || 'Not set', str(customer?.values.segment) || 'Not set'];
      case 'country': {
        // The Ship To country only when there is a Ship To address (the field defaults to India).
        const shipTo = str(doc.values.shippingStreet) || str(doc.values.shippingCity) ? str(doc.values.shippingCountry) : '';
        const c = shipTo || str(customer?.values.billingCountry) || 'India';
        return [c.toLowerCase(), c];
      }
      case 'state': {
        const s = str(doc.values.placeOfSupply) || str(doc.values.shippingState) || str(doc.values.billingState) || str(customer?.values.billingState) || 'Not set';
        return [s, s];
      }
      case 'month':
        return [monthOf(date), monthOf(date)];
    }
  };

  const rows = new Map<string, Row>();
  const drillDocs = new Map<string, { id: string; object: 'SalesOrder' | 'Invoice'; name: string; date: string; customer: string; amount: number }>();
  const add = async (docs: RecordView[], lineApi: string, field: string, dateField: string, side: 'orders' | 'invoices') => {
    const object = side === 'orders' ? 'SalesOrder' : 'Invoice';
    const ids = new Set(docs.map((d) => d.id));
    if (!ids.size) return;
    const byDoc = new Map(docs.map((d) => [d.id, d]));
    const lines = await rawRecords(orgId, lineApi, undefined, 200000);
    for (const l of lines) {
      const doc = byDoc.get(str(l.data[field]));
      if (!doc || l.data.isOptional === true) continue;
      const [key, label] = keyOf(doc, doc.values[dateField], l.data);
      const amount = num(l.data.quantity) * num(l.data.unitPrice) * (1 - num(l.data.discount) / 100);
      const row = rows.get(key) ?? { key, label, orders: { amount: 0, qty: 0, docs: new Set() }, invoices: { amount: 0, qty: 0, docs: new Set() } };
      row[side].amount += amount;
      row[side].qty += num(l.data.quantity);
      row[side].docs.add(doc.id);
      rows.set(key, row);
      if (f.drill === key) {
        const k = `${object}:${doc.id}`;
        const d = drillDocs.get(k) ?? { id: doc.id, object, name: str(doc.values.name), date: str(doc.values[dateField]), customer: str(customerById.get(str(doc.values.customer))?.values.name), amount: 0 };
        d.amount += amount;
        drillDocs.set(k, d);
      }
    }
  };
  await add(orders, 'SalesOrderLine', 'salesOrder', 'orderDate', 'orders');
  await add(invoices, 'InvoiceLine', 'invoice', 'invoiceDate', 'invoices');
  const list = [...rows.values()]
    .map((r) => ({ key: r.key, label: r.label, orders: { amount: Math.round(r.orders.amount), qty: r.orders.qty, docs: r.orders.docs.size }, invoices: { amount: Math.round(r.invoices.amount), qty: r.invoices.qty, docs: r.invoices.docs.size } }))
    .sort((a, b) => (f.groupBy === 'month' ? a.key.localeCompare(b.key) : b.orders.amount + b.invoices.amount - (a.orders.amount + a.invoices.amount)));
  const total = list.reduce((t, r) => ({ orders: t.orders + r.orders.amount, invoices: t.invoices + r.invoices.amount }), { orders: 0, invoices: 0 });
  return {
    rows: list,
    total,
    orderCount: orders.length,
    invoiceCount: invoices.length,
    drill: f.drill ? { label: rows.get(f.drill)?.label ?? f.drill, docs: [...drillDocs.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 500) } : null,
  };
}
