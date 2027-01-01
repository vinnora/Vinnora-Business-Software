/** GST-01 and GST-05: reverse charge, and rates with the dates they were in force. */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { fields, objects, orgs } from '@/lib/db/schema';
import { gstSummary } from '@/lib/finance/statements';
import { loadIndiaSetup } from '@/lib/finance/chart';
import { rawRecords } from '@/lib/finance/system';
import { gstRatesOn, isOldGstRate } from '@/lib/gst-rates';
import { ensureStandardApps } from '@/lib/metadata/upgrade';
import { errorsOf, issuedInvoice, ledgerOf, save, values, workspace } from './helpers';

let w: Awaited<ReturnType<typeof workspace>>;
let customer: string;
let vendor: string;
let product: string;
beforeAll(async () => {
  w = await workspace();
  customer = await save(w.admin, 'Customer', null, { name: 'Asha Traders', billingState: 'Karnataka' });
  vendor = await save(w.admin, 'Vendor', null, { name: 'Goods Carrier' });
  product = await save(w.admin, 'Product', null, { name: 'Pump', unitPrice: 10000, gstRate: '18' });
});
const box = (g: Awaited<ReturnType<typeof gstSummary>>, b: string) => {
  const { taxable, tax } = g.boxes.find((x) => x.box === b)!;
  return { taxable, tax };
};

describe('GST-01: reverse charge', () => {
  it('a purchase owes the vendor the value only, and posts the tax as payable and as credit', async () => {
    const bill = { vendor, billDate: '2026-11-10', taxableAmount: 10000, gstAmount: 1800, reverseCharge: true, status: 'Approved' };
    const a = await save(w.admin, 'VendorBill', null, { ...bill, vendorInvoiceNo: 'R-1', itcEligible: true });
    expect(await values(w.admin, 'VendorBill', a)).toMatchObject({ billTotal: 10000, balanceDue: 10000 });
    expect((await ledgerOf(w.orgId, 'VendorBill', a)).by).toEqual({ 5000: 10000, 1310: 1800, 2100: -10000, 2313: -1800 });
    const b = await save(w.admin, 'VendorBill', null, { ...bill, vendorInvoiceNo: 'R-2', itcEligible: false });
    expect((await ledgerOf(w.orgId, 'VendorBill', b)).by).toEqual({ 5000: 11800, 2100: -10000, 2313: -1800 });
    const normal = await save(w.admin, 'VendorBill', null, { ...bill, vendorInvoiceNo: 'N-1', itcEligible: true, reverseCharge: false });
    expect((await ledgerOf(w.orgId, 'VendorBill', normal)).by).toEqual({ 5000: 10000, 1310: 1800, 2100: -11800 });
  });

  it('asks for the tax to pay before a reverse-charge bill is approved', async () => {
    expect(await errorsOf(save(w.admin, 'VendorBill', null, { vendor, vendorInvoiceNo: 'R-3', billDate: '2026-11-10', taxableAmount: 500, reverseCharge: true, status: 'Approved' }))).toHaveProperty('gstAmount');
  });

  it('a sale charges no tax, posts none, and takes no GST back on its credit note', async () => {
    const id = await issuedInvoice(w.admin, customer, product, { invoiceDate: '2026-11-12', reverseCharge: true });
    expect(await values(w.admin, 'Invoice', id)).toMatchObject({ grandTotal: 10000, roundOff: 0, balanceDue: 10000, totalTax: 1800 });
    expect((await ledgerOf(w.orgId, 'Invoice', id)).by).toEqual({ 1100: 10000, 4000: -10000 });
    const note = { noteType: 'Customer Credit Note', customer, invoice: id, noteDate: '2026-12-12', reason: 'Sales Return', taxableAmount: 100, status: 'Issued' };
    expect(await errorsOf(save(w.admin, 'CreditNote', null, { ...note, gstAmount: 18 }))).toHaveProperty('gstAmount');
    await save(w.admin, 'CreditNote', null, note);
  });

  it('reports each in its GSTR-3B box', async () => {
    await issuedInvoice(w.admin, customer, product, { invoiceDate: '2026-11-15' });
    const g = await gstSummary(w.admin, '2026-11-01', '2026-11-30', 'accrual');
    expect(box(g, '3.1(a)')).toEqual({ taxable: 20000, tax: 1800 });
    expect(box(g, '3.1(d)')).toEqual({ taxable: 20000, tax: 3600 });
    expect(box(g, '4(A)(3)')).toEqual({ taxable: 10000, tax: 1800 });
    expect(box(g, '4(A)(5)')).toEqual({ taxable: 10000, tax: 1800 });
    expect(g.totals).toMatchObject({ outTax: 1800, rcmTax: 3600, itc: 3600, net: 1800 });
  });

  it('leaves a document issued before the change with the total it was issued with', async () => {
    const id = await issuedInvoice(w.admin, customer, product, { invoiceDate: '2026-10-01', reverseCharge: true, taxInTotal: true });
    expect(await values(w.admin, 'Invoice', id)).toMatchObject({ grandTotal: 11800 });
    expect((await ledgerOf(w.orgId, 'Invoice', id)).by[1100]).toBe(11800);
  });
});

