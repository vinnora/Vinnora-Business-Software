/**
 * The Home page: a fixed dashboard of the numbers a sales and service team checks every day, and
 * the lists that need action. Everything respects the user's access and sharing. Server-only.
 */
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { listAllRecords, listRecords, type RecordView } from '@/lib/data/records';
import { dateFromToday } from '@/lib/india';
import { isClosedStage, isWonStage, STAGE_PROBABILITY } from './pipeline';
import { dueReminders, type Reminder } from './reminders';

type CU = NonNullable<CurrentUser>;

const OPEN_TICKET = (s: unknown) => !['Resolved', 'Closed'].includes(String(s));
const OPEN_INVOICE = (s: unknown) => !['Paid', 'Cancelled', 'Draft'].includes(String(s));
const num = (v: unknown) => Number(v) || 0;
const day = (v: unknown) => (typeof v === 'string' ? v.slice(0, 10) : '');

export interface HomeItem {
  id: string;
  object: string;
  name: string;
  detail: string;
  /** Date or date-time to show (YYYY-MM-DD or ISO). */
  when?: string;
  amount?: number;
  tone?: 'hot' | 'late';
}

export interface HomeData {
  today: string;
  enquiries: { newThisMonth: number; hot: number; uncontacted: number } | null;
  deals: { pipeline: number; weighted: number; wonThisMonth: number; wonCount: number; closingThisMonth: number; pastDue: number } | null;
  invoices: { due: number; overdue: number; overdueCount: number } | null;
  tickets: { open: number; urgent: number; breached: number } | null;
  /** My open follow-ups: due today (or reminder time reached) and overdue. */
  followUps: { today: { items: Reminder[]; total: number }; overdue: { items: Reminder[]; total: number } } | null;
  meetings: HomeItem[];
  hotEnquiries: HomeItem[];
  closingDeals: HomeItem[];
  urgentTickets: HomeItem[];
}


async function all(cu: CU, api: string): Promise<RecordView[] | null> {
  if (!objectAccess(cu, api).read) return null;
  try {
    return (await listAllRecords(cu, api, {}, 5000)).records;
  } catch {
    return null;
  }
}

