/**
 * Quotation → sales order, shared by the record page button and online acceptance. Server-only.
 */
import { dateFromToday } from '@/lib/india';
import { getRecord, listAllRecords, RecordError, saveRecord } from '@/lib/data/records';
import { isId, patchData, type CU } from '@/lib/finance/system';
import { describeObject } from '@/lib/metadata/describe';

const LINE_FIELDS = ['product', 'hsnCode', 'quantity', 'unit', 'unitPrice', 'discount', 'gstRate', 'description'];
const HEADER_COPY = /^(billing|shipping)(Street|Locality|City|State|Pincode|Country)$|^(placeOfSupply|shippingCharges|deliveryMethod|deliveryAddress|couponCode|showDiscount|contact|deal)$/;

/** A draft sales order with the quotation's lines (optional extras left out); the existing one if it was converted already. */
export async function convertQuotation(cu: CU, quotationId: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const { record: q } = await getRecord(cu, 'Quotation', quotationId);
  if (isId(q.values.salesOrder)) return { ok: true, id: q.values.salesOrder };
  if (q.values.status === 'Rejected' || q.values.status === 'Expired') return { ok: false, error: `This quotation is ${String(q.values.status).toLowerCase()}` };
  const so = await describeObject(cu.org.id, 'SalesOrder');
  const header: Record<string, unknown> = { customer: q.values.customer, quotation: quotationId, orderDate: dateFromToday(cu.org.timezone, 0), status: 'Draft', freightTaxed: q.values.freightTaxed === true };
  for (const [k, v] of Object.entries(q.values)) if (HEADER_COPY.test(k) && so?.byApi[k] && v !== null && v !== '' && v !== undefined) header[k] = v;
  if (q.values.signedAt && so?.byApi.signedAt) header.signedAt = q.values.signedAt;
  const { id } = await saveRecord(cu, 'SalesOrder', null, header);
  const lines = await listAllRecords(cu, 'QuotationLine', { parentField: 'quotation', parentId: quotationId, sortField: 'name', sortDir: 'asc' }, 500);
  for (const l of lines.records.filter((r) => r.values.isOptional !== true)) {
    const data: Record<string, unknown> = { salesOrder: id };
    for (const k of LINE_FIELDS) if (l.values[k] !== null && l.values[k] !== undefined && l.values[k] !== '') data[k] = l.values[k];
    await saveRecord(cu, 'SalesOrderLine', null, data);
  }
  const qPatch: Record<string, unknown> = { salesOrder: id };
  if (q.values.status === 'Draft' || q.values.status === 'Sent') qPatch.status = 'Accepted';
  await patchData(cu.org.id, quotationId, qPatch);
  // The deal is won once the customer orders.
  if (isId(q.values.deal)) {
    try {
      await saveRecord(cu, 'Deal', q.values.deal, { stage: 'Won' });
    } catch (e) {
      if (!(e instanceof RecordError)) throw e;
    }
  }
  return { ok: true, id };
}
