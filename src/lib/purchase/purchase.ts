/**
 * Purchasing: calls for tenders (one requirement sent to several vendors as requests for quotation,
 * their offers compared and the best ordered), requests for quotation emailed to vendors (also
 * automatically for orders raised by reordering rules), vendor bills drafted from what was received,
 * and vendor scores from delivery, quantity and quality history. Server-only.
 */
import { sql } from 'drizzle-orm';
import { sendEmail } from '@/lib/automation/senders';
import { sharePath } from '@/lib/crm/share-link';
import { isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { formatINR } from '@/lib/india';
import { vendorFor } from '@/lib/inventory/receipts';
import { clean, eqData, isStocked, type Values } from '@/lib/inventory/stock';
import { unitInfo } from '@/lib/sales/fulfil';

type Result = { ok: true; message: string; id?: string } | { ok: false; error: string };
const opts = { quiet: true, skipDuplicateCheck: true } as const;
const OPEN_TENDER = ['Draft', 'Bids Invited'];

async function save(cu: CU, object: string, id: string | null, v: Values) {
  const { saveRecord } = await import('@/lib/data/records');
  return saveRecord(cu, object, id, v, opts);
}

/* ------------------------------------------------------------------ */
/* Calls for tenders                                                   */
/* ------------------------------------------------------------------ */

export const tenderLines = async (orgId: string, id: string) => rawRecords(orgId, 'PurchaseTenderLine', eqData('purchaseTender', id), 500);
export const tenderBids = async (orgId: string, id: string) => rawRecords(orgId, 'PurchaseOrder', eqData('purchaseTender', id), 200);

/** A request for quotation to each vendor (one not asked yet), with the tender's lines. */
export async function inviteVendors(cu: CU, tenderId: string, vendorIds: string[]): Promise<Result> {
  const orgId = cu.org.id;
  const t = await rawRecord(orgId, 'PurchaseTender', tenderId);
  if (!t) return { ok: false, error: 'Call for tenders not found' };
  if (!OPEN_TENDER.includes(str(t.data.status) || 'Draft')) return { ok: false, error: `This call for tenders is ${str(t.data.status).toLowerCase()}` };
  const lines = await tenderLines(orgId, tenderId);
  if (!lines.length) return { ok: false, error: 'Add the products wanted first' };
  const asked = new Set((await tenderBids(orgId, tenderId)).map((p) => str(p.data.vendor)));
  const today = isoDay();
  let made = 0;
  for (const vid of [...new Set(vendorIds)].filter(isId).slice(0, 30)) {
    if (asked.has(vid) || !(await rawRecord(orgId, 'Vendor', vid))) continue;
    const { id } = await save(cu, 'PurchaseOrder', null, clean({ vendor: vid, orderDate: today, expectedDate: str(t.data.neededBy) || undefined, deliverTo: t.data.warehouse, status: 'Draft', purchaseTender: tenderId, terms: t.data.terms, origin: `Call for tenders ${t.name}` }));
    for (const l of lines) {
      // No price: the vendor quotes it. A known price list price is filled in as a starting point.
      await save(cu, 'PurchaseOrderLine', null, clean({ purchaseOrder: id, product: l.data.product, quantity: l.data.quantity, unit: l.data.unit, description: l.data.specification }));
    }
    made++;
  }
  if (!made) return { ok: false, error: 'Choose vendors not asked yet' };
  await save(cu, 'PurchaseTender', tenderId, { status: 'Bids Invited' });
  return { ok: true, message: `${made} request${made === 1 ? '' : 's'} for quotation created; email them from each order` };
}

export interface BidView {
  po: RawRecord;
  vendor: RawRecord | null;
  total: number;
  lines: Map<string, { unitPrice: number; quantity: number; taxable: number }>;
  quotedAll: boolean;
  deliverBy: string;
}

/** Offers side by side: the price each vendor gave per product, totals, dates and vendor scores. */
export async function compareBids(orgId: string, tenderId: string) {
  const [lines, bids] = await Promise.all([tenderLines(orgId, tenderId), tenderBids(orgId, tenderId)]);
  const views: BidView[] = [];
  for (const po of bids) {
    const pl = await rawRecords(orgId, 'PurchaseOrderLine', eqData('purchaseOrder', po.id), 500);
    const m = new Map<string, { unitPrice: number; quantity: number; taxable: number }>();
    for (const l of pl) m.set(str(l.data.product), { unitPrice: num(l.data.unitPrice), quantity: num(l.data.quantity), taxable: lineValue(l.data) });
    views.push({ po, vendor: await rawRecord(orgId, 'Vendor', po.data.vendor), total: round2([...m.values()].reduce((s, x) => s + x.taxable, 0)), lines: m, quotedAll: lines.every((l) => (m.get(str(l.data.product))?.unitPrice ?? 0) > 0), deliverBy: str(po.data.arrivalDate) || str(po.data.expectedDate) });
  }
  const best = new Map<string, string>();
  for (const l of lines) {
    const p = str(l.data.product);
    const quoted = views.filter((b) => b.po.data.status !== 'Cancelled' && (b.lines.get(p)?.unitPrice ?? 0) > 0);
    const low = quoted.sort((a, b) => a.lines.get(p)!.unitPrice - b.lines.get(p)!.unitPrice)[0];
    if (low) best.set(p, low.po.id);
  }
  const complete = views.filter((b) => b.quotedAll && b.po.data.status !== 'Cancelled');
  const cheapest = complete.sort((a, b) => a.total - b.total)[0]?.po.id ?? null;
  return { lines, bids: views.sort((a, b) => (a.quotedAll === b.quotedAll ? a.total - b.total : a.quotedAll ? -1 : 1)), best, cheapest };
}

/** The chosen offer is confirmed; the other offers are cancelled and the tender closed. */
export async function chooseBid(cu: CU, tenderId: string, poId: string): Promise<Result> {
  const orgId = cu.org.id;
  const t = await rawRecord(orgId, 'PurchaseTender', tenderId);
  if (!t || !OPEN_TENDER.includes(str(t.data.status) || 'Draft')) return { ok: false, error: 'This call for tenders is closed' };
  const bids = await tenderBids(orgId, tenderId);
  const won = bids.find((b) => b.id === poId);
  if (!won) return { ok: false, error: 'That offer is not part of this call for tenders' };
  const pl = await rawRecords(orgId, 'PurchaseOrderLine', eqData('purchaseOrder', won.id), 500);
  if (!pl.length || pl.some((l) => !(num(l.data.unitPrice) > 0))) return { ok: false, error: 'Enter the vendor’s prices on every line first' };
  await save(cu, 'PurchaseOrder', won.id, { status: 'Confirmed' });
  let cancelled = 0;
  for (const b of bids) {
    if (b.id === won.id || ['Cancelled', 'Received', 'Billed'].includes(str(b.data.status))) continue;
    await save(cu, 'PurchaseOrder', b.id, { status: 'Cancelled' });
    cancelled++;
  }
  await save(cu, 'PurchaseTender', tenderId, { status: 'Bid Selected' });
  await patchData(orgId, tenderId, { chosenOrder: won.id });
  return { ok: true, id: won.id, message: `${won.name} confirmed${cancelled ? `; ${cancelled} other offer${cancelled === 1 ? '' : 's'} cancelled` : ''}` };
}

/* ------------------------------------------------------------------ */
/* Requests for quotation by email                                     */
/* ------------------------------------------------------------------ */

/** Emails a request for quotation (or order) to its vendor; marks it Sent. For automatic sends. */
export async function sendRfq(cu: CU, poId: string, origin: string): Promise<Result> {
  const orgId = cu.org.id;
  const po = await rawRecord(orgId, 'PurchaseOrder', poId);
  if (!po) return { ok: false, error: 'Purchase order not found' };
  const vendor = await rawRecord(orgId, 'Vendor', po.data.vendor);
  const to = str(vendor?.data.email);
  if (!to) return { ok: false, error: `${vendor?.name ?? 'The vendor'} has no email` };
  const org = cu.org;
  const lines = await rawRecords(orgId, 'PurchaseOrderLine', eqData('purchaseOrder', poId), 500);
  const items: string[] = [];
  for (const l of lines) items.push(`- ${(await rawRecord(orgId, 'Product', l.data.product))?.name ?? l.name}${str(l.data.vendorCode) ? ` (your code ${str(l.data.vendorCode)})` : ''}: ${num(l.data.quantity)} ${str(l.data.unit)}`);
  const text = [
    `Dear ${vendor?.name ?? 'Sir/Madam'},`,
    '',
    `Please send us your best prices and delivery dates for request for quotation ${po.name} from ${org.legalName || org.name}:`,
    ...items,
    ...(str(po.data.vendorMessage) ? ['', str(po.data.vendorMessage)] : []),
    '',
    `View or download it: ${origin}${sharePath('PurchaseOrder', poId)}`,
    '',
    'Regards,',
    org.legalName || org.name,
  ].join('\n');
  const r = await sendEmail({ org: orgId, fromName: org.name, replyTo: cu.user.email, to: [to], subject: `Request for quotation ${po.name} from ${org.legalName || org.name}`, text });
  if (r.status === 'failed') return { ok: false, error: r.message ?? 'The email could not be sent' };
  if (r.status === 'skipped') return { ok: false, error: r.message ?? 'Email is not set up on this server' };
  await patchData(orgId, poId, { rfqSentOn: new Date().toISOString(), status: po.data.status === 'Draft' ? 'Sent' : undefined });
  return { ok: true, message: `Sent to ${to}` };
}

/** Draft orders raised by reordering rules for vendors who take RfQs by email are sent at once. */
export async function autoSendRfqs(cu: CU, poIds: string[]): Promise<number> {
  const origin = process.env.APP_URL?.replace(/\/+$/, '') || '';
  if (!origin) return 0;
  let sent = 0;
  for (const id of poIds) {
    const po = await rawRecord(cu.org.id, 'PurchaseOrder', id);
    if (!po || po.data.status !== 'Draft' || str(po.data.rfqSentOn)) continue;
    const vendor = await rawRecord(cu.org.id, 'Vendor', po.data.vendor);
    if (vendor?.data.autoSendRfq !== true || !str(vendor.data.email)) continue;
    if ((await sendRfq(cu, id, origin)).ok) sent++;
  }
  return sent;
}

/* ------------------------------------------------------------------ */
/* Vendor bills from purchase orders                                   */
/* ------------------------------------------------------------------ */

/**
 * What can be billed: goods as received, services and other non-stock items as ordered, less what
 * earlier bills of the order already cover.
 */
/** A line's taxable value: a formula field, so it is worked out here from the stored values. */
function lineValue(d: Record<string, unknown>): number {
  return round2(num(d.quantity) * num(d.unitPrice) * (1 - num(d.discount) / 100));
}

export async function billable(orgId: string, poId: string) {
  const lines = await rawRecords(orgId, 'PurchaseOrderLine', eqData('purchaseOrder', poId), 500);
  let taxable = 0;
  let gst = 0;
  const ledgers = new Set<string>();
  const heads = new Set<string>();
  for (const l of lines) {
    const product = await rawRecord(orgId, 'Product', l.data.product);
    const qty = num(l.data.quantity);
    if (!(qty > 0)) continue;
    const { per } = product ? await unitInfo(orgId, product, l.data.unit) : { per: 1 };
    const got = product && isStocked(product) ? num(l.data.receivedQty) / (per || 1) : qty;
    const share = Math.min(1, Math.max(0, got / qty));
    const lineTaxable = lineValue(l.data);
    taxable += lineTaxable * share;
    gst += ((lineTaxable * num(l.data.gstRate)) / 100) * share;
    if (share > 0) {
      ledgers.add(str(product?.data.expenseLedger));
      heads.add(product && isStocked(product) ? (product.data.category === 'Finished Goods' ? 'Trading Goods' : 'Raw Material') : 'Services');
    }
  }
  const bills = (await rawRecords(orgId, 'VendorBill', eqData('purchaseOrder', poId), 100)).filter((b) => b.data.status !== 'Cancelled');
  const billedTaxable = bills.reduce((s, b) => s + num(b.data.taxableAmount), 0);
  const billedGst = bills.reduce((s, b) => s + num(b.data.gstAmount), 0);
  return {
    taxable: round2(Math.max(0, taxable - billedTaxable)),
    gst: round2(Math.max(0, gst - billedGst)),
    ledger: ledgers.size === 1 && isId([...ledgers][0]) ? [...ledgers][0] : undefined,
    head: heads.size === 1 ? [...heads][0] : undefined,
    bills: bills.length,
  };
}

export async function billFromPo(cu: CU, poId: string, input: { vendorInvoiceNo: string; billDate?: string }): Promise<Result> {
  const orgId = cu.org.id;
  const po = await rawRecord(orgId, 'PurchaseOrder', poId);
  if (!po) return { ok: false, error: 'Purchase order not found' };
  if (['Draft', 'Awaiting Approval', 'Sent', 'Cancelled'].includes(str(po.data.status))) return { ok: false, error: 'Confirm the order before billing it' };
  const no = input.vendorInvoiceNo.trim().slice(0, 60);
  if (!no) return { ok: false, error: 'Enter the vendor’s invoice number' };
  const b = await billable(orgId, poId);
  if (!(b.taxable > 0)) return { ok: false, error: b.bills ? 'Everything received is already billed' : 'Nothing received yet to bill' };
  const day = /^\d{4}-\d{2}-\d{2}$/.test(str(input.billDate)) ? str(input.billDate) : isoDay();
  const { id } = await save(cu, 'VendorBill', null, clean({ vendor: po.data.vendor, purchaseOrder: poId, vendorInvoiceNo: no, billDate: day, status: 'Draft', taxableAmount: b.taxable, gstAmount: b.gst, expenseHead: b.head, expenseLedger: b.ledger, notes: `Drafted from ${po.name}` }));
  return { ok: true, id, message: `Draft bill for ${formatINR(b.taxable + b.gst)}` };
}

/* ------------------------------------------------------------------ */
/* Vendor scores                                                       */
/* ------------------------------------------------------------------ */

export interface VendorScore {
  onTime: number | null;
  fill: number | null;
  quality: number | null;
  score: number | null;
  receipts: number;
  orders: number;
}

const pctOf = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/** On-time receipts, quantity delivered against ordered (closed orders), and checks passed. */
export async function scoreVendor(orgId: string, vendorId: string, since = ''): Promise<VendorScore> {
  const pos = (await rawRecords(orgId, 'PurchaseOrder', eqData('vendor', vendorId), 5000)).filter((p) => p.data.status !== 'Cancelled' && p.data.status !== 'Draft' && str(p.data.orderDate) >= since);
  let onTime = 0;
  let dated = 0;
  let ordered = 0;
  let received = 0;
  for (const po of pos) {
    const due = str(po.data.arrivalDate) || str(po.data.expectedDate);
    const moves = await rawRecords(orgId, 'StockMove', sql`${eqData('purchaseOrder', po.id)} and ${eqData('status', 'Done')}`, 2000);
    for (const m of moves) {
      if (m.data.moveType !== 'Goods Receipt' || !due) continue;
      dated++;
      if (str(m.data.moveDate) <= due) onTime++;
    }
    const closed = ['Received', 'Billed'].includes(str(po.data.status)) || (due && due < isoDay());
    if (!closed) continue;
    for (const l of await rawRecords(orgId, 'PurchaseOrderLine', eqData('purchaseOrder', po.id), 500)) {
      const product = await rawRecord(orgId, 'Product', l.data.product);
      if (!product || !isStocked(product)) continue;
      const { per } = await unitInfo(orgId, product, l.data.unit);
      const q = num(l.data.quantity) * (per || 1);
      ordered += q;
      received += Math.min(q, num(l.data.receivedQty));
    }
  }
  const checks = (await rawRecords(orgId, 'QualityCheck', eqData('vendor', vendorId), 5000)).filter((c) => c.data.result !== 'Pending' && str(c.data.checkDate) >= since);
  const passed = checks.filter((c) => ['Pass', 'Pass with Deviation'].includes(str(c.data.result))).length;
  const parts: [number | null, number][] = [
    [pctOf(onTime, dated), 0.4],
    [pctOf(received, ordered), 0.3],
    [pctOf(passed, checks.length), 0.3],
  ];
  const have = parts.filter(([v]) => v !== null) as [number, number][];
  const w = have.reduce((s, [, x]) => s + x, 0);
  return { onTime: parts[0][0], fill: parts[1][0], quality: parts[2][0], score: w ? Math.round(have.reduce((s, [v, x]) => s + v * x, 0) / w) : null, receipts: dated, orders: pos.length };
}

/** Scores every vendor with orders over the last year (nightly, or on request). */
export async function scoreVendors(orgId: string): Promise<number> {
  const since = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  let n = 0;
  for (const v of await rawRecords(orgId, 'Vendor', undefined, 5000)) {
    const s = await scoreVendor(orgId, v.id, since);
    if (!s.orders && v.data.vendorScore === undefined) continue;
    await patchData(orgId, v.id, { onTimeRate: s.onTime, fillRate: s.fill, qualityRate: s.quality, vendorScore: s.score, scoreUpdated: isoDay() });
    n++;
  }
  return n;
}

/** The vendor who would supply a product (priority, then price), for the tender page's suggestions. */
export async function suggestedVendors(orgId: string, productIds: string[]): Promise<string[]> {
  const out = new Set<string>();
  for (const pid of productIds) {
    for (const vp of await rawRecords(orgId, 'VendorPrice', eqData('product', pid), 200)) if (isId(vp.data.vendor)) out.add(str(vp.data.vendor));
    const p = await rawRecord(orgId, 'Product', pid);
    if (p && isId(p.data.mainVendor)) out.add(str(p.data.mainVendor));
    if (p) {
      const v = await vendorFor(orgId, p, 1);
      if (v) out.add(v.vendor);
    }
  }
  return [...out];
}
