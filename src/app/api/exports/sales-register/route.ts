import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/lib/audit/log';
import { getCurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { listAllRecords, RecordError } from '@/lib/data/records';
import { toCsv } from '@/lib/import/csv';
import { writeXlsx, type XCell } from '@/lib/import/xlsx';
import { stateCodeOf } from '@/lib/india';

const HEADER = ['Invoice Date', 'Invoice No', 'Invoice Type', 'Party Name', 'Party GSTIN', 'Place of Supply', 'State Code', 'Taxable Value', 'CGST', 'SGST / UTGST', 'IGST', 'Freight / Other', 'Invoice Total'];

/**
 * Monthly sales register for Tally or the CA: one row per invoice issued in the month, with the GST
 * split. Proforma and cancelled invoices are left out. GET ?month=YYYY-MM&format=csv|xlsx
 */
export async function GET(req: NextRequest) {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  if (!objectAccess(cu, 'Invoice').read) return NextResponse.json({ error: "You don't have access to invoices" }, { status: 403 });
  const sp = req.nextUrl.searchParams;
  const month = sp.get('month') ?? '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: 'Choose a month as YYYY-MM' }, { status: 400 });

  let invoices;
  try {
    invoices = await listAllRecords(cu, 'Invoice', { filters: [{ field: 'invoiceDate', operator: 'startsWith', value: month }], sortField: 'invoiceDate', sortDir: 'asc' });
  } catch (e) {
    if (e instanceof RecordError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : 0);
  const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
  const rows = invoices.records
    .filter((r) => str(r.values.invoiceDate).startsWith(month) && r.values.invoiceType !== 'Proforma' && r.values.status !== 'Cancelled')
    .sort((a, b) => str(a.values.invoiceDate).localeCompare(str(b.values.invoiceDate)) || str(a.values.name).localeCompare(str(b.values.name)))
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
        // Under reverse charge the customer pays the tax, so none was charged here.
        nums: [num(v.subtotal), ...(v.reverseCharge === true && v.taxInTotal !== true ? [0, 0, 0] : [num(v.cgst), num(v.sgst), num(v.igst)]), num(v.shippingCharges), num(v.grandTotal)],
      };
    });
  const totals = rows.reduce((t, r) => t.map((x, i) => Math.round((x + r.nums[i]) * 100) / 100), [0, 0, 0, 0, 0, 0]);

  const format = sp.get('format') === 'xlsx' ? 'xlsx' : 'csv';
  await audit(cu, {
    category: 'data',
    action: 'records.exported',
    summary: `Exported the sales register for ${month} (${rows.length} invoice${rows.length === 1 ? '' : 's'}) to ${format === 'xlsx' ? 'Excel' : 'CSV'}`,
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
      ...r.nums.map((n) => ({ t: 'n', v: n }) as XCell),
    ]);
    cells.push([{ t: 's', v: 'Total' }, null, null, { t: 's', v: `${rows.length} invoice${rows.length === 1 ? '' : 's'}` }, null, null, null, ...totals.map((n) => ({ t: 'n', v: n }) as XCell)]);
    return new Response(new Uint8Array(writeXlsx(`Sales ${month}`, HEADER, cells)), { headers: headers('xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') });
  }
  const csv = [HEADER, ...rows.map((r) => [r.date, r.no, r.type, r.party, r.gstin, r.pos, r.code, ...r.nums]), ['Total', '', '', `${rows.length} invoice${rows.length === 1 ? '' : 's'}`, '', '', '', ...totals]];
  return new Response(toCsv(csv), { headers: headers('csv', 'text/csv; charset=utf-8') });
}
