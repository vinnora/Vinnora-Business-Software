/** BIL-01 and BIL-02: every payment to Vinnora reaches its plan and gets a GST invoice. Razorpay and email are stand-ins. */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { billingInvoices, billingOrders, billingPayments, orgs, type Subscription, type SubscriptionOrder } from '@/lib/db/schema';
import { changeSubscription, paymentsToCheck, rememberOrder } from '@/lib/billing/activate';
import { financialYear, invoicesOf, issueInvoice, sellerProblems } from '@/lib/billing/invoices';
import { reconcile, reconcileIfDue } from '@/lib/billing/settle';
import { POST } from '@/app/api/billing/razorpay/route';
import { workspace } from './helpers';

type W = Awaited<ReturnType<typeof workspace>>;
let vinnora: W;
const SECRET = 'webhook-test-secret';
/** What the stand-in Razorpay knows, and the emails sent. */
const razorpay = { payments: [] as Record<string, unknown>[], refunds: [] as Record<string, unknown>[], captured: [] as string[] };
let mails: { to: string[]; subject: string; text: string }[] = [];
let n = 0;

const SELLER = { legalName: 'Vinnora Test Pvt Ltd', gstin: '29AAGCB7383J1Z4', stateCode: '29', address: '1 Test Road', city: 'Bengaluru', pincode: '560001' };

async function customer(stateCode: string | null = '29') {
  const w = await workspace();
  await w.db.update(orgs).set({ name: `Customer ${++n}`, legalName: null, stateCode, subscription: { plan: 'standard', apps: ['crm', 'finance'], months: 12, users: 1, status: 'trial', trialEnds: '2099-01-01T00:00:00Z', startedAt: '2026-12-26T00:00:00Z' } }).where(eq(orgs.id, w.orgId));
  return w;
}
const order = (o: Partial<SubscriptionOrder> = {}): SubscriptionOrder => ({ id: `order_${++n}`, plan: 'standard', apps: ['crm', 'finance'], months: 1, users: 1, subtotal: 899, credit: 0, gst: 162, amount: 1061, createdAt: new Date(Date.now() - 60_000).toISOString(), ...o });
const open = async (w: W, o: Partial<SubscriptionOrder> = {}) => {
  const made = order(o);
  await rememberOrder(w.orgId, made);
  return made;
};
const paid = (o: SubscriptionOrder, more: Record<string, unknown> = {}) => ({ id: `pay_${++n}`, order_id: o.id, amount: o.amount * 100, currency: 'INR', status: 'captured', ...more });
const webhook = async (event: string, payload: Record<string, unknown>, secret = SECRET) => {
  const body = JSON.stringify({ event, payload });
  const r = await POST(new Request('http://localhost/api/billing/razorpay', { method: 'POST', body, headers: { 'x-razorpay-signature': createHmac('sha256', secret).update(body).digest('hex') } }));
  return r.ok ? ((await r.json()) as { result?: string }).result : r.status;
};
const pay = (p: Record<string, unknown>) => webhook('payment.captured', { payment: { entity: p } });
const sub = async (w: W) => (await w.db.select({ s: orgs.subscription }).from(orgs).where(eq(orgs.id, w.orgId)))[0].s as Subscription;

beforeAll(async () => {
  vinnora = await workspace();
  await vinnora.db.update(orgs).set(SELLER).where(eq(orgs.id, vinnora.orgId));
  Object.assign(process.env, { VINNORA_DEVELOPER_ORG_ID: vinnora.orgId, RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'not-a-real-key', RAZORPAY_WEBHOOK_SECRET: SECRET, RESEND_API_KEY: 'not-a-real-key', EMAIL_FROM: 'billing@example.test' });
  vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
    const u = new URL(url);
    if (u.hostname === 'api.resend.com') {
      mails.push(JSON.parse(init!.body!));
      return new Response('{}');
    }
    if (u.hostname !== 'api.razorpay.com') throw new Error(`Unexpected call to ${u.hostname}`);
    const capture = /payments\/(\w+)\/capture/.exec(u.pathname);
    if (capture) {
      razorpay.captured.push(capture[1]);
      const p = razorpay.payments.find((x) => x.id === capture[1])!;
      p.status = 'captured';
      return Response.json(p);
    }
    const skip = Number(u.searchParams.get('skip'));
    return Response.json({ items: (u.pathname.endsWith('/refunds') ? razorpay.refunds : razorpay.payments).slice(skip, skip + 100) });
  });
});
beforeEach(() => {
  mails = [];
  razorpay.payments = [];
  razorpay.refunds = [];
  razorpay.captured = [];
});

