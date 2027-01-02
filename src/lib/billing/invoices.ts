/**
 * Vinnora's own GST invoices to its subscribers: one for each payment, and a credit note for each
 * refund. The seller is Vinnora's workspace (VINNORA_DEVELOPER_ORG_ID), as its Company Details say.
 * Numbers run without gaps in a series for each financial year; what is issued never changes. Server-only.
 */
import { and, asc, desc, eq, isNull, notExists, sql } from 'drizzle-orm';
import { isAppKey } from '@/lib/app-catalog';
import { formatDay } from '@/lib/billing';
import { getDb } from '@/lib/db';
import { billingCounters, billingInvoices, billingPayments, billingRefunds, orgs, type BillingParty } from '@/lib/db/schema';
import { istDay, isValidGSTIN } from '@/lib/india';
import { vinnoraOrgId } from '@/lib/platform/access';
import { appsLabel, GST_RATE, SAC_CODE } from '@/lib/pricing';

export type BillingInvoice = typeof billingInvoices.$inferSelect;
type OrgRow = typeof orgs.$inferSelect;

const partyOf = (o: OrgRow): BillingParty => {
  const gstin = o.gstin?.trim().toUpperCase() || undefined;
  return { name: o.legalName?.trim() || o.name, gstin, address: o.address?.trim() || undefined, city: o.city?.trim() || undefined, pincode: o.pincode?.trim() || undefined, stateCode: gstin?.slice(0, 2) || o.stateCode || undefined };
};

/** What is still missing before Vinnora can issue a tax invoice; empty when it can. */
export async function sellerProblems(): Promise<string[]> {
  const own = vinnoraOrgId();
  if (!own) return ['VINNORA_DEVELOPER_ORG_ID is not set on this server'];
  const db = await getDb();
  const [o] = await db.select().from(orgs).where(eq(orgs.id, own)).limit(1);
  return o ? missingFor(o) : ["Vinnora's own workspace was not found"];
}
function missingFor(o: OrgRow) {
  const out: string[] = [];
  if (!o.gstin || !isValidGSTIN(o.gstin)) out.push('a valid GSTIN');
  if (!o.address?.trim()) out.push('the address');
  if (!o.city?.trim() || !o.pincode?.trim()) out.push('the city and PIN code');
  return out;
}

/** "26-27" for a day in India's financial year. */
export const financialYear = (day: string) => {
  const y = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0);
  return `${String(y % 100).padStart(2, '0')}-${String((y + 1) % 100).padStart(2, '0')}`;
};

/** GST on `taxable` paise: half to the centre and half to the state within one state, else all to the centre. */
export function gstSplit(taxable: number, sellerState: string, buyerState: string) {
  const tax = taxable * GST_RATE;
  if (sellerState !== buyerState) return { cgst: 0, sgst: 0, igst: Math.round(tax) };
  const half = Math.round(tax / 2);
  return { cgst: half, sgst: half, igst: 0 };
}

type Tx = Parameters<Parameters<Awaited<ReturnType<typeof getDb>>['transaction']>[0]>[0];
/** The next number of a series. Taken in the transaction that saves the document, so none is ever skipped. */
async function nextNumber(tx: Tx, prefix: 'VIN' | 'VCN', day: string) {
  const key = `${prefix}/${financialYear(day)}`;
  const [c] = await tx.insert(billingCounters).values({ key, last: 1 }).onConflictDoUpdate({ target: billingCounters.key, set: { last: sql`${billingCounters.last} + 1` } }).returning({ last: billingCounters.last });
  return `${key}/${String(c.last).padStart(5, '0')}`;
}

/** The invoice of a payment, issued if it has none yet. Null while Vinnora's own details are incomplete. */
export async function issueInvoice(razorpayPaymentId: string, now = new Date()): Promise<BillingInvoice | null> {
  const own = vinnoraOrgId();
  if (!own) return null;
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(billingPayments).where(eq(billingPayments.razorpayPaymentId, razorpayPaymentId)).for('update').limit(1);
    if (!p || p.status !== 'applied' || !p.orgId || !p.payment) return null;
    const [have] = await tx.select().from(billingInvoices).where(and(eq(billingInvoices.razorpayPaymentId, razorpayPaymentId), eq(billingInvoices.kind, 'invoice'))).limit(1);
    if (have) return have;
    const [seller] = await tx.select().from(orgs).where(eq(orgs.id, own)).limit(1);
    const [buyer] = await tx.select().from(orgs).where(eq(orgs.id, p.orgId)).limit(1);
    if (!seller || missingFor(seller).length || !buyer) return null;
    const from = partyOf(seller);
    const to = partyOf(buyer);
    // No state on record: the place of supply is where the supplier is.
    const pos = to.stateCode ?? from.stateCode!;
    const pay = p.payment;
    const taxable = (pay.amount - pay.gst) * 100;
    const tax = gstSplit(taxable, from.stateCode!, pos);
    const day = istDay(now);
    const users = pay.users ?? 1;
    const [inv] = await tx
      .insert(billingInvoices)
      .values({
        kind: 'invoice',
        number: await nextNumber(tx, 'VIN', day),
        issuedOn: day,
        orgId: p.orgId,
        razorpayPaymentId,
        seller: from,
        buyer: to,
        placeOfSupply: pos,
        description: `Vinnora subscription: ${appsLabel(pay.apps.filter(isAppKey))}, ${users} login${users === 1 ? '' : 's'}, ${pay.months === 12 ? 'yearly' : 'monthly'}, until ${formatDay(new Date(pay.periodEnd))}`,
        sac: SAC_CODE,
        taxable,
        ...tax,
        roundOff: p.amountPaise - taxable - tax.cgst - tax.sgst - tax.igst,
        total: p.amountPaise,
      })
      .returning();
    return inv;
  });
}

