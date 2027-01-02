/**
 * Whether a workspace has paid for its plan, and what a change of plan costs. Client-safe.
 *
 * Paid plans are prepaid for a term (a month or a year). A term that ends gets GRACE_DAYS more with a
 * reminder; after that the apps lock until the plan is renewed. Changing plan starts a new term today,
 * less a credit for the unused part of the current one. A paid plan chosen at sign-up is free for
 * TRIAL_DAYS first. Workspaces from before online payment (no paidUntil) and the free plan never lock.
 * A plan that was cancelled stays open to the end of its term and locks then, without the grace days.
 * For READ_DAYS after locking, people can still open and export their data, but change nothing.
 */
import type { AppKey } from '@/lib/app-catalog';
import type { Subscription } from '@/lib/db/schema';
import { GST_RATE, isOfferKind, PRICING_FROM, quote, subscribedApps, type OfferKind, type PlanKey, type Quote, type Selection } from '@/lib/pricing';

export const GRACE_DAYS = 7;
/** How long a locked workspace can still be read and exported. */
export const READ_DAYS = 90;
const DAY = 86400_000;

export type BillingState =
  | { kind: 'free' }
  /** Paid before online payment existed: no end date. */
  | { kind: 'legacy' }
  /** A paid plan on its free trial, open until trialEnds. */
  | { kind: 'trial'; trialEnds: Date }
  | { kind: 'active'; paidUntil: Date }
  /** The term ended; still open until lockOn. */
  | { kind: 'due'; paidUntil: Date; lockOn: Date }
  /** Locked: a new sign-up that hasn't paid, a trial that ended, a term that ended more than GRACE_DAYS ago, or one that was cancelled and has ended. */
  | { kind: 'unpaid'; reason: 'new' | 'trial-ended' | 'expired' | 'cancelled'; paidUntil?: Date; readUntil?: Date };

/**
 * The selection a subscription is on (plan, apps, term, logins), priced now. Team-size plans from
 * before this pricing are priced as the standard plan with their apps when they renew.
 */
export function selectionOf(sub: Subscription | null | undefined, now = Date.now()): Selection {
  return { plan: sub?.plan === 'starter' ? 'starter' : 'standard', apps: subscribedApps(sub), months: sub?.months === 1 ? 1 : 12, users: Math.max(1, sub?.users ?? 1), offer: offerOf(sub, null, now) };
}

/**
 * The first-year discount a workspace still has: the one stamped on its subscription until it runs
 * out, or "existing" for a workspace created before this pricing that hasn't used it yet.
 */
export function offerOf(sub: Subscription | null | undefined, orgCreatedAt: Date | string | null, now = Date.now()): OfferKind | null {
  const o = sub?.offer;
  if (o && isOfferKind(o.kind)) return !o.until || now < new Date(o.until).getTime() ? o.kind : null;
  if (orgCreatedAt && new Date(orgCreatedAt).getTime() < new Date(PRICING_FROM).getTime()) return 'existing';
  return null;
}

export function billingState(sub: Subscription | null | undefined, now = Date.now()): BillingState {
  if (!sub) return { kind: 'legacy' };
  if (sub.status === 'trial') {
    const ends = new Date(sub.trialEnds ?? 0);
    return now < ends.getTime() ? { kind: 'trial', trialEnds: ends } : { kind: 'unpaid', reason: sub.cancelled ? 'cancelled' : 'trial-ended', readUntil: readableUntil(ends) };
  }
  if (sub.status !== 'pending' && quote(selectionOf(sub, now)).list === 0) return { kind: 'free' };
  if (sub.status === 'pending') return { kind: 'unpaid', reason: 'new' };
  if (!sub.paidUntil) return { kind: 'legacy' };
  const paidUntil = new Date(sub.paidUntil);
  if (Number.isNaN(paidUntil.getTime())) return { kind: 'legacy' };
  if (now < paidUntil.getTime()) return { kind: 'active', paidUntil };
  if (sub.cancelled) return { kind: 'unpaid', reason: 'cancelled', paidUntil, readUntil: readableUntil(paidUntil) };
  const lockOn = new Date(paidUntil.getTime() + GRACE_DAYS * DAY);
  if (now < lockOn.getTime()) return { kind: 'due', paidUntil, lockOn };
  return { kind: 'unpaid', reason: 'expired', paidUntil, readUntil: readableUntil(lockOn) };
}

const readableUntil = (locked: Date) => new Date(locked.getTime() + READ_DAYS * DAY);

/** Whether a date is less than `days` days away. */
export const withinDays = (d: Date, days: number, now = Date.now()) => d.getTime() - now < days * DAY;

/** Nothing can be changed until payment. */
export const billingBlocked = (sub: Subscription | null | undefined, now = Date.now()) => billingState(sub, now).kind === 'unpaid';

/** Locked, and the days to read and export the data are over too. */
export function billingClosed(sub: Subscription | null | undefined, now = Date.now()): boolean {
  const s = billingState(sub, now);
  return s.kind === 'unpaid' && !(s.readUntil && now < s.readUntil.getTime());
}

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
export function checkoutHref(sel: { plan: PlanKey; apps: AppKey[]; months: number; users: number }): string {
  return `/profile/plan/checkout?${new URLSearchParams({ plan: sel.plan, apps: sel.apps.join(','), months: String(sel.months), users: String(sel.users) })}`;
}

/** The end of a free trial starting at `from`. */
export const trialEnd = (from: Date, days: number) => new Date(from.getTime() + days * DAY);

export const formatDay = (d: Date) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(d);