describe('BIL-01: whoever pays gets the plan', () => {
  it('activates either of two open checkouts', async () => {
    for (const which of [0, 1]) {
      const w = await customer();
      const o = [await open(w, { users: 2 }), await open(w, { users: 5 })];
      expect(await pay(paid(o[which]))).toBe('activated');
      expect(await sub(w)).toMatchObject({ status: 'active', users: [2, 5][which] });
      expect((await sub(w)).order).toBeUndefined();
    }
  });

  it('does nothing when the webhook repeats, even all at once', async () => {
    const w = await customer();
    const p = paid(await open(w));
    const results = await Promise.all(Array.from({ length: 8 }, () => pay(p)));
    expect(results.filter((r) => r === 'activated')).toHaveLength(1);
    const before = await sub(w);
    expect(await pay(p)).toBe('already');
    expect(await webhook('order.paid', { payment: { entity: p } })).toBe('already');
    expect(await sub(w)).toEqual(before);
    expect(before.payments).toHaveLength(1);
    expect(await invoicesOf(w.orgId)).toHaveLength(1);
  });

  it('is not undone by a checkout started at the same moment', async () => {
    const w = await customer();
    const o = await open(w);
    await Promise.all([pay(paid(o)), open(w), changeSubscription(w.orgId, (s) => ({ ...s!, users: s!.users }))]);
    expect(await sub(w)).toMatchObject({ status: 'active', payments: [{ orderId: o.id }] });
  });

  it('adds a second term when the same plan is paid twice, and tells staff', async () => {
    const w = await customer();
    const [a, b] = [await open(w), await open(w)];
    await pay(paid(a));
    const first = new Date((await sub(w)).paidUntil!);
    await pay(paid(b));
    expect(new Date((await sub(w)).paidUntil!).getTime()).toBeGreaterThan(first.getTime() + 27 * 86400_000);
    expect((await paymentsToCheck()).find((p) => p.orgId === w.orgId)?.problem).toMatch(/Paid twice/);
  });

  it('keeps a payment that fits nothing and alerts staff once', async () => {
    const w = await customer();
    const o = await open(w);
    expect(await pay(paid({ ...o, id: 'order_unknown' }))).toBe('unmatched');
    expect(await pay(paid(o, { amount: 100 }))).toBe('unmatched');
    expect((await sub(w)).status).toBe('trial');
    const alerts = mails.filter((m) => m.subject.includes('needs a look'));
    expect(alerts).toHaveLength(2);
    expect(alerts[1].text).toContain('₹1,061'.replace(',', ''));
    await reconcile();
    expect(mails.filter((m) => m.subject.includes('look'))).toHaveLength(2);
    expect((await paymentsToCheck()).length).toBeGreaterThanOrEqual(2);
    // The right payment still works afterwards.
    expect(await pay(paid(o))).toBe('activated');
  });

  it('finds payments whose webhook never came, and captures one left half done', async () => {
    const [a, b] = [await customer(), await customer()];
    razorpay.payments = [paid(await open(a)), paid(await open(b), { status: 'authorized' }), { ...paid(order()), status: 'failed' }];
    expect(await reconcile()).toMatchObject({ activated: 2, unmatched: 0 });
    expect(razorpay.captured).toHaveLength(1);
    expect([(await sub(a)).status, (await sub(b)).status]).toEqual(['active', 'active']);
    expect(await reconcile()).toMatchObject({ activated: 0 });
  });

  it('checks once an hour, however often it is asked', async () => {
    const now = Date.now();
    const r = await Promise.all([reconcileIfDue(now), reconcileIfDue(now), reconcileIfDue(now + 60_000)]);
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(await reconcileIfDue(now + 3_700_000)).not.toBeNull();
  });

  it('refuses a webhook with a wrong signature', async () => {
    const w = await customer();
    expect(await webhook('payment.captured', { payment: { entity: paid(await open(w)) } }, 'wrong')).toBe(400);
    expect((await sub(w)).status).toBe('trial');
  });

  it('carries over open checkouts and payments of workspaces made earlier', async () => {
    const w = await customer();
    const o = order();
    const old = { paymentId: 'pay_old', orderId: 'order_old', plan: 'standard', apps: ['crm'], months: 1, users: 3, value: 998, amount: 1178, gst: 180, paidAt: '2026-12-27T00:00:00Z', periodEnd: '2027-01-27T00:00:00Z' };
    await w.db.update(orgs).set({ subscription: { ...(await sub(w)), order: o, payments: [old] } }).where(eq(orgs.id, w.orgId));
    for (const s of readFileSync('drizzle/0021_billing.sql', 'utf8').split('--> statement-breakpoint').filter((x) => x.includes('INSERT INTO'))) await w.db.execute(sql.raw(s));
    expect(await w.db.select().from(billingOrders).where(eq(billingOrders.orgId, w.orgId))).toMatchObject([{ razorpayOrderId: o.id, status: 'open', amount: o.amount }]);
    expect(await w.db.select().from(billingPayments).where(eq(billingPayments.orgId, w.orgId))).toMatchObject([{ razorpayPaymentId: 'pay_old', status: 'applied', via: 'before' }]);
    expect(await pay(paid(o))).toBe('activated');
    // No invoices are made by themselves for payments from before.
    await reconcile();
    expect(await invoicesOf(w.orgId)).toHaveLength(1);
  });
});

