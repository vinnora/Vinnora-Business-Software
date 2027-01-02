/** BIL-03: cancelling, refunds, reminders, failed payments, and reading your data after the plan ends. Razorpay and email are stand-ins. */
import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as exportRecords } from '@/app/api/records/export/route';
import { POST } from '@/app/api/billing/razorpay/route';
import { billingClosed, canOpenApp, getCurrentUser, managesPlan, requireUser } from '@/lib/auth/current';
import { billingState, GRACE_DAYS, READ_DAYS } from '@/lib/billing';
import { rememberOrder } from '@/lib/billing/activate';
import { cancelPlan, keepPlan } from '@/lib/billing/actions';
import { invoicesOf, refundsOf } from '@/lib/billing/invoices';
import { sendReminders } from '@/lib/billing/notify';
import { listRecords } from '@/lib/data/records';
import { orgs, type Subscription } from '@/lib/db/schema';
import { refundPayment } from '@/lib/platform/actions';
import { save, workspace } from './helpers';

const now = vi.hoisted(() => ({ who: { userId: '', orgId: '' }, headers: new Headers() }));
vi.mock('@/lib/auth/session', async (original) => ({ ...(await original<typeof import('@/lib/auth/session')>()), readSession: async () => ({ ...now.who, issuedAt: Math.floor(Date.now() / 1000), twoStep: true }) }));
vi.mock('next/server', async () => (await import('../node_modules/next/server.js')).default);
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => now.headers }));

type W = Awaited<ReturnType<typeof workspace>>;
const DAY = 86400_000;
const SECRET = 'webhook-test-secret';
const razorpay = { refunds: [] as { id: string; payment_id: string; amount: number }[], refunded: {} as Record<string, number>, status: 'processed', fail: false };
let mails: { to: string[]; subject: string; text: string }[] = [];
let mailDown = false;
let vinnora: W;
let n = 0;

const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const plan = (more: Partial<Subscription> = {}): Subscription => ({ plan: 'standard', apps: ['crm'], months: 12, users: 3, status: 'active', startedAt: at(-300), paidUntil: at(60), ...more }) as Subscription;
const set = (w: W, s: Subscription) => w.db.update(orgs).set({ subscription: s }).where(eq(orgs.id, w.orgId));
const sub = async (w: W) => (await w.db.select({ s: orgs.subscription }).from(orgs).where(eq(orgs.id, w.orgId)))[0].s as Subscription;
const as = (w: W, cu: { user: { id: string } } = w.admin) => void (now.who = { userId: cu.user.id, orgId: w.orgId });
const customer = async (s: Subscription = plan()) => {
  const w = await workspace();
  await w.db.update(orgs).set({ name: `Customer ${++n}`, stateCode: '29', subscription: s }).where(eq(orgs.id, w.orgId));
  as(w);
  return w;
};
const webhook = async (event: string, entity: Record<string, unknown>) => {
  const body = JSON.stringify({ event, payload: { payment: { entity } } });
  const r = await POST(new Request('http://localhost/api/billing/razorpay', { method: 'POST', body, headers: { 'x-razorpay-signature': createHmac('sha256', SECRET).update(body).digest('hex') } }));
  return ((await r.json()) as { result?: string }).result;
};
const open = async (w: W) => {
  const id = `order_l${++n}`;
  await rememberOrder(w.orgId, { id, plan: 'standard', apps: ['crm', 'finance'], months: 1, users: 1, subtotal: 899, credit: 0, gst: 162, amount: 1061, createdAt: new Date().toISOString() });
  return id;
};
/** A subscriber who has paid ₹1,061. */
const payer = async () => {
  const w = await customer(plan({ status: 'trial', paidUntil: undefined, trialEnds: at(10) }));
  const id = `pay_l${++n}`;
  expect(await webhook('payment.captured', { id, order_id: await open(w), amount: 106100, currency: 'INR', status: 'captured' })).toBe('activated');
  mails = [];
  as(vinnora);
  return { w, id };
};
const refund = (w: W, id: string, amount: number, refunded = 0, endPlan = false) => refundPayment(w.orgId, id, { amount, refunded, reason: 'Paid twice', endPlan });
const to = (p: Promise<unknown>) => p.then(() => 'went through', (e) => String((e as { digest?: string }).digest ?? e));

