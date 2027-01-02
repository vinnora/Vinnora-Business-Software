/**
 * Turning a payment into the workspace's plan. Server-only. Every checkout started and every payment
 * received has a row of its own, so whichever of several open checkouts is paid is applied, a payment
 * reported twice (by the browser, the webhook and the hourly check) changes nothing the second time, and
 * one that fits no checkout waits for Vinnora's staff instead of disappearing.
 */
import { and, eq, sql } from 'drizzle-orm';
import { billingState, termEnd } from '@/lib/billing';
import { getDb } from '@/lib/db';
import { billingOrders, billingPayments, orgs, type Subscription, type SubscriptionOrder, type SubscriptionPayment } from '@/lib/db/schema';
import { isOfferKind, isPlanKey, OFFERS, quote } from '@/lib/pricing';
import { parseApps } from '@/lib/app-catalog';

/** Changes a workspace's subscription as it is at this moment, one change at a time. */
export async function changeSubscription(orgId: string, change: (sub: Subscription | null) => Subscription) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [org] = await tx.select({ sub: orgs.subscription }).from(orgs).where(eq(orgs.id, orgId)).for('update').limit(1);
    if (!org) throw new Error('Workspace not found');
    await tx.update(orgs).set({ subscription: change(org.sub) }).where(eq(orgs.id, orgId));
  });
}

/** Remembers a checkout just started: for good, and as the workspace's latest choice. */
export async function rememberOrder(orgId: string, order: SubscriptionOrder) {
  const db = await getDb();
  await db.insert(billingOrders).values({ orgId, razorpayOrderId: order.id, selection: order, amount: order.amount });
  await changeSubscription(orgId, (sub) => ({ ...(sub ?? { months: order.months, startedAt: order.createdAt }), order }));
}

export async function orderOf(orgId: string, razorpayOrderId: string): Promise<SubscriptionOrder | null> {
  const db = await getDb();
  const [o] = await db.select({ selection: billingOrders.selection }).from(billingOrders).where(and(eq(billingOrders.orgId, orgId), eq(billingOrders.razorpayOrderId, razorpayOrderId))).limit(1);
  return o?.selection ?? null;
}

/** A payment Razorpay says has been captured. Amount in paise. */
export interface CapturedPayment {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
}
export type Via = 'checkout' | 'webhook' | 'hourly check';
export type Settled = { result: 'activated'; orgId: string; payment: SubscriptionPayment; order: SubscriptionOrder } | { result: 'already' } | { result: 'unmatched'; problem: string };

/** Applies a captured payment to the checkout it paid. Safe to call any number of times, at the same time too. */
export async function settlePayment(p: CapturedPayment, via: Via, now = new Date()): Promise<Settled> {
  const db = await getDb();
  return db.transaction(async (tx): Promise<Settled> => {
    await tx.insert(billingPayments).values({ razorpayPaymentId: p.id, razorpayOrderId: p.order_id, amountPaise: p.amount, via, problem: 'Not matched to a checkout yet' }).onConflictDoNothing();
    const mine = eq(billingPayments.razorpayPaymentId, p.id);
    const [row] = await tx.select().from(billingPayments).where(mine).for('update').limit(1);
    if (row.status === 'applied' || row.resolvedAt) return { result: 'already' };
    const unmatched = async (problem: string, orgId?: string): Promise<Settled> => {
      await tx.update(billingPayments).set({ problem, orgId: orgId ?? row.orgId }).where(mine);
      return { result: 'unmatched', problem };
    };

    const [order] = p.order_id ? await tx.select().from(billingOrders).where(eq(billingOrders.razorpayOrderId, p.order_id)).for('update').limit(1) : [];
    if (!order) return unmatched('No checkout on Vinnora has this order id.');
    if (p.currency !== 'INR' || p.amount !== order.amount * 100) return unmatched(`The checkout was for ₹${order.amount}, but ${p.currency} ${p.amount / 100} was paid.`, order.orgId);
    if (order.status === 'paid') return unmatched('This checkout was already paid by another payment.', order.orgId);
    const [org] = await tx.select({ sub: orgs.subscription }).from(orgs).where(eq(orgs.id, order.orgId)).for('update').limit(1);
    if (!org) return unmatched('The workspace that paid no longer exists.', order.orgId);

    // Another checkout was paid after this one was quoted: nothing in its price allows for that plan.
    const sub: Subscription = org.sub ?? { months: order.selection.months, startedAt: now.toISOString() };
    const last = sub.payments?.at(-1);
    const state = billingState(sub, now.getTime());
    const twice = Boolean(last && state.kind === 'active' && last.paidAt > order.selection.createdAt);
    const same = twice && last!.apps.join() === parseApps(order.selection.apps.join(',')).join() && last!.months === order.selection.months && (last!.users ?? 1) === (order.selection.users ?? 1);
    const next = applyOrder(sub, order.selection, p.id, now, same && state.kind === 'active' ? state.paidUntil : undefined);
    const payment = next.payments!.at(-1)!;
    await tx.update(orgs).set({ subscription: next }).where(eq(orgs.id, order.orgId));
    await tx.update(billingOrders).set({ status: 'paid' }).where(eq(billingOrders.id, order.id));
    const problem = !twice ? null : same ? 'Paid twice for the same plan: the second payment was added as another term. Ask whether they want it back.' : 'Paid for two different plans: this one is now on. The unused part of the other may have to be refunded.';
    await tx.update(billingPayments).set({ status: 'applied', orgId: order.orgId, payment, problem, alertedAt: null }).where(mine);
    return { result: 'activated', orgId: order.orgId, payment, order: order.selection };
  });
}