describe('BIL-02: a GST invoice for each payment', () => {
  it('charges CGST and SGST in Vinnora’s state and IGST elsewhere, and adds up', async () => {
    const [near, far, none] = [await customer('29'), await customer('27'), await customer(null)];
    for (const w of [near, far, none]) await pay(paid(await open(w)));
    const [[a], [b], [c]] = await Promise.all([near, far, none].map((w) => invoicesOf(w.orgId)));
    expect(a).toMatchObject({ taxable: 89900, cgst: 8091, sgst: 8091, igst: 0, roundOff: 18, total: 106100, placeOfSupply: '29', sac: '997331', seller: { name: SELLER.legalName, gstin: SELLER.gstin } });
    expect(b).toMatchObject({ taxable: 89900, cgst: 0, sgst: 0, igst: 16182, roundOff: 18, total: 106100, placeOfSupply: '27' });
    expect(c).toMatchObject({ placeOfSupply: '29', cgst: 8091 });
    expect(mails.filter((m) => m.subject.startsWith('Tax invoice'))).toHaveLength(3);
    expect(mails[0].to).toHaveLength(1);
    expect(a.emailedAt).not.toBeNull();
  });

  it('uses the state in the customer’s GSTIN', async () => {
    const w = await customer('29');
    await w.db.update(orgs).set({ gstin: '27AAPFU0939F1ZV' }).where(eq(orgs.id, w.orgId));
    await pay(paid(await open(w)));
    expect((await invoicesOf(w.orgId))[0]).toMatchObject({ placeOfSupply: '27', igst: 16182, buyer: { gstin: '27AAPFU0939F1ZV' } });
  });

  it('numbers them one after another, without gaps, in each financial year', async () => {
    const ws = await Promise.all([1, 2, 3, 4, 5].map(() => customer()));
    const os = await Promise.all(ws.map((w) => open(w)));
    await Promise.all(os.map((o) => pay(paid(o))));
    const all = await vinnora.db.select().from(billingInvoices).where(eq(billingInvoices.kind, 'invoice'));
    const numbers = all.map((i) => i.number).sort();
    const series = `VIN/${financialYear(all[0].issuedOn)}`;
    expect(numbers).toEqual(numbers.map((_, i) => `${series}/${String(i + 1).padStart(5, '0')}`));
    expect(numbers[0].length).toBeLessThanOrEqual(16);
    expect([financialYear('2027-03-31'), financialYear('2027-04-01'), financialYear('2099-12-01')]).toEqual(['26-27', '27-28', '99-00']);
    const late = await customer();
    const p = paid(await open(late));
    await vinnora.db.insert(billingPayments).values({ razorpayPaymentId: String(p.id), orgId: late.orgId, amountPaise: 106100, status: 'applied', via: 'webhook', payment: { paymentId: String(p.id), orderId: 'o', plan: 'standard', apps: ['crm'], months: 1, value: 899, amount: 1061, gst: 162, paidAt: '', periodEnd: '2027-05-01T00:00:00Z' } });
    expect((await issueInvoice(String(p.id), new Date('2027-03-31T20:00:00Z')))?.number).toBe('VIN/27-28/00001');
  });

  it('gives a credit note for a refund, part by part, ending exactly at nothing', async () => {
    const w = await customer('27');
    const p = paid(await open(w));
    await pay(p);
    const refund = (amount: number) => ({ id: `rfnd_${++n}`, payment_id: p.id, amount, status: 'processed' });
    const r1 = refund(50000);
    expect(await webhook('refund.processed', { refund: { entity: r1 } })).toBe('refund recorded');
    expect(await webhook('refund.processed', { refund: { entity: r1 } })).toBe('nothing new');
    razorpay.refunds = [r1, refund(56100)];
    await reconcile();
    const docs = await invoicesOf(w.orgId);
    const notes = docs.filter((d) => d.kind === 'credit_note');
    const inv = docs.find((d) => d.kind === 'invoice')!;
    expect(notes).toHaveLength(2);
    for (const k of ['taxable', 'igst', 'roundOff', 'total'] as const) expect(notes.reduce((s, d) => s + d[k], 0)).toBe(inv[k]);
    expect(notes.every((d) => d.againstId === inv.id && /^VCN\//.test(d.number))).toBe(true);
    // More than was paid can't be credited.
    await webhook('refund.processed', { refund: { entity: refund(100) } });
    expect((await invoicesOf(w.orgId)).filter((d) => d.kind === 'credit_note')).toHaveLength(2);
  });

  it('settles a payment that fitted nothing once it is refunded', async () => {
    const p = paid(order());
    await pay(p);
    await webhook('refund.processed', { refund: { entity: { id: `rfnd_${++n}`, payment_id: p.id, amount: p.amount } } });
    expect((await paymentsToCheck()).some((x) => x.paymentId === p.id)).toBe(false);
  });

  it('waits for Vinnora’s own GSTIN, without holding up the plan, then issues and keeps it unchanged', async () => {
    await vinnora.db.update(orgs).set({ gstin: null }).where(eq(orgs.id, vinnora.orgId));
    const w = await customer();
    expect(await pay(paid(await open(w)))).toBe('activated');
    expect(await invoicesOf(w.orgId)).toHaveLength(0);
    expect(await sellerProblems()).toEqual(['a valid GSTIN']);
    await vinnora.db.update(orgs).set(SELLER).where(eq(orgs.id, vinnora.orgId));
    expect((await reconcile()).invoices).toBe(1);
    const [inv] = await invoicesOf(w.orgId);
    await vinnora.db.update(orgs).set({ address: 'Moved' }).where(eq(orgs.id, vinnora.orgId));
    await w.db.update(orgs).set({ name: 'Renamed' }).where(eq(orgs.id, w.orgId));
    await reconcile();
    expect(await invoicesOf(w.orgId)).toEqual([inv]);
  });
});
