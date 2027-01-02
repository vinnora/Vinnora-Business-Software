'use server';

/**
 * Paying for a plan from the Plan page: start a Razorpay checkout, confirm it, or (when the workspace
 * is locked) continue on the free Starter plan. Administrators only.
 */
import { revalidatePath } from 'next/cache';
import { parseApps } from '@/lib/app-catalog';
import { audit } from '@/lib/audit/log';
import { managesPlan, requireUser } from '@/lib/auth/current';
import { billingState, checkoutQuote, formatDay, offerOf } from '@/lib/billing';
import { applyOrder, changeSubscription, orderOf, rememberOrder } from '@/lib/billing/activate';
import { takePayment } from '@/lib/billing/settle';
import { capturePayment, createOrder, fetchPayment, razorpayConfigured, razorpayKeyId, validCheckoutSignature } from '@/lib/billing/razorpay';
import type { Subscription } from '@/lib/db/schema';
import { appsLabel, quote, TERM_MONTHS, type Selection } from '@/lib/pricing';
import { reportError } from '@/lib/ops/report';

type Fail = { ok: false; error: string };

async function admin() {
  const cu = await requireUser({ whileLocked: true });
  if (!managesPlan(cu)) throw new Error('Only administrators can change the plan');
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
    reportError('billing', e, 'create order');
    return { ok: false, error: 'Could not reach the payment service. Try again in a minute.' };
  }
  await rememberOrder(cu.org.id, newOrder(order.id, sel, c));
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
  const order = await orderOf(cu.org.id, String(r.orderId));
  if (!order) return { ok: false, error: 'This payment is for a different checkout. Refresh the page.' };
  if (!validCheckoutSignature(r.orderId, r.paymentId, r.signature)) return { ok: false, error: 'The payment could not be verified' };
  let p;
  try {
    p = await fetchPayment(r.paymentId);
    if (p.order_id !== order.id || p.amount !== order.amount * 100 || p.currency !== 'INR') return { ok: false, error: 'The payment does not match this checkout' };
    if (p.status === 'authorized') p = await capturePayment(p.id, p.amount);
    if (p.status !== 'captured') return { ok: false, error: 'The payment has not gone through yet. If money left your account, it is refunded automatically.' };
  } catch (e) {
    reportError('billing', e, 'confirm');
    return { ok: false, error: 'Could not check the payment. If it went through, your plan updates within a few minutes.' };
  }
  // 'already': the webhook got there first and recorded it.
  const done = await takePayment(p, 'checkout', cu);
  if (done.result === 'unmatched') return { ok: false, error: 'We have your payment, but it does not match this checkout. Vinnora has been told and will sort it out with you.' };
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
  await changeSubscription(cu.org.id, (now) => applyOrder(now ?? sub, newOrder(id, sel, c), id));
  await audit(cu, { category: 'billing', action: 'plan.activated-free', summary: `Switched to ${planText(sel)} without payment (development server)`, details: { ...sel, amount: c.amount } });
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** What is being paid for, as quoted now. */
function newOrder(id: string, sel: Selection, c: ReturnType<typeof checkoutQuote>): NonNullable<Subscription['order']> {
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

/** Stops the plan at the end of what is paid, or of the trial. Nothing is charged or refunded, and it can be taken back until then. */
export async function cancelPlan(reason: string): Promise<{ ok: true; message: string } | Fail> {
  const cu = await admin();
  const why = String(reason ?? '').trim().slice(0, 500);
  let end: Date | null = null;
  let already = false;
  await changeSubscription(cu.org.id, (now) => {
    const s = billingState(now);
    if (!now || (s.kind !== 'trial' && s.kind !== 'active' && s.kind !== 'due')) return now ?? ({ months: 12, startedAt: new Date().toISOString() } as Subscription);
    already = Boolean(now.cancelled);
    end = s.kind === 'trial' ? s.trialEnds : s.paidUntil;
    return already ? now : { ...now, cancelled: { at: new Date().toISOString(), by: cu.user.name, ...(why ? { reason: why } : {}) } };
  });
  if (!end) return { ok: false, error: 'This plan has no end date to cancel at. Write to us and we will close it for you.' };
  if (already) return { ok: false, error: 'This plan is already cancelled.' };
  await audit(cu, { category: 'billing', action: 'plan.cancelled', summary: `Cancelled the plan; it ends on ${formatDay(end)}`, details: { ends: (end as Date).toISOString(), reason: why || null } });
  revalidatePath('/', 'layout');
  return { ok: true, message: `Cancelled. Your apps stay open until ${formatDay(end)}.` };
}

/** Takes a cancellation back while the plan still runs. */
export async function keepPlan(): Promise<{ ok: true; message: string } | Fail> {
  const cu = await admin();
  let kept = false;
  await changeSubscription(cu.org.id, (now) => {
    if (!now?.cancelled || billingState(now).kind === 'unpaid') return now!;
    kept = true;
    const { cancelled: _c, ...rest } = now;
    void _c;
    return rest;
  });
  if (!kept) return { ok: false, error: 'There is no cancellation to take back. To open your apps again, pay for your plan.' };
  await audit(cu, { category: 'billing', action: 'plan.kept', summary: 'Took back the cancellation of the plan' });
  revalidatePath('/', 'layout');
  return { ok: true, message: 'Your plan is no longer cancelled.' };
}

/** A locked workspace can carry on with the free plan (one app, 2 users) instead of paying. */
export async function continueOnStarter(): Promise<{ ok: true } | Fail> {
  const cu = await admin();
  const sub = cu.org.subscription;
  if (billingState(sub).kind !== 'unpaid') return { ok: false, error: 'Your plan is paid up; nothing to change' };
  // The free plan has one app: the first one the workspace had.
  const app = parseApps(sub?.apps ?? []).slice(0, 1);
  let paid = false;
  await changeSubscription(cu.org.id, (now) => {
    // Paid for in the meantime: the plan stays.
    if (now && billingState(now).kind !== 'unpaid') {
      paid = true;
      return now;
    }
    const { order: _o, paidUntil: _p, trialEnds: _t, cancelled: _c, reminded: _r, ...kept } = now ?? ({ months: 1, startedAt: new Date().toISOString() } as Subscription);
    void _o;
    void _p;
    void _t;
    void _c;
    void _r;
    return { ...kept, plan: 'starter', apps: app.length ? app : ['crm'], users: 2, months: 1, pricePerMonth: 0, status: 'active', startedAt: new Date().toISOString() };
  });
  if (paid) return { ok: false, error: 'Your plan is paid up; nothing to change' };
  await audit(cu, { category: 'billing', action: 'plan.starter-chosen', summary: 'Moved to the free plan instead of paying', details: { from: sub?.plan ?? null, app: app[0] ?? 'crm' } });
  revalidatePath('/', 'layout');
  return { ok: true };
}
