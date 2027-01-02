/**
 * Financial statements from posted journal lines (trial balance, profit and loss, balance sheet) and
 * the GST summary from invoices, credit notes and vendor bills, on an accrual or cash basis.
 * Server-only; callers check the user may read ledgers.
 */
import { sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import type { FilterCondition } from '@/lib/db/schema';
import { listAllRecords, RecordError, type RecordView } from '@/lib/data/records';
import { gstSplitter, isZeroRated } from './gst-split';
import { rawRecords, num, round2, str, type CU } from './system';

export interface AccountRow {
  id: string;
  code: string;
  name: string;
  group: string;
  type: string;
  opening: number;
  debit: number;
  credit: number;
  /** opening + debit − credit (debit-positive). */
  closing: number;
}

/** Ledger movements between two dates (inclusive); `from` empty = from the beginning (with opening balances). */
export async function ledgerMovements(cu: CU, from: string, to: string): Promise<AccountRow[]> {
  const db = await getDb();
  const rows = (await db.execute(sql`
    select l.data->>'account' as account,
           coalesce(sum(case when e.data->>'entryDate' < ${from || '0000-01-01'} then coalesce((l.data->>'debit')::numeric, 0) - coalesce((l.data->>'credit')::numeric, 0) else 0 end), 0) as before,
           coalesce(sum(case when e.data->>'entryDate' >= ${from || '0000-01-01'} then coalesce((l.data->>'debit')::numeric, 0) else 0 end), 0) as debit,
           coalesce(sum(case when e.data->>'entryDate' >= ${from || '0000-01-01'} then coalesce((l.data->>'credit')::numeric, 0) else 0 end), 0) as credit
    from records l
    join objects ol on ol.id = l.object_id and ol.api_name = 'JournalLine'
    join records e on e.id::text = l.data->>'journalEntry' and e.is_deleted = false
    where l.org_id = ${cu.org.id} and l.is_deleted = false and l.data->>'isPosted' = 'true'
      and e.data->>'status' = 'Posted' and e.data->>'entryDate' <= ${to}
    group by 1`)) as unknown as { rows?: Record<string, unknown>[] } | Record<string, unknown>[];
  const list = (Array.isArray(rows) ? rows : (rows.rows ?? [])) as { account: string; before: unknown; debit: unknown; credit: unknown }[];
  const move = new Map(list.map((r) => [r.account, r]));
  const accounts = await rawRecords(cu.org.id, 'LedgerAccount', sql`true`);
  return accounts
    .map((a) => {
      const m = move.get(a.id);
      const opening = round2(num(a.data.openingBalance) + num(m?.before));
      const debit = round2(num(m?.debit));
      const credit = round2(num(m?.credit));
      return { id: a.id, code: str(a.data.code), name: a.name, group: str(a.data.accountGroup) || 'Assets', type: str(a.data.accountType), opening, debit, credit, closing: round2(opening + debit - credit) };
    })
    .sort((a, b) => (a.code || a.name).localeCompare(b.code || b.name, undefined, { numeric: true }));
}

export const GROUP_ORDER = ['Assets', 'Liabilities', 'Equity', 'Income', 'Expenses'];

/* ------------------------------------------------------------------ */
/* GST                                                                 */
/* ------------------------------------------------------------------ */

export interface GstLine {
  id: string;
  object: string;
  name: string;
  party: string;
  date: string;
  share: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
}

export interface GstSummary {
  outward: GstLine[];
  credits: GstLine[];
  /** Purchases under reverse charge, with the tax the workspace pays itself (claimed back under inward). */
  reverse: GstLine[];
  inward: GstLine[];
  totals: { outTaxable: number; outTax: number; creditTax: number; itc: number; rcmTax: number; net: number };
  /** The same figures by GSTR-3B box. */
  boxes: { box: string; label: string; taxable: number; tax: number; igst: number; cgst: number; sgst: number }[];
  /** Bills and notes with GST whose other party has no GSTIN or state: shown as IGST. */
  unplaced: string[];
}

const listOr = async (cu: CU, object: string, filters: FilterCondition[]): Promise<RecordView[]> => {
  try {
    return (await listAllRecords(cu, object, { filters }, 5000)).records;
  } catch (e) {
    if (e instanceof RecordError) return [];
    throw e;
  }
};

/** Documents brought forward from earlier software, cancelled ones left out. */
export const listOpening = (cu: CU, object: string) => listOr(cu, object, [{ field: 'isOpening', operator: 'equals', value: 'true' }, { field: 'status', operator: 'notEquals', value: 'Cancelled' }]);
/** They were in the returns made with that software. */
const ours = (rs: RecordView[]) => rs.filter((r) => r.values.isOpening !== true);

const inRange = (field: string, from: string, to: string) => [
  { field, operator: 'greaterOrEqual' as const, value: from },
  { field, operator: 'lessOrEqual' as const, value: to },
];
const live = [
  { field: 'status', operator: 'notEquals' as const, value: 'Draft' },
  { field: 'status', operator: 'notEquals' as const, value: 'Cancelled' },
];

/**
 * Output tax on invoices, less credit notes, and input tax credit on vendor bills. Accrual: by
 * document date. Cash: the share of each document paid in the period, by payment date.
 */
export async function gstSummary(cu: CU, from: string, to: string, basis: 'accrual' | 'cash'): Promise<GstSummary> {
  const gst = await gstSplitter(cu);
  const unplaced = new Set<string>();
  const split = (r: RecordView, s: { cgst: number; sgst: number; igst: number; unknown: boolean }) => {
    if (s.unknown) unplaced.add(str(r.values.name));
    return { cgst: s.cgst, sgst: s.sgst, igst: s.igst };
  };
  // Returns are in rupees.
  const inr = (r: RecordView) => num(r.values.exchangeRate) || 1;
  const line = (object: string, r: RecordView, share: number, party: string, date: string, t: { taxable: number; cgst: number; sgst: number; igst: number }): GstLine => ({
    id: r.id,
    object,
    name: str(r.values.name),
    party,
    date,
    share,
    taxable: round2(t.taxable * share * inr(r)),
    cgst: round2(t.cgst * share * inr(r)),
    sgst: round2(t.sgst * share * inr(r)),
    igst: round2(t.igst * share * inr(r)),
  });
  const isRcm = (r: RecordView) => r.values.reverseCharge === true && r.values.taxInTotal !== true;
  // A sale under reverse charge is reported by value; the customer pays its tax.
  const invTax = (r: RecordView) => ({ taxable: num(r.values.subtotal) + num(r.values.shippingCharges), cgst: isRcm(r) ? 0 : num(r.values.cgst), sgst: isRcm(r) ? 0 : num(r.values.sgst), igst: isRcm(r) ? 0 : num(r.values.igst) });
  const exports = new Set<string>();
  const note = (r: RecordView) => (isZeroRated(r.values) ? exports.add(r.id) : 0);
  const reverse: GstLine[] = [];
  const reversed = async (r: RecordView, share: number, date: string) => {
    if (isRcm(r)) reverse.push(line('VendorBill', r, share, str(r.refNames.vendor), date, { taxable: num(r.values.taxableAmount), ...split(r, await gst.bill(r.values)) }));
  };
  const billTax = async (r: RecordView) => ({ taxable: num(r.values.taxableAmount), ...split(r, await gst.bill(r.values, r.values.itcEligible === false ? 0 : num(r.values.gstAmount))) });

  const outward: GstLine[] = [];
  const inward: GstLine[] = [];
  if (basis === 'accrual') {
    for (const r of ours(await listOr(cu, 'Invoice', [...inRange('invoiceDate', from, to), ...live, { field: 'invoiceType', operator: 'notEquals', value: 'Proforma' }]))) {
      note(r);
      outward.push(line('Invoice', r, 1, str(r.refNames.customer), str(r.values.invoiceDate), invTax(r)));
    }
    for (const r of ours(await listOr(cu, 'VendorBill', [...inRange('billDate', from, to), ...live]))) {
      await reversed(r, 1, str(r.values.billDate));
      inward.push(line('VendorBill', r, 1, str(r.refNames.vendor), str(r.values.billDate), await billTax(r)));
    }
  } else {
    const payments = await listOr(cu, 'Payment', [...inRange('paymentDate', from, to), ...['Bounced', 'Refunded', 'Cancelled'].map((value) => ({ field: 'status', operator: 'notEquals' as const, value }))]);
    // Invoices paid in the period, whenever they were raised.
    const invoices = new Map(ours(payments.length ? await listOr(cu, 'Invoice', [...live, { field: 'invoiceType', operator: 'notEquals', value: 'Proforma' }]) : []).map((r) => [r.id, r]));
    for (const p of payments) {
      const inv = invoices.get(str(p.values.invoice));
      if (!inv || num(inv.values.grandTotal) <= 0) continue;
      const share = Math.min(1, (num(p.values.amount) + num(p.values.tdsDeducted)) / num(inv.values.grandTotal));
      note(inv);
      outward.push(line('Invoice', inv, share, str(inv.refNames.customer), str(p.values.paymentDate), invTax(inv)));
    }
    const vps = await listOr(cu, 'VendorPayment', [...inRange('paymentDate', from, to), { field: 'status', operator: 'notEquals', value: 'Draft' }, { field: 'status', operator: 'notEquals', value: 'Cancelled' }]);
    const bills = new Map(ours(vps.length ? await listOr(cu, 'VendorBill', live) : []).map((r) => [r.id, r]));
    for (const p of vps) {
      const b = bills.get(str(p.values.vendorBill));
      if (!b || num(b.values.netPayable) <= 0) continue;
      const share = Math.min(1, num(p.values.amount) / num(b.values.netPayable));
      await reversed(b, share, str(p.values.paymentDate));
      inward.push(line('VendorBill', b, share, str(b.refNames.vendor), str(p.values.paymentDate), await billTax(b)));
    }
  }
  const credits: GstLine[] = [];
  for (const r of await listOr(cu, 'CreditNote', [...inRange('noteDate', from, to), { field: 'status', operator: 'notEquals', value: 'Draft' }, { field: 'status', operator: 'notEquals', value: 'Cancelled' }])) {
    const vendor = r.values.noteType === 'Vendor Debit Note';
    const s = await gst.note(r.values);
    if (s.zero) exports.add(r.id);
    const l = line('CreditNote', r, 1, str(vendor ? r.refNames.vendor : r.refNames.customer), str(r.values.noteDate), { taxable: num(r.values.taxableAmount), ...split(r, s) });
    // A vendor debit note gives back input tax credit; show it against purchases.
    if (vendor) inward.push({ ...l, taxable: -l.taxable, cgst: -l.cgst, sgst: -l.sgst, igst: -l.igst });
    else credits.push(l);
  }
  const tax = (l: GstLine) => l.cgst + l.sgst + l.igst;
  const outTax = round2(outward.reduce((s, l) => s + tax(l), 0));
  const creditTax = round2(credits.reduce((s, l) => s + tax(l), 0));
  const itc = round2(inward.reduce((s, l) => s + tax(l), 0));
  const rcmTax = round2(reverse.reduce((s, l) => s + tax(l), 0));
  const rcmIds = new Set(reverse.map((l) => l.id));
  const sum = (ls: GstLine[], minus: GstLine[] = []) => {
    const total = (of: (l: GstLine) => number) => round2(ls.reduce((s, l) => s + of(l), 0) - minus.reduce((s, l) => s + of(l), 0));
    return { taxable: total((l) => l.taxable), tax: total(tax), igst: total((l) => l.igst), cgst: total((l) => l.cgst), sgst: total((l) => l.sgst) };
  };
  const zero = (l: GstLine) => exports.has(l.id);
  const taxed = (l: GstLine) => !exports.has(l.id);
  const claimed = inward.filter((l) => tax(l) !== 0);
  return {
    outward,
    credits,
    reverse,
    inward,
    boxes: [
      { box: '3.1(a)', label: 'Outward taxable supplies, less credit notes (sales under reverse charge: value only)', ...sum(outward.filter(taxed), credits.filter(taxed)) },
      { box: '3.1(b)', label: 'Exports and SEZ supplies (zero rated), less credit notes', ...sum(outward.filter(zero), credits.filter(zero)) },
      { box: '3.1(d)', label: 'Inward supplies under reverse charge: pay this in cash', ...sum(reverse) },
      { box: '4(A)(3)', label: 'Input tax credit on reverse charge', ...sum(claimed.filter((l) => rcmIds.has(l.id))) },
      { box: '4(A)(5)', label: 'All other input tax credit', ...sum(claimed.filter((l) => !rcmIds.has(l.id))) },
    ],
    unplaced: [...unplaced],
    totals: { outTaxable: round2(outward.reduce((s, l) => s + l.taxable, 0)), outTax, creditTax, itc, rcmTax, net: round2(outTax - creditTax + rcmTax - itc) },
  };
}
