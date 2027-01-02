/**
 * Sales analysis: pipeline by stage, lost reasons, enquiry sources and campaign return, monthly KPI
 * trends, team KPIs and recurring revenue, all under the same filters (team, salesperson, period).
 * Reads through the record service, so each person sees only what they may see. Server-only.
 */
import { and, eq } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { listAllRecords, type RecordView } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { num, str } from '@/lib/finance/system';
import { istDay } from '@/lib/india';

type CU = NonNullable<CurrentUser>;

export interface Filters {
  team?: string;
  owner?: string;
  /** Months back from this month, 1–24. */
  months: number;
}

const OPEN = (stage: unknown) => stage !== 'Won' && stage !== 'Lost';
const monthOf = (d: unknown) => str(d).slice(0, 7);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

async function all(cu: CU, object: string): Promise<RecordView[]> {
  if (!objectAccess(cu, object).read) return [];
  try {
    return (await listAllRecords(cu, object, {}, 20000)).records;
  } catch {
    return [];
  }
}

/** The months in the period, oldest first, as YYYY-MM. */
export function periodMonths(months: number, now = new Date()) {
  const out: string[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

const monthEnd = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
};

export async function salesAnalysis(cu: CU, f: Filters) {
  const months = periodMonths(f.months);
  const from = `${months[0]}-01`;
  const [dealsAll, enquiriesAll, campaigns, subs, followUps, targets] = await Promise.all([
    all(cu, 'Deal'),
    all(cu, 'Enquiry'),
    all(cu, 'Campaign'),
    all(cu, 'Subscription'),
    all(cu, 'FollowUp'),
    all(cu, 'SalesTarget'),
  ]);
  const keep = (r: RecordView) => (!f.team || r.values.team === f.team) && (!f.owner || r.values.ownerId === f.owner);
  const deals = dealsAll.filter(keep);
  const enquiries = enquiriesAll.filter(keep);
  // Closed in the period: by closing date (expected or actual).
  const closedIn = (d: RecordView) => str(d.values.closeDate) >= from;
  const won = deals.filter((d) => d.values.stage === 'Won' && closedIn(d));
  const lost = deals.filter((d) => d.values.stage === 'Lost' && closedIn(d));
  const open = deals.filter((d) => OPEN(d.values.stage));
  const amount = (list: RecordView[]) => list.reduce((s, d) => s + num(d.values.amount), 0);
  const cycle = won.map((d) => (new Date(str(d.values.closeDate)).getTime() - new Date(str(d.values.createdAt)).getTime()) / 86400000).filter((n) => Number.isFinite(n) && n >= 0);
  const newEnquiries = enquiries.filter((e) => str(e.values.createdAt).slice(0, 10) >= from);

  const kpis = {
    pipeline: amount(open),
    weighted: open.reduce((s, d) => s + (num(d.values.amount) * num(d.values.probability)) / 100, 0),
    openCount: open.length,
    won: amount(won),
    wonCount: won.length,
    winRate: pct(won.length, won.length + lost.length),
    avgDeal: won.length ? amount(won) / won.length : null,
    cycleDays: cycle.length ? Math.round(cycle.reduce((a, b) => a + b, 0) / cycle.length) : null,
    enquiries: newEnquiries.length,
    conversion: pct(newEnquiries.filter((e) => e.values.status === 'Converted').length, newEnquiries.length),
  };

  // Pipeline by stage (open deals) and how long deals have sat in it.
  const stages = new Map<string, { count: number; amount: number; weighted: number; ageDays: number[] }>();
  for (const d of open) {
    const s = str(d.values.stage) || '(none)';
    const row = stages.get(s) ?? { count: 0, amount: 0, weighted: 0, ageDays: [] };
    row.count++;
    row.amount += num(d.values.amount);
    row.weighted += (num(d.values.amount) * num(d.values.probability)) / 100;
    const since = str(d.values.stageChangedAt) || str(d.values.createdAt);
    if (since) row.ageDays.push((Date.now() - new Date(since).getTime()) / 86400000);
    stages.set(s, row);
  }

  // Lost reasons.
  const reasons = new Map<string, { count: number; amount: number }>();
  for (const d of lost) {
    const r = str(d.values.lossReason) || 'Not given';
    const row = reasons.get(r) ?? { count: 0, amount: 0 };
    row.count++;
    row.amount += num(d.values.amount);
    reasons.set(r, row);
  }

  // Enquiry sources: volume, conversion and the value of the deals they turned into.
  const dealById = new Map(dealsAll.map((d) => [d.id, d]));
  const sources = new Map<string, { enquiries: number; converted: number; wonValue: number }>();
  for (const e of newEnquiries) {
    const s = str(e.values.source) || 'Not given';
    const row = sources.get(s) ?? { enquiries: 0, converted: 0, wonValue: 0 };
    row.enquiries++;
    if (e.values.status === 'Converted') row.converted++;
    const deal = dealById.get(str(e.values.convertedDeal));
    if (deal?.values.stage === 'Won') row.wonValue += num(deal.values.amount);
    sources.set(s, row);
  }

  // Campaign return: won deal value against what the campaign cost.
  const campaignRows = campaigns
    .map((c) => {
      const cDeals = deals.filter((d) => d.values.campaign === c.id);
      const revenue = amount(cDeals.filter((d) => d.values.stage === 'Won'));
      const cost = num(c.values.actualCost) || num(c.values.budget);
      return { id: c.id, name: str(c.values.name), enquiries: enquiries.filter((e) => e.values.campaign === c.id).length, deals: cDeals.length, revenue, cost, roi: cost > 0 ? Math.round(((revenue - cost) / cost) * 100) : null };
    })
    .filter((c) => c.enquiries || c.deals || c.cost)
    .sort((a, b) => b.revenue - a.revenue);

  // KPI trend by month.
  const trend = months.map((m) => {
    const w = won.filter((d) => monthOf(d.values.closeDate) === m);
    const l = lost.filter((d) => monthOf(d.values.closeDate) === m);
    return {
      month: m,
      enquiries: newEnquiries.filter((e) => monthOf(e.values.createdAt) === m).length,
      won: w.length,
      wonValue: amount(w),
      avgDeal: w.length ? amount(w) / w.length : null,
      winRate: pct(w.length, w.length + l.length),
      created: deals.filter((d) => monthOf(d.values.createdAt) === m).length,
    };
  });

  // Team: per salesperson.
  const db = await getDb();
  const people = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.orgId, cu.org.id), eq(users.isActive, true)));
  const thisMonth = months[months.length - 1];
  const today = istDay();
  const team = people
    .filter((p) => !f.owner || p.id === f.owner)
    .map((p) => {
      const mine = (l: RecordView[]) => l.filter((r) => r.values.ownerId === p.id);
      const acts = followUps.filter((x) => x.values.ownerId === p.id);
      const target = targets
        .filter((t) => t.values.salesperson === p.id && str(t.values.periodStart) <= monthEnd(thisMonth) && str(t.values.periodEnd) >= `${thisMonth}-01`)
        .reduce((s, t) => s + num(t.values.targetAmount), 0);
      const wonMonth = amount(mine(won).filter((d) => monthOf(d.values.closeDate) === thisMonth));
      return {
        id: p.id,
        name: p.name,
        open: mine(open).length,
        pipeline: amount(mine(open)),
        won: amount(mine(won)),
        winRate: pct(mine(won).length, mine(won).length + mine(lost).length),
        activities: acts.filter((x) => x.values.status === 'Completed' && str(x.values.updatedAt).slice(0, 10) >= from).length,
        overdue: acts.filter((x) => (x.values.status === 'Open' || x.values.status === 'In Progress') && str(x.values.dueDate) && str(x.values.dueDate) < today).length,
        target,
        wonMonth,
        attainment: target > 0 ? Math.round((wonMonth / target) * 100) : null,
      };
    })
    .filter((t) => t.open || t.won || t.activities || t.target || t.overdue)
    .sort((a, b) => b.won - a.won);

  // Recurring revenue: MRR at each month end, and renewals coming up.
  // The plan and its options, per month.
  const subMrr = (s: RecordView) => {
    const per: Record<string, number> = { Quarterly: 3, 'Half-Yearly': 6, Yearly: 12 };
    return (num(s.values.recurringAmount) || (Math.max(num(s.values.quantity), 0) || 1) * num(s.values.unitPrice)) / (per[str(s.values.billingPeriod)] ?? 1);
  };
  const live = subs.filter((s) => s.values.status !== 'Draft');
  const mrr = months.map((m) => {
    const end = monthEnd(m);
    const active = live.filter((s) => str(s.values.startDate) && str(s.values.startDate) <= end && (!str(s.values.endDate) || str(s.values.endDate) >= end) && (s.values.status !== 'Cancelled' || (str(s.values.endDate) && str(s.values.endDate) >= end)));
    return { month: m, mrr: Math.round(active.reduce((s, x) => s + subMrr(x), 0)), count: active.length };
  });
  const in60 = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  const renewals = subs
    .filter((s) => s.values.status === 'Active' && str(s.values.endDate) && str(s.values.endDate) >= today && str(s.values.endDate) <= in60)
    .map((s) => ({ id: s.id, name: str(s.values.name), customer: s.values.customer, endDate: str(s.values.endDate), mrr: Math.round(subMrr(s)) }))
    .sort((a, b) => a.endDate.localeCompare(b.endDate));
  const currentMrr = subs.filter((s) => s.values.status === 'Active').reduce((s, x) => s + subMrr(x), 0);

  return {
    months,
    kpis,
    stages: [...stages.entries()].map(([stage, r]) => ({ stage, count: r.count, amount: r.amount, weighted: r.weighted, avgAge: r.ageDays.length ? Math.round(r.ageDays.reduce((a, b) => a + b, 0) / r.ageDays.length) : null })),
    reasons: [...reasons.entries()].map(([reason, r]) => ({ reason, ...r })).sort((a, b) => b.count - a.count),
    lostCount: lost.length,
    sources: [...sources.entries()].map(([source, r]) => ({ source, ...r, conversion: pct(r.converted, r.enquiries) })).sort((a, b) => b.enquiries - a.enquiries),
    campaigns: campaignRows,
    trend,
    team,
    mrr,
    currentMrr: Math.round(currentMrr),
    renewals,
    people,
    /** For drill-down lists. */
    deals: { open, won, lost },
  };
}
