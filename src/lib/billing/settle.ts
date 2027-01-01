/**
 * What follows a payment: the plan switched on, the audit trail, the GST invoice and its email, and word
 * to Vinnora's staff when something does not fit. Once an hour everything is compared with Razorpay's own
 * list, so a payment whose webhook never arrived is still applied. Server-only.
 */
import { and, eq, sql } from 'drizzle-orm';
import { parseApps } from '@/lib/app-catalog';
import { audit } from '@/lib/audit/log';
import type { CurrentUser } from '@/lib/auth/current';
import { emailConfigured, sendEmail } from '@/lib/automation/senders';
import { formatDay } from '@/lib/billing';
import { getDb } from '@/lib/db';
import { billingCounters, billingInvoices, billingOrders, billingPayments, billingRefunds, profiles, users } from '@/lib/db/schema';
import { appUrl } from '@/lib/env';
import { formatINR } from '@/lib/india';
import { vinnoraOrgId } from '@/lib/platform/access';
import { appsLabel, CONTACT_EMAIL, quote } from '@/lib/pricing';
import { reportError } from '@/lib/ops/report';
import { paymentsToCheck, settlePayment, type CapturedPayment, type Settled, type Via } from './activate';
import { documentsMissing, issueCreditNote, issueInvoice, notEmailed, type BillingInvoice } from './invoices';
import { capturePayment, listPayments, listRefunds, razorpayConfigured, type RazorpayRefund } from './razorpay';

const MAX_TO = 5;

/** The active administrators of a workspace. */
async function adminEmails(orgId: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db
    .select({ email: users.email })
    .from(users)
    .innerJoin(profiles, eq(profiles.id, users.profileId))
    .where(and(eq(users.orgId, orgId), eq(users.isActive, true), sql`${profiles.systemPermissions} ->> 'customizeApplication' = 'true'`))
    .orderBy(users.createdAt)
    .limit(MAX_TO);
  return rows.map((r) => r.email);
}

async function emailInvoice(inv: BillingInvoice) {
  if (!emailConfigured()) return;
  const to = await adminEmails(inv.orgId);
  if (!to.length) return;
  const what = inv.kind === 'invoice' ? 'tax invoice' : 'credit note';
  const link = appUrl() ? `${appUrl()}/print/plan-invoice/${inv.id}` : null;
  const rs = (paise: number) => formatINR(paise / 100);
  const sent = await sendEmail({
    fromName: 'Vinnora',
    replyTo: CONTACT_EMAIL,
    to,
    subject: `${inv.kind === 'invoice' ? 'Tax invoice' : 'Credit note'} ${inv.number} from Vinnora`,
    text: [
      `Hello,`,
      '',
      inv.kind === 'invoice' ? `Thank you for your payment. Here is the ${what} for it.` : `Your refund has been made. Here is the ${what} for it.`,
      '',
      `${inv.number}, ${formatDay(new Date(`${inv.issuedOn}T12:00:00+05:30`))}`,
      inv.description,
      `Before GST: ${rs(inv.taxable)}`,
      ...(inv.igst ? [`IGST: ${rs(inv.igst)}`] : [`CGST: ${rs(inv.cgst)}`, `SGST: ${rs(inv.sgst)}`]),
      `Total: ${rs(inv.total)}`,
      '',
      link ? `View it or save it as a PDF (sign in first): ${link}` : 'You can view it or save it as a PDF under Profile → Subscription Plan.',
    ].join('\n'),
  }).catch((e) => ({ status: 'failed' as const, message: String(e) }));
  if (sent.status !== 'done') return void reportError('billing', sent.message, `invoice email ${inv.number}`);
  const db = await getDb();
  await db.update(billingInvoices).set({ emailedAt: new Date() }).where(eq(billingInvoices.id, inv.id));
}

/** Tells Vinnora's staff about payments they should look at. Each is told once; they stay listed under Subscribers. */
export async function alertStaff() {
  const open = (await paymentsToCheck()).filter((p) => !p.alertedAt);
  if (!open.length) return 0;
  for (const p of open) reportError('billing', p.problem, `payment ${p.paymentId} needs a look`);
  if (!emailConfigured()) return open.length;
  const own = vinnoraOrgId();
  const staff = own ? await adminEmails(own) : [];
  const sent = await sendEmail({
    fromName: 'Vinnora billing',
    to: staff.length ? staff : [CONTACT_EMAIL],
    subject: `${open.length === 1 ? 'A payment needs' : `${open.length} payments need`} a look`,
    text: [...open.map((p) => `${p.paymentId}, ${formatINR(p.amountPaise / 100)}${p.org ? `, ${p.org}` : ''}: ${p.problem}`), '', `They are listed under Settings → Subscribers${appUrl() ? `: ${appUrl()}/setup/subscribers` : ''}.`].join('\n'),
  }).catch((e) => ({ status: 'failed' as const, message: String(e) }));
  if (sent.status !== 'done') return open.length;
  const db = await getDb();
  for (const p of open) await db.update(billingPayments).set({ alertedAt: new Date() }).where(eq(billingPayments.id, p.id));
  return open.length;
}