/** `span`: the dashboard's period (inclusive YYYY-MM-DD) for new enquiries and won deals; this month when absent. */
export async function homeData(cu: CU, span?: { from: string; to: string }): Promise<HomeData> {
  const today = dateFromToday(cu.org.timezone, 0);
  const month = today.slice(0, 7);
  const inSpan = (v: unknown) => {
    const d = day(v);
    return span ? Boolean(d) && d >= span.from && d <= span.to : d.startsWith(month);
  };
  const weekAhead = dateFromToday(cu.org.timezone, 7);
  const [enquiries, deals, invoices, tickets, dueToday, overdue, meetings] = await Promise.all([
    all(cu, 'Enquiry'),
    all(cu, 'Deal'),
    all(cu, 'Invoice'),
    all(cu, 'Ticket'),
    objectAccess(cu, 'FollowUp').read ? dueReminders(cu, 6, 'today') : null,
    objectAccess(cu, 'FollowUp').read ? dueReminders(cu, 6, 'overdue') : null,
    objectAccess(cu, 'Meeting').read ? listRecords(cu, 'Meeting', { scope: 'mine', sortField: 'startAt', sortDir: 'desc', pageSize: 50 }).catch(() => null) : null,
  ]);

  const openEnquiries = (enquiries ?? []).filter((e) => e.values.isConverted !== true && !['Converted', 'Not Interested'].includes(String(e.values.status)));
  const hot = openEnquiries.filter((e) => e.values.rating === 'Hot').sort((a, b) => num(b.values.score) - num(a.values.score));

  const openDeals = (deals ?? []).filter((d) => !isClosedStage(d.values.stage) && d.values.forecastCategory !== 'Omitted');
  const won = (deals ?? []).filter((d) => isWonStage(d.values.stage) && inSpan(d.values.closeDate));
  const closing = openDeals.filter((d) => day(d.values.closeDate).startsWith(month) || (day(d.values.closeDate) && day(d.values.closeDate) < today));
  const weighted = openDeals.reduce((a, d) => {
    const p = d.values.probability !== undefined && d.values.probability !== null && d.values.probability !== '' ? num(d.values.probability) : (STAGE_PROBABILITY[String(d.values.stage)] ?? 0);
    return a + (num(d.values.amount) * p) / 100;
  }, 0);

  const unpaid = (invoices ?? []).filter((i) => OPEN_INVOICE(i.values.status) && i.values.invoiceType !== 'Proforma' && num(i.values.balanceDue) > 0);
  const overdueInv = unpaid.filter((i) => day(i.values.dueDate) && day(i.values.dueDate) < today);

  const openTickets = (tickets ?? []).filter((t) => OPEN_TICKET(t.values.status));
  const urgent = openTickets.filter((t) => ['High', 'Critical'].includes(String(t.values.priority)) || t.values.slaBreached === true || t.values.status === 'Escalated');
  const rank = (t: RecordView) => (t.values.slaBreached === true ? 0 : t.values.priority === 'Critical' ? 1 : t.values.status === 'Escalated' ? 2 : 3);

  const upcoming = (meetings?.records ?? [])
    .filter((m) => day(m.values.startAt) >= today && day(m.values.startAt) <= weekAhead)
    .sort((a, b) => String(a.values.startAt).localeCompare(String(b.values.startAt)))
    .slice(0, 5);

  return {
    today,
    enquiries: enquiries && {
      newThisMonth: enquiries.filter((e) => inSpan(e.values.createdAt)).length,
      hot: hot.length,
      uncontacted: openEnquiries.filter((e) => e.values.status === 'New').length,
    },
    deals: deals && {
      pipeline: openDeals.reduce((a, d) => a + num(d.values.amount), 0),
      weighted: Math.round(weighted),
      wonThisMonth: won.reduce((a, d) => a + num(d.values.amount), 0),
      wonCount: won.length,
      closingThisMonth: closing.length,
      pastDue: openDeals.filter((d) => day(d.values.closeDate) && day(d.values.closeDate) < today).length,
    },
    invoices: invoices && {
      due: unpaid.reduce((a, i) => a + num(i.values.balanceDue), 0),
      overdue: overdueInv.reduce((a, i) => a + num(i.values.balanceDue), 0),
      overdueCount: overdueInv.length,
    },
    tickets: tickets && { open: openTickets.length, urgent: urgent.length, breached: openTickets.filter((t) => t.values.slaBreached === true).length },
    followUps: dueToday && overdue ? { today: dueToday, overdue } : null,
    meetings: upcoming.map((m) => ({ id: m.id, object: 'Meeting', name: String(m.values.name || 'Meeting'), detail: [m.values.mode, m.values.location].filter(Boolean).join(' · '), when: String(m.values.startAt ?? '') })),
    hotEnquiries: hot.slice(0, 5).map((e) => ({ id: e.id, object: 'Enquiry', name: String(e.values.name || ''), detail: [e.values.company, e.values.score !== undefined ? `Score ${e.values.score}` : null].filter(Boolean).join(' · '), tone: 'hot' })),
    closingDeals: closing
      .sort((a, b) => num(b.values.amount) - num(a.values.amount))
      .slice(0, 5)
      .map((d) => {
        const late = day(d.values.closeDate) < today;
        return { id: d.id, object: 'Deal', name: String(d.values.name || ''), detail: String(d.values.stage || ''), when: day(d.values.closeDate), amount: num(d.values.amount), ...(late ? { tone: 'late' as const } : {}) };
      }),
    urgentTickets: urgent
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 5)
      .map((t) => ({ id: t.id, object: 'Ticket', name: String(t.values.name || ''), detail: [t.values.slaBreached === true ? 'SLA breached' : null, t.values.priority, t.values.status].filter(Boolean).join(' · '), ...(t.values.slaBreached === true ? { tone: 'late' as const } : {}) })),
  };
}
