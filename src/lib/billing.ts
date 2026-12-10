/**
 * Whether a workspace has paid for its plan, and what a change of plan costs. Client-safe.
 *
 * Paid plans are prepaid for a term (a month or a year). A term that ends gets GRACE_DAYS more with a
 * reminder; after that the apps lock until the plan is renewed. Changing plan starts a new term today,
 * less a credit for the unused part of the current one. Workspaces from before online payment (no
 * paidUntil) and the free Starter plan never lock.
 */
import type { AppKey } from '@/lib/app-catalog';
import type { Subscription } from '@/lib/db/schema';
import { GST_RATE, isPlanKey, quote, subscribedApps, type PlanKey, type Quote, type Selection } from '@/lib/pricing';

export const GRACE_DAYS = 7;
const DAY = 86400_000;

export type BillingState =
  | { kind: 'free' }
  /** Paid before online payment existed: no end date. */
  | { kind: 'legacy' }
  | { kind: 'active'; paidUntil: Date }
  /** The term ended; still open until lockOn. */
  | { kind: 'due'; paidUntil: Date; lockOn: Date }
  /** Locked: a new sign-up that hasn't paid, or a term that ended more than GRACE_DAYS ago. */
  | { kind: 'unpaid'; reason: 'new' | 'expired'; paidUntil?: Date };

/** The selection a subscription is on (plan, apps, term). */
export function selectionOf(sub: Subscription | null | undefined): Selection {
  return { plan: isPlanKey(sub?.plan) ? sub.plan : 'growth', apps: subscribedApps(sub), months: sub?.months === 1 ? 1 : 12 };
}

export function billingState(sub: Subscription | null | undefined, now = Date.now()): BillingState {
  if (!sub) return { kind: 'legacy' };
  if (sub.status !== 'pending' && quote(selectionOf(sub)).total === 0) return { kind: 'free' };
  if (sub.status === 'pending') return { kind: 'unpaid', reason: 'new' };
  if (!sub.paidUntil) return { kind: 'legacy' };
  const paidUntil = new Date(sub.paidUntil);
  if (Number.isNaN(paidUntil.getTime())) return { kind: 'legacy' };
  if (now < paidUntil.getTime()) return { kind: 'active', paidUntil };
  const lockOn = new Date(paidUntil.getTime() + GRACE_DAYS * DAY);
  if (now < lockOn.getTime()) return { kind: 'due', paidUntil, lockOn };
  return { kind: 'unpaid', reason: 'expired', paidUntil };
}

/** Whether a date is less than `days` days away. */
export const withinDays = (d: Date, days: number, now = Date.now()) => d.getTime() - now < days * DAY;

/** Apps locked until payment. */
export const billingBlocked = (sub: Subscription | null | undefined, now = Date.now()) => billingState(sub, now).kind === 'unpaid';

export interface CheckoutQuote {
  quote: Quote;
  /** Unused part of the current term, taken off the new one (rupees, before GST). */
  credit: number;
  subtotal: number;
  gst: number;
  /** What is charged, with GST. */
  amount: number;
  /** The change costs less than the unused part of the current term: make it at renewal instead. */
  coveredByCredit: boolean;
}

/** What switching to `sel` costs today, for a new term starting now. */
export function checkoutQuote(sub: Subscription | null | undefined, sel: Selection, now = Date.now()): CheckoutQuote {
  const q = quote(sel);
  let credit = 0;
  const state = billingState(sub, now);
  const last = sub?.payments?.at(-1);
  if (state.kind === 'active' && last) {
    const start = new Date(last.paidAt).getTime();
    const end = new Date(last.periodEnd).getTime();
    if (end > start && end === state.paidUntil.getTime()) credit = Math.round((last.value * (end - now)) / (end - start));
  }
  const subtotal = Math.max(0, q.total - credit);
  const gst = Math.round(subtotal * GST_RATE);
  return { quote: q, credit, subtotal, gst, amount: subtotal + gst, coveredByCredit: credit > 0 && credit >= q.total };
}

/** The end of a term of `months` starting at `from`. */
export function termEnd(from: Date, months: number): Date {
  const d = new Date(from);
  d.setMonth(d.getMonth() + months);
  return d;
}

/** Query string for the checkout page. */
export function checkoutHref(sel: { plan: PlanKey; apps: AppKey[]; months: number }): string {
  return `/profile/plan/checkout?${new URLSearchParams({ plan: sel.plan, apps: sel.apps.join(','), months: String(sel.months) })}`;
}

export const formatDay = (d: Date) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(d);
