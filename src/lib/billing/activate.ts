/**
 * Turning a paid order into the workspace's plan. Server-only. Safe to call twice for the same payment
 * (the browser and the webhook both report it): the second call changes nothing.
 */
import { eq, sql } from 'drizzle-orm';
import { termEnd } from '@/lib/billing';
import { getDb } from '@/lib/db';
import { orgs, type Subscription, type SubscriptionPayment } from '@/lib/db/schema';
import { isOfferKind, isPlanKey, OFFERS, quote } from '@/lib/pricing';
import { parseApps } from '@/lib/app-catalog';

export type Activation = 'activated' | 'already' | 'unknown-order';

/**
 * Applies the workspace's open order `orderId`, paid by `paymentId`. `paidAmount` (rupees) is what
 * Razorpay says was paid; it must match the order.
 */
export async function activateOrder(orgId: string, orderId: string, paymentId: string, paidAmount: number): Promise<Activation> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [org] = await tx.select({ sub: orgs.subscription }).from(orgs).where(eq(orgs.id, orgId)).for('update').limit(1);
    const sub = org?.sub;
    if (!sub) return 'unknown-order';
    if (sub.payments?.some((p) => p.paymentId === paymentId)) return 'already';
    const order = sub.order;
    if (!order || order.id !== orderId || order.amount !== paidAmount || !isPlanKey(order.plan)) return 'unknown-order';
    await tx.update(orgs).set({ subscription: applyOrder(sub, paymentId) }).where(eq(orgs.id, orgId));
    return 'activated';
  });
}

/** The subscription after paying its open order: a new term from now. */
export function applyOrder(sub: Subscription, paymentId: string, now = new Date()): Subscription {
  const order = sub.order!;
  const plan = isPlanKey(order.plan) ? order.plan : 'standard';
  const apps = parseApps(order.apps.join(','));
  const offer = isOfferKind(order.offer) ? order.offer : null;
  const q = quote({ plan, apps, months: order.months, users: order.users ?? sub.users ?? 1, offer });
  const periodEnd = termEnd(now, q.months);
  // The first payment with a first-year discount starts its year.
  const offerState = offer ? (sub.offer?.kind === offer && sub.offer.until ? sub.offer : { kind: offer, until: termEnd(now, OFFERS[offer].months).toISOString() }) : sub.offer;
  const payment: SubscriptionPayment = {
    paymentId,
    orderId: order.id,
    plan,
    apps,
    months: q.months,
    users: q.users,
    value: q.total,
    amount: order.amount,
    gst: order.gst,
    paidAt: now.toISOString(),
    periodEnd: periodEnd.toISOString(),
  };
  const { order: _paid, trialEnds: _trial, ...rest } = sub;
  void _paid;
  void _trial;
  return { ...rest, ...(offerState ? { offer: offerState } : {}), plan, apps: q.apps, users: q.users, months: q.months, pricePerMonth: q.perMonth, status: 'active', startedAt: now.toISOString(), paidUntil: periodEnd.toISOString(), payments: [...(sub.payments ?? []), payment].slice(-24) };
}

/** The workspace whose open order this is (for webhooks, which only carry the order id). */
export async function orgOfOrder(orderId: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db
    .select({ id: orgs.id })
    .from(orgs)
    .where(sql`${orgs.subscription} -> 'order' ->> 'id' = ${orderId}`)
    .limit(1);
  return row?.id ?? null;
}
