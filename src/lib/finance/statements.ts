/**
 * Financial statements from posted journal lines (trial balance, profit and loss, balance sheet) and
 * the GST summary from invoices, credit notes and vendor bills, on an accrual or cash basis.
 * Server-only; callers check the user may read ledgers.
 */
import { sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import type { FilterCondition } from '@/lib/db/schema';
import { listAllRecords, RecordError, type RecordView } from '@/lib/data/records';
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
  inward: GstLine[];
  totals: { outTaxable: number; outTax: number; creditTax: number; itc: number; net: number };
}

const listOr = async (cu: CU, object: string, filters: FilterCondition[]): Promise<RecordView[]> => {
  try {
    return (await listAllRecords(cu, object, { filters }, 5000)).records;
  } catch (e) {
    if (e instanceof RecordError) return [];
    throw e;
  }
};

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
  const line = (object: string, r: RecordView, share: number, party: string, date: string, t: { taxable: number; cgst: number; sgst: number; igst: number }): GstLine => ({
    id: r.id,
    object,
    name: str(r.values.name),
    party,
    date,
    share,
    taxable: round2(t.taxable * share),
    cgst: round2(t.cgst * share),
    sgst: round2(t.sgst * share),
    igst: round2(t.igst * share),
  });
  const invTax = (r: RecordView) => ({ taxable: num(r.values.subtotal) + num(r.values.shippingCharges), cgst: num(r.values.cgst), sgst: num(r.values.sgst), igst: num(r.values.igst) });
  const billTax = (r: RecordView) => ({ taxable: num(r.values.taxableAmount), cgst: 0, sgst: 0, igst: r.values.itcEligible === false ? 0 : num(r.values.gstAmount) });

  const outward: GstLine[] = [];
  const inward: GstLine[] = [];
  if (basis === 'accrual') {
    for (const r of await listOr(cu, 'Invoice', [...inRange('invoiceDate', from, to), ...live, { field: 'invoiceType', operator: 'notEquals', value: 'Proforma' }])) {
      outward.push(line('Invoice', r, 1, str(r.refNames.customer), str(r.values.invoiceDate), invTax(r)));
    }
    for (const r of await listOr(cu, 'VendorBill', [...inRange('billDate', from, to), ...live])) inward.push(line('VendorBill', r, 1, str(r.refNames.vendor), str(r.values.billDate), billTax(r)));
  } else {
    const payments = await listOr(cu, 'Payment', [...inRange('paymentDate', from, to), { field: 'status', operator: 'notEquals', value: 'Bounced' }]);
    // Invoices paid in the period, whenever they were raised.
    const invoices = new Map((payments.length ? await listOr(cu, 'Invoice', [...live, { field: 'invoiceType', operator: 'notEquals', value: 'Proforma' }]) : []).map((r) => [r.id, r]));
    for (const p of payments) {
      const inv = invoices.get(str(p.values.invoice));
      if (!inv || num(inv.values.grandTotal) <= 0) continue;
      const share = Math.min(1, (num(p.values.amount) + num(p.values.tdsDeducted)) / num(inv.values.grandTotal));
      outward.push(line('Invoice', inv, share, str(inv.refNames.customer), str(p.values.paymentDate), invTax(inv)));
    }
    const vps = await listOr(cu, 'VendorPayment', [...inRange('paymentDate', from, to), { field: 'status', operator: 'notEquals', value: 'Draft' }, { field: 'status', operator: 'notEquals', value: 'Cancelled' }]);
    const bills = new Map((vps.length ? await listOr(cu, 'VendorBill', live) : []).map((r) => [r.id, r]));
    for (const p of vps) {
      const b = bills.get(str(p.values.vendorBill));
      if (!b || num(b.values.netPayable) <= 0) continue;
      inward.push(line('VendorBill', b, Math.min(1, num(p.values.amount) / num(b.values.netPayable)), str(b.refNames.vendor), str(p.values.paymentDate), billTax(b)));
    }
  }
  const credits: GstLine[] = [];
  for (const r of await listOr(cu, 'CreditNote', [...inRange('noteDate', from, to), { field: 'status', operator: 'notEquals', value: 'Draft' }, { field: 'status', operator: 'notEquals', value: 'Cancelled' }])) {
    const vendor = r.values.noteType === 'Vendor Debit Note';
    const g = num(r.values.gstAmount);
    const l = line('CreditNote', r, 1, str(vendor ? r.refNames.vendor : r.refNames.customer), str(r.values.noteDate), { taxable: num(r.values.taxableAmount), cgst: 0, sgst: 0, igst: g });
    // A vendor debit note gives back input tax credit; show it against purchases.
    if (vendor) inward.push({ ...l, taxable: -l.taxable, igst: -l.igst });
    else credits.push(l);
  }
  const tax = (l: GstLine) => l.cgst + l.sgst + l.igst;
  const outTax = round2(outward.reduce((s, l) => s + tax(l), 0));
  const creditTax = round2(credits.reduce((s, l) => s + tax(l), 0));
  const itc = round2(inward.reduce((s, l) => s + tax(l), 0));
  return {
    outward,
    credits,
    inward,
    totals: { outTaxable: round2(outward.reduce((s, l) => s + l.taxable, 0)), outTax, creditTax, itc, net: round2(outTax - creditTax - itc) },
  };
}