/** The credit note of a refund, once the payment has its invoice. */
export async function issueCreditNote(razorpayRefundId: string, now = new Date()): Promise<BillingInvoice | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(billingRefunds).where(eq(billingRefunds.razorpayRefundId, razorpayRefundId)).limit(1);
    if (!r) return null;
    // The invoice's row is the lock: two refunds of one payment take their turn.
    const [inv] = await tx.select().from(billingInvoices).where(and(eq(billingInvoices.razorpayPaymentId, r.razorpayPaymentId), eq(billingInvoices.kind, 'invoice'))).for('update').limit(1);
    if (!inv) return null;
    const notes = await tx.select().from(billingInvoices).where(eq(billingInvoices.againstId, inv.id));
    const have = notes.find((n) => n.razorpayRefundId === razorpayRefundId);
    if (have) return have;
    const left = (k: 'taxable' | 'cgst' | 'sgst' | 'igst' | 'total') => inv[k] - notes.reduce((s, n) => s + n[k], 0);
    if (r.amountPaise <= 0 || r.amountPaise > left('total')) return null;
    // The last of it takes back exactly what is left; part of it, its share.
    const all = r.amountPaise === left('total');
    const taxable = all ? left('taxable') : Math.round(r.amountPaise / (1 + GST_RATE));
    const tax = all ? { cgst: left('cgst'), sgst: left('sgst'), igst: left('igst') } : gstSplit(taxable, inv.seller.stateCode!, inv.placeOfSupply);
    const day = istDay(now);
    const [note] = await tx
      .insert(billingInvoices)
      .values({
        kind: 'credit_note',
        number: await nextNumber(tx, 'VCN', day),
        issuedOn: day,
        orgId: inv.orgId,
        razorpayPaymentId: inv.razorpayPaymentId,
        razorpayRefundId,
        againstId: inv.id,
        seller: inv.seller,
        buyer: inv.buyer,
        placeOfSupply: inv.placeOfSupply,
        description: `Refund of ${inv.description}`,
        sac: inv.sac,
        taxable,
        ...tax,
        roundOff: r.amountPaise - taxable - tax.cgst - tax.sgst - tax.igst,
        total: r.amountPaise,
      })
      .returning();
    return note;
  });
}

/** Payments with no invoice and refunds with no credit note, oldest first. Payments from before these tables are left to staff. */
export async function documentsMissing() {
  const db = await getDb();
  const payments = await db
    .select({ id: billingPayments.razorpayPaymentId })
    .from(billingPayments)
    .where(and(eq(billingPayments.status, 'applied'), sql`${billingPayments.via} <> 'before'`, notExists(db.select({ one: sql`1` }).from(billingInvoices).where(and(eq(billingInvoices.razorpayPaymentId, billingPayments.razorpayPaymentId), eq(billingInvoices.kind, 'invoice'))))))
    .orderBy(asc(billingPayments.createdAt));
  const refunds = await db
    .select({ id: billingRefunds.razorpayRefundId })
    .from(billingRefunds)
    .where(notExists(db.select({ one: sql`1` }).from(billingInvoices).where(eq(billingInvoices.razorpayRefundId, billingRefunds.razorpayRefundId))))
    .orderBy(asc(billingRefunds.createdAt));
  return { payments: payments.map((p) => p.id), refunds: refunds.map((r) => r.id) };
}

export async function notEmailed() {
  const db = await getDb();
  return db.select().from(billingInvoices).where(isNull(billingInvoices.emailedAt)).orderBy(asc(billingInvoices.createdAt)).limit(200);
}

/** A workspace's invoices and credit notes, newest first. */
export async function invoicesOf(orgId: string): Promise<BillingInvoice[]> {
  const db = await getDb();
  return db.select().from(billingInvoices).where(eq(billingInvoices.orgId, orgId)).orderBy(desc(billingInvoices.createdAt), desc(billingInvoices.number));
}

/** What has been refunded of each of a workspace's payments, in paise. */
export async function refundsOf(orgId: string): Promise<Map<string, number>> {
  const db = await getDb();
  const rows = await db
    .select({ id: billingRefunds.razorpayPaymentId, back: sql<number>`sum(${billingRefunds.amountPaise})::int` })
    .from(billingRefunds)
    .innerJoin(billingPayments, eq(billingPayments.razorpayPaymentId, billingRefunds.razorpayPaymentId))
    .where(eq(billingPayments.orgId, orgId))
    .groupBy(billingRefunds.razorpayPaymentId);
  return new Map(rows.map((r) => [r.id, Number(r.back)]));
}

export async function getInvoice(id: string): Promise<(BillingInvoice & { against: string | null }) | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const db = await getDb();
  const [inv] = await db.select().from(billingInvoices).where(eq(billingInvoices.id, id)).limit(1);
  if (!inv) return null;
  const [against] = inv.againstId ? await db.select({ number: billingInvoices.number, on: billingInvoices.issuedOn }).from(billingInvoices).where(eq(billingInvoices.id, inv.againstId)).limit(1) : [];
  return { ...inv, against: against ? `${against.number} of ${formatDay(new Date(`${against.on}T12:00:00+05:30`))}` : null };
}
