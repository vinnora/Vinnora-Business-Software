'use server';

/**
 * Quotation → Proforma Invoice in one click: customer, GST details, addresses and every line item
 * (product, HSN/SAC, quantity, rate, discount, GST rate) are copied, so nothing is typed again.
 */
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth/current';
import { getRecord, listAllRecords, listRecords, RecordError, saveRecord } from '@/lib/data/records';
import { dateFromToday } from '@/lib/india';
import { describeObject } from '@/lib/metadata/describe';

export type ProformaResult = { ok: true; href: string; existed?: boolean } | { ok: false; error: string };

const LINE_FIELDS = ['product', 'hsnCode', 'quantity', 'unit', 'unitPrice', 'discount', 'gstRate', 'description'];
const ADDRESS = /^(billing|shipping)(Street|Locality|City|State|Pincode|Country)$/;

export async function convertToProforma(appHref: string, quotationId: string): Promise<ProformaResult> {
  const cu = await requireUser();
  if (!/^\/app\/[A-Za-z0-9_-]+$/.test(appHref) || !/^[0-9a-f-]{36}$/i.test(quotationId)) return { ok: false, error: 'Invalid request' };
  try {
    const { record: q } = await getRecord(cu, 'Quotation', quotationId);
    const inv = await describeObject(cu.org.id, 'Invoice');
    if (!inv?.byApi.quotation) return { ok: false, error: 'Invoices are not set up for proformas in this workspace' };

    // One proforma per quotation: open the one already made.
    const existing = await listRecords(cu, 'Invoice', {
      filters: [
        { field: 'quotation', operator: 'equals', value: quotationId },
        { field: 'invoiceType', operator: 'equals', value: 'Proforma' },
      ],
      pageSize: 1,
    });
    if (existing.records[0]) return { ok: true, href: `${appHref}/Invoice/${existing.records[0].id}`, existed: true };

    const v = q.values;
    const today = dateFromToday(cu.org.timezone, 0);
    const header: Record<string, unknown> = {
      customer: v.customer,
      quotation: quotationId,
      invoiceType: 'Proforma',
      invoiceDate: today,
      dueDate: typeof v.validUntil === 'string' && v.validUntil >= today ? v.validUntil : undefined,
      placeOfSupply: v.placeOfSupply,
      shippingCharges: v.shippingCharges,
      freightTaxed: v.freightTaxed === true,
    };
    for (const [k, val] of Object.entries(v)) if (ADDRESS.test(k) && inv.byApi[k] && val !== null && val !== '') header[k] = val;
    const { id } = await saveRecord(cu, 'Invoice', null, header);

    const lines = await listAllRecords(cu, 'QuotationLine', { parentField: 'quotation', parentId: quotationId, sortField: 'name', sortDir: 'asc' }, 500);
    // Optional extras the customer has not added stay off the proforma.
    for (const l of lines.records.filter((r) => r.values.isOptional !== true)) {
      const data: Record<string, unknown> = { invoice: id };
      for (const k of LINE_FIELDS) if (l.values[k] !== null && l.values[k] !== undefined && l.values[k] !== '') data[k] = l.values[k];
      await saveRecord(cu, 'InvoiceLine', null, data);
    }
    revalidatePath(`${appHref}/Quotation/${quotationId}`);
    return { ok: true, href: `${appHref}/Invoice/${id}` };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: e.message };
    throw e;
  }
}