beforeAll(async () => {
  vinnora = await workspace();
  await vinnora.db.update(orgs).set({ legalName: 'Vinnora Test Pvt Ltd', gstin: '29AAGCB7383J1Z4', stateCode: '29', address: '1 Test Road', city: 'Bengaluru', pincode: '560001' }).where(eq(orgs.id, vinnora.orgId));
  Object.assign(process.env, { VINNORA_DEVELOPER_ORG_ID: vinnora.orgId, RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'not-a-real-key', RAZORPAY_WEBHOOK_SECRET: SECRET, RESEND_API_KEY: 'not-a-real-key', EMAIL_FROM: 'billing@example.test' });
  vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
    const u = new URL(url);
    if (u.hostname === 'api.resend.com') {
      if (mailDown) return new Response('down', { status: 500 });
      mails.push(JSON.parse(init!.body!));
      return new Response('{}');
    }
    if (u.hostname !== 'api.razorpay.com') throw new Error(`Unexpected call to ${u.hostname}`);
    const give = /payments\/(\w+)\/refund$/.exec(u.pathname);
    if (give) {
      if (razorpay.fail) return new Response('{}', { status: 502 });
      const amount = Number(JSON.parse(init!.body!).amount);
      const r = { id: `rfnd_${++n}`, payment_id: give[1], amount };
      razorpay.refunds.push(r);
      razorpay.refunded[give[1]] = (razorpay.refunded[give[1]] ?? 0) + amount;
      return Response.json({ ...r, status: razorpay.status });
    }
    const one = /payments\/(pay_\w+)$/.exec(u.pathname);
    if (one) return Response.json({ id: one[1], amount: 106100, currency: 'INR', status: 'captured', amount_refunded: razorpay.refunded[one[1]] ?? 0 });
    return Response.json({ items: [] });
  });
});
beforeEach(() => {
  mails = [];
  mailDown = false;
  now.headers = new Headers();
  Object.assign(razorpay, { refunds: [], status: 'processed', fail: false });
});

describe('BIL-03: cancelling', () => {
  it('keeps the apps open to the end of the term, can be taken back, and locks without grace days', async () => {
    const w = await customer();
    expect(await cancelPlan('Too big for us')).toMatchObject({ ok: true });
    expect(await sub(w)).toMatchObject({ cancelled: { reason: 'Too big for us' } });
    expect(billingState(await sub(w)).kind).toBe('active');
    expect(await cancelPlan('')).toMatchObject({ ok: false });
    expect(await keepPlan()).toMatchObject({ ok: true });
    expect((await sub(w)).cancelled).toBeUndefined();
    const ended = plan({ paidUntil: at(-1) });
    expect(billingState(ended).kind).toBe('due');
    expect(billingState({ ...ended, cancelled: { at: at(-9), by: 'A' } })).toMatchObject({ kind: 'unpaid', reason: 'cancelled' });
  });

  it('is for administrators, and paying again clears it', async () => {
    const w = await customer(plan({ status: 'trial', paidUntil: undefined, trialEnds: at(10) }));
    as(w, await w.person('Standard User'));
    await expect(cancelPlan('')).rejects.toThrow();
    as(w);
    expect(await cancelPlan('')).toMatchObject({ ok: true });
    await webhook('payment.captured', { id: `pay_l${++n}`, order_id: await open(w), amount: 106100, currency: 'INR', status: 'captured' });
    expect((await sub(w)).cancelled).toBeUndefined();
    expect(billingState(await sub(w)).kind).toBe('active');
  });
});

describe('BIL-03: refunds by Vinnora', () => {
  it('gives part of a payment back, with a credit note, and writes it down', async () => {
    const { w, id } = await payer();
    expect(await refund(w, id, 500)).toMatchObject({ ok: true });
    expect(razorpay.refunds).toMatchObject([{ payment_id: id, amount: 50000 }]);
    expect((await refundsOf(w.orgId)).get(id)).toBe(50000);
    expect((await invoicesOf(w.orgId)).find((i) => i.kind === 'credit_note')).toMatchObject({ total: 50000 });
    expect(mails.some((m) => m.subject.includes('redit note'))).toBe(true);
    const [o] = await w.db.select().from(orgs).where(eq(orgs.id, w.orgId));
    expect(o.platform?.log?.at(-1)).toMatchObject({ action: 'refund', detail: expect.stringContaining('Paid twice') });
    expect(billingState(o.subscription).kind).toBe('active');
  });

  it('never gives the same money back twice, or more than was paid', async () => {
    const { w, id } = await payer();
    const twice = await Promise.all([refund(w, id, 400), refund(w, id, 400)]);
    expect(twice.filter((r) => r.ok)).toHaveLength(1);
    expect(await refund(w, id, 700, 400)).toMatchObject({ ok: false, error: expect.stringContaining('661') });
    expect(await refund(w, id, 0, 400)).toMatchObject({ ok: false });
    expect(razorpay.refunds).toHaveLength(1);
    // One made on Razorpay's own dashboard counts too.
    razorpay.refunded[id] = 106100;
    expect(await refund(w, id, 100, 400)).toMatchObject({ ok: false });
    expect(razorpay.refunds).toHaveLength(1);
  });

  it('records nothing when Razorpay does not confirm, and no credit note while it is under way', async () => {
    const { w, id } = await payer();
    razorpay.fail = true;
    expect(await refund(w, id, 100)).toMatchObject({ ok: false });
    expect((await refundsOf(w.orgId)).size).toBe(0);
    Object.assign(razorpay, { fail: false, status: 'pending' });
    expect(await refund(w, id, 100)).toMatchObject({ ok: true, message: expect.stringContaining('being given back') });
    expect((await invoicesOf(w.orgId)).some((i) => i.kind === 'credit_note')).toBe(false);
  });

  it('can end the plan, and is only for Vinnora', async () => {
    const { w, id } = await payer();
    as(w);
    expect(await refund(w, id, 1061).catch(() => ({ ok: false }))).toMatchObject({ ok: false });
    expect(razorpay.refunds).toHaveLength(0);
    as(vinnora);
    const other = await customer();
    as(vinnora);
    expect(await refund(other, id, 1061)).toMatchObject({ ok: false });
    expect(await refund(w, id, 1061, 0, true)).toMatchObject({ ok: true });
    expect(billingState(await sub(w))).toMatchObject({ kind: 'unpaid', reason: 'cancelled' });
  });
});

