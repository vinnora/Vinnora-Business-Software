'use server';

/**
 * Paying for a plan from the Plan page: start a Razorpay checkout, confirm it, or (when the workspace
 * is locked) continue on the free Starter plan. Administrators only.
 */
import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { parseApps } from '@/lib/app-catalog';
import { audit } from '@/lib/audit/log';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { billingState, checkoutQuote, formatDay, offerOf } from '@/lib/billing';
import { activateOrder, applyOrder } from '@/lib/billing/activate';
import { capturePayment, createOrder, fetchPayment, razorpayConfigured, razorpayKeyId, validCheckoutSignature } from '@/lib/billing/razorpay';
import { getDb } from '@/lib/db';
import { orgs, type Subscription } from '@/lib/db/schema';
import { appsLabel, quote, TERM_MONTHS, type Selection } from '@/lib/pricing';

type Fail = { ok: false; error: string };

async function admin() {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication')) throw new Error('Only administrators can change the plan');
  if (cu.org.parentOrgId) throw new Error('A sandbox has no plan of its own');
  return cu;
}

type RawSelection = { plan: string; apps: string[]; months: number; users: number };
const MAX_USERS = 500;

/** A paid selection from the browser. The first-year discount comes from the workspace, never from the request. */
function selection(raw: RawSelection, cu: Awaited<ReturnType<typeof admin>>): Selection | null {
  const apps = parseApps(raw.apps);
  const users = Math.floor(Number(raw.users));
  if (raw.plan !== 'standard' || !apps.length || !TERM_MONTHS.includes(raw.months) || !(users >= 1 && users <= MAX_USERS)) return null;
  return { plan: 'standard', apps, months: raw.months, users, offer: offerOf(cu.org.subscription, cu.org.createdAt) };
}

async function saveSubscription(orgId: string, sub: Subscription) {
  const db = await getDb();
  await db.update(orgs).set({ subscription: sub }).where(eq(orgs.id, orgId));
}

/** "2-App Bundle · CRM + Finance · 4 logins · yearly", for the audit trail. */
const planText = (s: { apps: string[]; months: number; users?: number }) => {
  const q = quote({ plan: 'standard', apps: parseApps(s.apps), months: s.months, users: s.users ?? 1 });
  return `${q.plan.name} · ${appsLabel(q.apps)} · ${q.users} login${q.users > 1 ? 's' : ''} · ${s.months === 12 ? 'yearly' : 'monthly'}`;
};
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

const devMode = () => process.env.NODE_ENV !== 'production';

export type CheckoutStart =
  | { ok: true; keyId: string; orderId: string; amount: number; description: string; prefill: { name: string; email: string }; company: string }
  | (Fail & { devActivate?: boolean });

/** Creates the Razorpay order for `raw` and remembers it on the workspace. */
export async function startCheckout(raw: RawSelection): Promise<CheckoutStart> {
  const cu = await admin();
  const sel = selection(raw, cu);
  if (!sel) return { ok: false, error: 'Choose at least one app, the number of logins and a billing term' };
  const sub = cu.org.subscription ?? { months: sel.months, startedAt: new Date().toISOString() };
  const c = checkoutQuote(sub, sel);
  if (c.coveredByCredit) {
    const s = billingState(sub);
    return { ok: false, error: `This costs less than what's left of your current plan${s.kind === 'active' ? `, which runs until ${formatDay(s.paidUntil)}` : ''}. Make this change when it ends.` };
  }
  if (!razorpayConfigured()) {
    return devMode()
      ? { ok: false, error: 'Online payment is not set up on this server (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET).', devActivate: true }
      : { ok: false, error: 'Online payment is not available yet. Contact us to pay by bank transfer.' };
  }
  let order;
  try {
    order = await createOrder(c.amount * 100, `org_${cu.org.id.slice(0, 8)}_${Date.now().toString(36)}`, { orgId: cu.org.id, plan: sel.plan, apps: sel.apps.join(','), months: String(sel.months), users: String(sel.users) });
  } catch (e) {
    console.error('[billing] create order', e);
    return { ok: false, error: 'Could not reach the payment service. Try again in a minute.' };
  }
  await saveSubscription(cu.org.id, {
    ...sub,
    order: orderOf(order.id, sel, c),
  });
  await audit(cu, {
    category: 'billing',
    action: 'plan.checkout-started',
    summary: `Started paying for ${planText(sel)} (${rupees(c.amount)})`,
    details: { orderId: order.id, ...sel, subtotal: c.subtotal, credit: c.credit, gst: c.gst, amount: c.amount },
  });
  return {
    ok: true,
    keyId: razorpayKeyId(),
    orderId: order.id,
    amount: c.amount * 100,
    description: `${c.quote.plan.name} · ${c.quote.users} login${c.quote.users > 1 ? 's' : ''} · ${sel.months === 12 ? 'yearly' : 'monthly'}`,
    prefill: { name: cu.user.name, email: cu.user.email },
    company: cu.org.name,
  };
}

