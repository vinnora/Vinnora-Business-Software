import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { EInvoiceError, gstEInvoice, ublInvoice } from '@/lib/finance/einvoice';

/** An issued invoice as an e-invoice: GET ?format=gst (GST INV-01 JSON for the IRP; a credit note with &object=CreditNote) or ?format=ubl (Peppol UBL XML). */
export async function GET(req: NextRequest, ctx: RouteContext<'/api/einvoice/[id]'>) {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  const object = req.nextUrl.searchParams.get('object') === 'CreditNote' ? 'CreditNote' : 'Invoice';
  if (!objectAccess(cu, 'Invoice').read || !objectAccess(cu, object).read) return NextResponse.json({ error: `You don't have access to ${object === 'Invoice' ? 'invoices' : 'credit notes'}` }, { status: 403 });
  const { id } = await ctx.params;
  const format = req.nextUrl.searchParams.get('format') === 'ubl' ? 'ubl' : 'gst';
  try {
    if (format === 'ubl') {
      const xml = await ublInvoice(cu, id);
      return new NextResponse(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="invoice-${id.slice(0, 8)}-ubl.xml"`, 'Cache-Control': 'no-store' } });
    }
    const json = await gstEInvoice(cu, id, object);
    const name = json.DocDtls.No.replace(/[^A-Za-z0-9-]/g, '_');
    return new NextResponse(JSON.stringify([json], null, 2), {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="e-invoice-${name}.json"`, 'Cache-Control': 'no-store' },
    });
  } catch (e) {
    if (e instanceof EInvoiceError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