const planText = (s: { apps: string[]; months: number; users?: number }) => {
  const q = quote({ plan: 'standard', apps: parseApps(s.apps), months: s.months, users: s.users ?? 1 });
  return `${q.plan.name} · ${appsLabel(q.apps)} · ${q.users} login${q.users > 1 ? 's' : ''} · ${s.months === 12 ? 'yearly' : 'monthly'}`;
};

/** A captured payment: applied once, with its invoice. The customer's plan never waits for the invoice or an email. */
export async function takePayment(p: CapturedPayment, via: Via, by?: NonNullable<CurrentUser>): Promise<Settled> {
  const r = await settlePayment(p, via);
  if (r.result === 'activated') {
    const paid = r.payment;
    await audit(by ?? { orgId: r.orgId, name: 'Razorpay' }, {
      category: 'billing',
      action: 'plan.paid',
      summary: `Paid ₹${paid.amount.toLocaleString('en-IN')} for ${planText(paid)}`,
      details: { orderId: paid.orderId, paymentId: p.id, plan: paid.plan, apps: paid.apps, months: paid.months, users: paid.users, amount: paid.amount, gst: paid.gst, via },
    });
    try {
      const inv = await issueInvoice(p.id);
      if (inv) await emailInvoice(inv);
      else reportError('billing', "Vinnora's company details are incomplete", `no invoice for ${p.id} yet`);
    } catch (e) {
      reportError('billing', e, `invoice ${p.id}`);
    }
  }
  if (r.result !== 'already') await alertStaff().catch((e) => reportError('billing', e, 'alert'));
  return r;
}

/** A refund made in Razorpay: its credit note. Refunding a payment that fitted nothing settles it. */
export async function takeRefund(r: RazorpayRefund) {
  const db = await getDb();
  const mine = eq(billingPayments.razorpayPaymentId, r.payment_id);
  const [p] = await db.select().from(billingPayments).where(mine).limit(1);
  if (!p) return false;
  const [fresh] = await db.insert(billingRefunds).values({ razorpayRefundId: r.id, razorpayPaymentId: r.payment_id, amountPaise: r.amount }).onConflictDoNothing().returning({ id: billingRefunds.id });
  if (p.status === 'unmatched' && !p.resolvedAt) {
    const [{ back }] = await db.select({ back: sql<number>`coalesce(sum(${billingRefunds.amountPaise}), 0)::int` }).from(billingRefunds).where(eq(billingRefunds.razorpayPaymentId, r.payment_id));
    if (back >= p.amountPaise) await db.update(billingPayments).set({ resolvedAt: new Date(), resolution: 'Refunded' }).where(mine);
    return Boolean(fresh);
  }
  if (p.status !== 'applied') return Boolean(fresh);
  const note = await issueCreditNote(r.id);
  if (note && !note.emailedAt) await emailInvoice(note);
  return Boolean(fresh);
}

export interface Reconciled {
  activated: number;
  unmatched: number;
  invoices: number;
  creditNotes: number;
}

/** Compares the last days with Razorpay's own lists, and issues and emails whatever is still missing. */
export async function reconcile(days = 3): Promise<Reconciled> {
  const out: Reconciled = { activated: 0, unmatched: 0, invoices: 0, creditNotes: 0 };
  const db = await getDb();
  if (razorpayConfigured()) {
    const from = new Date(Date.now() - days * 86400_000);
    for (let p of await listPayments(from)) {
      try {
        if (p.status === 'authorized' && p.order_id) {
          // Paid, but the browser closed before it was confirmed: taken only for an open checkout of ours.
          const [o] = await db.select().from(billingOrders).where(eq(billingOrders.razorpayOrderId, p.order_id)).limit(1);
          if (o?.status === 'open' && o.amount * 100 === p.amount && p.currency === 'INR') p = await capturePayment(p.id, p.amount);
        }
        if (p.status !== 'captured') continue;
        const r = await takePayment(p, 'hourly check');
        if (r.result === 'activated') out.activated++;
        if (r.result === 'unmatched') out.unmatched++;
      } catch (e) {
        reportError('billing', e, `hourly check ${p.id}`);
      }
    }
    for (const r of await listRefunds(from)) if (r.status !== 'failed' && r.status !== 'pending') await takeRefund(r).catch((e) => reportError('billing', e, `refund ${r.id}`));
  }
  const missing = await documentsMissing();
  for (const id of missing.payments) if (await issueInvoice(id)) out.invoices++;
  for (const id of missing.refunds) if (await issueCreditNote(id)) out.creditNotes++;
  for (const inv of await notEmailed()) await emailInvoice(inv);
  await alertStaff();
  return out;
}

/** The hourly check, if nobody has made it in the last hour. */
export async function reconcileIfDue(now = Date.now()): Promise<Reconciled | null> {
  const db = await getDb();
  const at = Math.floor(now / 1000);
  const [mine] = await db
    .insert(billingCounters)
    .values({ key: 'last-check', last: at })
    .onConflictDoUpdate({ target: billingCounters.key, set: { last: at }, setWhere: sql`${billingCounters.last} <= ${at - 3600}` })
    .returning({ key: billingCounters.key });
  return mine ? reconcile() : null;
}