/** Checkout's success callback: verify the signature and the payment, then switch the plan. */
export async function confirmCheckout(r: { orderId: string; paymentId: string; signature: string }): Promise<{ ok: true } | Fail> {
  const cu = await admin();
  const order = cu.org.subscription?.order;
  if (!order || order.id !== r.orderId) return { ok: false, error: 'This payment is for a different checkout. Refresh the page.' };
  if (!validCheckoutSignature(r.orderId, r.paymentId, r.signature)) return { ok: false, error: 'The payment could not be verified' };
  try {
    let p = await fetchPayment(r.paymentId);
    if (p.order_id !== order.id || p.amount !== order.amount * 100 || p.currency !== 'INR') return { ok: false, error: 'The payment does not match this checkout' };
    if (p.status === 'authorized') p = await capturePayment(p.id, p.amount);
    if (p.status !== 'captured') return { ok: false, error: 'The payment has not gone through yet. If money left your account, it is refunded automatically.' };
  } catch (e) {
    console.error('[billing] confirm', e);
    return { ok: false, error: 'Could not check the payment. If it went through, your plan updates within a few minutes.' };
  }
  const done = await activateOrder(cu.org.id, order.id, r.paymentId, order.amount);
  if (done === 'unknown-order') return { ok: false, error: 'The payment does not match this checkout' };
  // 'already': the webhook got there first and recorded it.
  if (done === 'activated') {
    await audit(cu, {
      category: 'billing',
      action: 'plan.paid',
      summary: `Paid ${rupees(order.amount)} for ${planText(order)}`,
      details: { orderId: order.id, paymentId: r.paymentId, plan: order.plan, apps: order.apps, months: order.months, amount: order.amount, gst: order.gst, via: 'checkout' },
    });
  }
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Development without Razorpay keys: switch the plan as if it were paid. Never in production. */
export async function activateWithoutPayment(raw: RawSelection): Promise<{ ok: true } | Fail> {
  if (!devMode()) return { ok: false, error: 'Not available' };
  const cu = await admin();
  const sel = selection(raw, cu);
  if (!sel) return { ok: false, error: 'Choose at least one app, the number of logins and a billing term' };
  const sub = cu.org.subscription ?? { months: sel.months, startedAt: new Date().toISOString() };
  const c = checkoutQuote(sub, sel);
  const id = `dev_${Date.now().toString(36)}`;
  await saveSubscription(cu.org.id, applyOrder({ ...sub, order: orderOf(id, sel, c) }, id));
  await audit(cu, { category: 'billing', action: 'plan.activated-free', summary: `Switched to ${planText(sel)} without payment (development server)`, details: { ...sel, amount: c.amount } });
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** The order remembered on the workspace until it is paid. */
function orderOf(id: string, sel: Selection, c: ReturnType<typeof checkoutQuote>): NonNullable<Subscription['order']> {
  return {
    id,
    plan: sel.plan,
    apps: c.quote.apps,
    months: sel.months,
    users: c.quote.users,
    ...(c.quote.offer ? { offer: c.quote.offer, offerSaving: c.quote.offerSaving } : {}),
    subtotal: c.subtotal,
    credit: c.credit,
    gst: c.gst,
    amount: c.amount,
    createdAt: new Date().toISOString(),
  };
}

/** A locked workspace can carry on with the free plan (one app, 2 users) instead of paying. */
export async function continueOnStarter(): Promise<{ ok: true } | Fail> {
  const cu = await admin();
  const sub = cu.org.subscription;
  if (billingState(sub).kind !== 'unpaid') return { ok: false, error: 'Your plan is paid up; nothing to change' };
  const { order: _o, paidUntil: _p, ...rest } = sub ?? { months: 1, startedAt: new Date().toISOString() };
  void _o;
  void _p;
  // The free plan has one app: the first one the workspace had.
  const { trialEnds: _t, ...kept } = rest as Subscription;
  void _t;
  const app = parseApps(kept.apps ?? []).slice(0, 1);
  await saveSubscription(cu.org.id, { ...kept, plan: 'starter', apps: app.length ? app : ['crm'], users: 2, months: 1, pricePerMonth: 0, status: 'active', startedAt: new Date().toISOString() });
  await audit(cu, { category: 'billing', action: 'plan.starter-chosen', summary: 'Moved to the free plan instead of paying', details: { from: sub?.plan ?? null, app: app[0] ?? 'crm' } });
  revalidatePath('/', 'layout');
  return { ok: true };
}