describe('GST-05: dated rates', () => {
  const choices = async (orgId: string, object: string) => {
    const [f] = await w.db.select({ id: fields.id, settings: fields.settings }).from(fields).innerJoin(objects, eq(objects.id, fields.objectId)).where(and(eq(objects.orgId, orgId), eq(objects.apiName, object), eq(fields.apiName, 'gstRate')));
    return f;
  };
  it('knows which rates were in force', () => {
    expect(gstRatesOn('2025-08-15').sort((a, b) => a - b)).toEqual([0, 0.25, 3, 5, 12, 18, 28]);
    expect(gstRatesOn('2026-12-01').sort((a, b) => a - b)).toEqual([0, 0.25, 3, 5, 18, 40]);
    expect([isOldGstRate('28', '2026-01-01'), isOldGstRate('28', '2025-09-21'), isOldGstRate('18', '2026-01-01'), isOldGstRate('', '2026-01-01')]).toEqual([true, false, false, false]);
  });

  it('offers 40%, marks 12% and 28% as old, and still computes an old document', async () => {
    const v = (await choices(w.orgId, 'InvoiceLine')).settings.values!;
    expect(v.map((x) => x.value)).toEqual(['0', '0.25', '3', '5', '18', '40', '12', '28']);
    expect(v.find((x) => x.value === '28')!.label).toContain('ended 21 Sep 2025');
    const now = await issuedInvoice(w.admin, customer, product, {}, { gstRate: '40' });
    expect((await values(w.admin, 'Invoice', now)).grandTotal).toBe(14000);
    const old = await issuedInvoice(w.admin, customer, product, { invoiceDate: '2025-08-10' }, { gstRate: '28' });
    expect((await values(w.admin, 'Invoice', old)).grandTotal).toBe(12800);
  });

  it('updates the list of an existing workspace and keeps what its admin changed', async () => {
    const old = await workspace();
    const f = await choices(old.orgId, 'Product');
    const before = ['0', '5', '12', '18', '28', '1.5'].map((value) => ({ value, label: value === '12' ? 'Twelve' : value, isDefault: value === '5' }));
    await old.db.update(fields).set({ settings: { ...f.settings, values: before } }).where(eq(fields.id, f.id));
    await old.db.update(orgs).set({ settings: { metadataVersion: 17 } }).where(eq(orgs.id, old.orgId));
    (globalThis as unknown as { __vinnoraAppsChecked: Map<string, unknown> }).__vinnoraAppsChecked.delete(old.orgId);
    await ensureStandardApps(old.orgId);
    const v = (await choices(old.orgId, 'Product')).settings.values!;
    expect(v.map((x) => x.value)).toEqual(['0', '5', '18', '40', '12', '28', '1.5']);
    expect(v.find((x) => x.value === '12')!.label).toBe('Twelve');
    expect(v.filter((x) => x.isDefault).map((x) => x.value)).toEqual(['5']);
  });

  it('loads taxes at today’s rates only', async () => {
    await loadIndiaSetup(w.admin);
    const names = (await rawRecords(w.orgId, 'Tax')).map((t) => t.name);
    expect(names).toContain('GST 40%');
    expect(names.filter((n) => /12%|28%|TCS/.test(n))).toEqual([]);
  });
});