describe('BIL-03: emails about the end of a plan', () => {
  const run = async (w: W, day: number) => {
    mails = [];
    await sendReminders(Date.now() + day * DAY);
    return mails.filter((m) => m.to.includes(w.admin.user.email)).map((m) => m.subject);
  };

  it('go out 14, 7 and 1 days before, and once after, one time each', async () => {
    const w = await customer(plan({ paidUntil: at(20) }));
    const got: number[] = [];
    for (const day of [0, 5, 6.5, 7, 13.5, 14, 19.5, 19.6, 20.5, 21]) if ((await run(w, day)).length) got.push(day);
    expect(got).toEqual([6.5, 13.5, 19.5, 20.5]);
  });

  it('are tried again when email is down, and start over for a new term', async () => {
    const w = await customer(plan({ status: 'trial', paidUntil: undefined, trialEnds: at(6) }));
    mailDown = true;
    expect(await run(w, 0)).toEqual([]);
    mailDown = false;
    expect(await run(w, 0)).toEqual([expect.stringContaining('free trial ends')]);
    expect(await run(w, 0)).toEqual([]);
    await set(w, plan({ paidUntil: at(13) }));
    expect(await run(w, 0)).toEqual([expect.stringContaining('plan ends')]);
  });

  it('do not ask someone who cancelled to renew', async () => {
    const w = await customer(plan({ paidUntil: at(5), cancelled: { at: at(-1), by: 'A' } }));
    expect(await run(w, 0)).toEqual([]);
    expect(await run(w, 5.5)).toEqual([expect.stringContaining('has ended')]);
  });

  it('tell the administrators once when a payment fails', async () => {
    const w = await customer();
    const order = await open(w);
    const fail = () => webhook('payment.failed', { id: `pay_l${++n}`, order_id: order, amount: 106100, currency: 'INR', status: 'failed', error_description: 'Card declined' });
    expect([await fail(), await fail()]).toEqual(['told', 'nothing to tell']);
    expect(mails).toMatchObject([{ to: [w.admin.user.email], text: expect.stringContaining('Card declined') }]);
    expect(await webhook('payment.failed', { id: 'pay_x', order_id: 'order_of_someone_else', status: 'failed' })).toBe('nothing to tell');
  });
});

describe('BIL-03: after the plan has ended', () => {
  const late = () => plan({ paidUntil: at(-GRACE_DAYS - 1) });

  it('people read and export, and change nothing', async () => {
    const w = await customer();
    const id = await save(w.admin, 'Customer', null, { name: 'Asha Traders' });
    await set(w, late());
    const cu = (await getCurrentUser())!;
    expect(canOpenApp(cu, 'crm')).toBe(true);
    expect((await listRecords(cu, 'Customer', {})).total).toBe(1);
    const res = await exportRecords(new NextRequest('http://localhost/api/records/export?object=Customer&format=csv'));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Asha Traders');
    await expect(save(cu, 'Customer', id, { name: 'Changed' })).rejects.toThrow();
    await expect(save(cu, 'Customer', null, { name: 'New' })).rejects.toThrow();
    expect(managesPlan(cu)).toBe(true);
  });

  it('turns every button to the checkout, except paying and the own account', async () => {
    const w = await customer(late());
    expect(await to(requireUser())).toBe('went through');
    now.headers = new Headers({ 'next-action': 'x' });
    expect(await to(requireUser())).toContain('/profile/plan/checkout');
    expect(await to(requireUser({ whileLocked: true }))).toBe('went through');
    await set(w, plan());
    expect(await to(requireUser())).toBe('went through');
  });

  it('closes when the days to read are over', async () => {
    const w = await customer(plan({ paidUntil: at(-GRACE_DAYS - READ_DAYS - 1) }));
    const cu = (await getCurrentUser())!;
    expect([billingClosed(cu), canOpenApp(cu, 'crm')]).toEqual([true, false]);
    // A sign-up that never paid or tried has nothing to read.
    await set(w, { plan: 'standard', apps: ['crm'], months: 12, startedAt: at(-1), status: 'pending' } as unknown as Subscription);
    expect(billingClosed((await getCurrentUser())!)).toBe(true);
  });
});