/** The subscription after paying `order`: a new term from now, or added after `from` (the end of a term paid twice). */
export function applyOrder(sub: Subscription, order: SubscriptionOrder, paymentId: string, now = new Date(), from?: Date): Subscription {
  const plan = isPlanKey(order.plan) ? order.plan : 'standard';
  const apps = parseApps(order.apps.join(','));
  const offer = isOfferKind(order.offer) ? order.offer : null;
  const q = quote({ plan, apps, months: order.months, users: order.users ?? sub.users ?? 1, offer });
  const periodEnd = termEnd(from ?? now, q.months);
  // The first payment with a first-year discount starts its year.
  const offerState = offer ? (sub.offer?.kind === offer && sub.offer.until ? sub.offer : { kind: offer, until: termEnd(now, OFFERS[offer].months).toISOString() }) : sub.offer;
  // What is unused of the term before stays part of the value, for the credit on a later change.
  const last = sub.payments?.at(-1);
  const kept = from && last ? Math.round((last.value * Math.max(0, from.getTime() - now.getTime())) / Math.max(1, from.getTime() - new Date(last.paidAt).getTime())) : 0;
  const payment: SubscriptionPayment = {
    paymentId,
    orderId: order.id,
    plan,
    apps,
    months: q.months,
    users: q.users,
    value: q.total + kept,
    amount: order.amount,
    gst: order.gst,
    paidAt: now.toISOString(),
    periodEnd: periodEnd.toISOString(),
  };
  const { order: _paid, trialEnds: _trial, cancelled: _cancelled, reminded: _reminded, ...rest } = sub;
  void _paid;
  void _trial;
  void _cancelled;
  void _reminded;
  return { ...rest, ...(offerState ? { offer: offerState } : {}), plan, apps: q.apps, users: q.users, months: q.months, pricePerMonth: q.perMonth, status: 'active', startedAt: now.toISOString(), paidUntil: periodEnd.toISOString(), payments: [...(sub.payments ?? []), payment].slice(-24) };
}

/** Payments Vinnora's staff should look at: matched to nothing, or paid twice. */
export async function paymentsToCheck() {
  const db = await getDb();
  return db
    .select({ id: billingPayments.id, paymentId: billingPayments.razorpayPaymentId, orderId: billingPayments.razorpayOrderId, orgId: billingPayments.orgId, org: orgs.name, amountPaise: billingPayments.amountPaise, problem: billingPayments.problem, alertedAt: billingPayments.alertedAt, createdAt: billingPayments.createdAt })
    .from(billingPayments)
    .leftJoin(orgs, eq(orgs.id, billingPayments.orgId))
    .where(sql`${billingPayments.problem} is not null and ${billingPayments.resolvedAt} is null`)
    .orderBy(billingPayments.createdAt);
}
