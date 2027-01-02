import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/lib/audit/log';
import { getCurrentUser, hasSystemPermission } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { listAllRecords, RecordError } from '@/lib/data/records';
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { gstSplitter } from '@/lib/finance/gst-split';
import { rawRecords } from '@/lib/finance/system';
import { toCsv } from '@/lib/import/csv';
import { writeXlsx, type XCell } from '@/lib/import/xlsx';
import { stateCodeOf } from '@/lib/india';

const HEADER = ['Invoice Date', 'Invoice No', 'Invoice Type', 'Party Name', 'Party GSTIN', 'Place of Supply', 'State Code', 'HSN / SAC', 'Against Invoice', 'Taxable Value', 'CGST', 'SGST / UTGST', 'IGST', 'Freight / Other', 'Invoice Total'];

/**
 * Monthly sales register for Tally or the CA: one row per invoice issued in the month, with the GST
 * split and HSN codes, and the month's credit notes as minus amounts. Drafts, proforma and cancelled ones
 * are left out, and so are invoices brought forward from earlier software. GET ?month=YYYY-MM&format=csv|xlsx
 */
export async function GET(req: NextRequest) {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  if (!objectAccess(cu, 'Invoice').read) return NextResponse.json({ error: "You don't have access to invoices" }, { status: 403 });
  if (!hasSystemPermission(cu, 'exportReports')) return NextResponse.json({ error: "You don't have permission to export data" }, { status: 403 });
  const sp = req.nextUrl.searchParams;
  const month = sp.get('month') ?? '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: 'Choose a month as YYYY-MM' }, { status: 400 });

  const inMonth = (field: string) => ({ filters: [{ field, operator: 'startsWith' as const, value: month }], sortField: field, sortDir: 'asc' as const });
  let invoices;
  let notes;
  try {
    invoices = await listAllRecords(cu, 'Invoice', inMonth('invoiceDate'));
    notes = objectAccess(cu, 'CreditNote').read ? await listAllRecords(cu, 'CreditNote', inMonth('noteDate')) : { records: [] };
  } catch (e) {
    if (e instanceof RecordError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : 0);
  const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
  const counted = (r: { values: Record<string, unknown> }) => r.values.status !== 'Cancelled' && r.values.status !== 'Draft' && r.values.isOpening !== true;
  const sales = invoices.records.filter((r) => str(r.values.invoiceDate).startsWith(month) && r.values.invoiceType !== 'Proforma' && counted(r));
  const credits = notes.records.filter((r) => str(r.values.noteDate).startsWith(month) && r.values.noteType !== 'Vendor Debit Note' && counted(r));
  const gst = await gstSplitter(cu);
  const hsn = new Map<string, Set<string>>();
  const wanted = [...new Set([...sales.map((r) => r.id), ...credits.map((r) => str(r.values.invoice)).filter(Boolean)])];
  if (objectAccess(cu, 'InvoiceLine').read) {
    for (let i = 0; i < wanted.length; i += 500) {
      const ids = sql.join(wanted.slice(i, i + 500).map((id) => sql`${id}`), sql`, `);
      for (const l of await rawRecords(cu.org.id, 'InvoiceLine', sql`${records.data}->>'invoice' in (${ids})`, 100_000)) {
        if (str(l.data.hsnCode)) hsn.set(str(l.data.invoice), (hsn.get(str(l.data.invoice)) ?? new Set()).add(str(l.data.hsnCode)));
      }
    }
  }
  const codes = (invoice: string) => [...(hsn.get(invoice) ?? [])].sort().join(', ');
  const minus = await Promise.all(
    credits.map(async (r) => {
      const v = r.values;
      const t = await gst.note(v);
      const rate = num(v.exchangeRate) ? Number(v.exchangeRate) : 1;
      return {
        date: str(v.noteDate).slice(0, 10),
        no: str(v.name),
        type: 'Credit Note',
        party: r.refNames.customer || '',
        gstin: str((await gst.invoice(v))?.data.customerGstin) || str((await gst.customer(v))?.data.gstin),
        pos: t.place,
        code: stateCodeOf(t.place) ?? '',
        hsn: codes(str(v.invoice)),
        against: r.refNames.invoice || '',
        nums: [num(v.taxableAmount), t.cgst, t.sgst, t.igst, 0, num(v.total)].map((n) => num(-n * rate) || 0),
      };
    }),
  );
  const rows = sales
    .map((r) => {
      const v = r.values;
      return {
        date: str(v.invoiceDate).slice(0, 10),
        no: str(v.name),
        type: str(v.invoiceType || 'Tax Invoice'),
        party: r.refNames.customer || '',
        gstin: str(v.customerGstin),
        pos: str(v.placeOfSupply),
        code: stateCodeOf(str(v.placeOfSupply)) ?? '',
        hsn: codes(r.id),
        against: '',
        // Under reverse charge the customer pays the tax, so none was charged here.
        nums: [num(v.subtotal), ...(v.reverseCharge === true && v.taxInTotal !== true ? [0, 0, 0] : [num(v.cgst), num(v.sgst), num(v.igst)]), num(v.shippingCharges), num(v.grandTotal)].map((n) => num(n * (num(v.exchangeRate) ? Number(v.exchangeRate) : 1))),
      };
    })
    .concat(minus)
    .sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no));
  const totals = rows.reduce((t, r) => t.map((x, i) => Math.round((x + r.nums[i]) * 100) / 100), [0, 0, 0, 0, 0, 0]);

  const format = sp.get('format') === 'xlsx' ? 'xlsx' : 'csv';
  await audit(cu, {
    category: 'data',
    action: 'records.exported',
    summary: `Exported the sales register for ${month} (${sales.length} invoice${sales.length === 1 ? '' : 's'}${minus.length ? `, ${minus.length} credit note${minus.length === 1 ? '' : 's'}` : ''}) to ${format === 'xlsx' ? 'Excel' : 'CSV'}`,
    details: { object: 'Invoice', report: 'sales-register', month, rows: rows.length, format },
  });

  const base = `Sales-Register-${month}`;
  const headers = (ext: string, type: string) => ({
    'Content-Type': type,
    'Content-Disposition': `attachment; filename="${base}.${ext}"`,
    'Cache-Control': 'no-store',
  });
  if (sp.get('format') === 'xlsx') {
    const cells: XCell[][] = rows.map((r) => [
      { t: 'd', v: r.date },
      { t: 's', v: r.no },
      { t: 's', v: r.type },
      { t: 's', v: r.party },
      r.gstin ? { t: 's', v: r.gstin } : null,
      r.pos ? { t: 's', v: r.pos } : null,
      r.code ? { t: 's', v: r.code } : null,
      r.hsn ? { t: 's', v: r.hsn } : null,
      r.against ? { t: 's', v: r.against } : null,
      ...r.nums.map((n) => ({ t: 'n', v: n }) as XCell),
    ]);
    cells.push([{ t: 's', v: 'Total' }, null, null, { t: 's', v: `${rows.length} document${rows.length === 1 ? '' : 's'}` }, null, null, null, null, null, ...totals.map((n) => ({ t: 'n', v: n }) as XCell)]);
    return new Response(new Uint8Array(writeXlsx(`Sales ${month}`, HEADER, cells)), { headers: headers('xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') });
  }
  const csv = [HEADER, ...rows.map((r) => [r.date, r.no, r.type, r.party, r.gstin, r.pos, r.code, r.hsn, r.against, ...r.nums]), ['Total', '', '', `${rows.length} document${rows.length === 1 ? '' : 's'}`, '', '', '', '', '', ...totals]];
  return new Response(toCsv(csv), { headers: headers('csv', 'text/csv; charset=utf-8') });
}
