/** FIN-15, GST-06 and GST-07: bills, deliveries, the sales register, the GST split and e-invoices. */
import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/exports/sales-register/route';
import { loadIndiaSetup } from '@/lib/finance/chart';
import { draftInvoiceFrom } from '@/lib/finance/draft-invoice';
import { countryCode, gstEInvoice } from '@/lib/finance/einvoice';
import { gstSummary } from '@/lib/finance/statements';
import { patchData, rawRecords, type CU } from '@/lib/finance/system';
import { amountInWords, formatMoney } from '@/lib/india';
import { errorsOf, issuedInvoice, save, stored, values, workspace } from './helpers';

const now = vi.hoisted(() => ({ cu: null as unknown }));
vi.mock('@/lib/auth/current', async (original) => ({ ...(await original<typeof import('@/lib/auth/current')>()), requireUser: async () => now.cu, getCurrentUser: async () => now.cu }));
vi.mock('next/server', async () => (await import('../node_modules/next/server.js')).default);

let w: Awaited<ReturnType<typeof workspace>>;
let customer: string;
let product: string;
/** The workspace with the company details an e-invoice needs. */
let seller: CU;
const ADDRESS = { billingStreet: '12 MG Road', billingCity: 'Bengaluru', billingPincode: '560001', billingState: 'Karnataka' };
const currency = async (code: string) => (await rawRecords(w.orgId, 'Currency')).find((c) => c.data.code === code)!.id;
const why = (p: Promise<unknown>) => p.then(() => 'accepted', (e) => (e as Error).message);
const registered = (id: string) => patchData(w.orgId, id, { customerGstin: '29AAGCB7383J1Z4' });

beforeAll(async () => {
  w = await workspace();
  await loadIndiaSetup(w.admin);
  now.cu = w.admin;
  seller = { ...w.admin, org: { ...w.admin.org, gstin: '29AAGCB7383J1Z4', address: '1 Test Road', city: 'Bengaluru', pincode: '560002' } } as CU;
  customer = await save(w.admin, 'Customer', null, { name: 'Asha Traders', ...ADDRESS });
  product = await save(w.admin, 'Product', null, { name: 'Pump', listPrice: 10000, gstRate: '18', hsnCode: '8413' });
});

describe('FIN-15: nothing is billed twice or cleared by typing', () => {
  it('takes what was paid on a bill only from a vendor payment', async () => {
    const vendor = await save(w.admin, 'Vendor', null, { name: 'Steel Co' });
    const bill = await save(w.admin, 'VendorBill', null, { vendor, billDate: '2026-10-05', vendorInvoiceNo: 'S-1', taxableAmount: 1000, gstAmount: 180, status: 'Approved' });
    expect(await errorsOf(save(w.admin, 'VendorBill', bill, { amountPaid: 1180 }))).toHaveProperty('amountPaid');
    await save(w.admin, 'VendorPayment', null, { vendor, vendorBill: bill, paymentDate: '2026-10-06', amount: 1180, status: 'Paid' });
    expect(Number((await values(w.admin, 'VendorBill', bill)).balanceDue)).toBe(0);
  });

  it('bills a delivery only for what its order has not been invoiced for', async () => {
    const order = await save(w.admin, 'SalesOrder', null, { customer, orderDate: '2026-10-01' });
    await save(w.admin, 'SalesOrderLine', null, { salesOrder: order, product, quantity: 5, unitPrice: 10000, gstRate: '18' });
    const warehouse = await save(w.admin, 'Warehouse', null, { name: 'Main' });
    const sent = async (quantity: number) => {
      const id = await save(w.admin, 'StockMove', null, { moveType: 'Delivery', moveDate: '2026-10-02', warehouse, product, quantity, salesOrder: order });
      await patchData(w.orgId, id, { status: 'Done' });
      return id;
    };
    const quantityOf = async (invoice: string) => (await rawRecords(w.orgId, 'InvoiceLine')).filter((l) => l.data.invoice === invoice).reduce((s, l) => s + Number(l.data.quantity), 0);
    const bill = async (object: string, id: string) => draftInvoiceFrom(w.admin, object, id, await stored(w.orgId, object, id));
    const first = await bill('StockMove', await sent(2));
    expect(first.ok && (await quantityOf(first.id))).toBe(2);
    const rest = await bill('SalesOrder', order);
    expect(rest.ok && (await quantityOf(rest.id))).toBe(3);
    expect(await bill('StockMove', await sent(3))).toMatchObject({ ok: false, reason: expect.stringContaining('already invoiced') });
  });

  it('charges hours at the rate of the service product', async () => {
    const project = await save(w.admin, 'Project', null, { name: 'Fit-out', customer, hourlyRate: 1000 });
    const service = (await rawRecords(w.orgId, 'Product')).find((p) => p.name === 'Professional Services');
    if (service) await save(w.admin, 'Product', service.id, { gstRate: '5' });
    const person = await save(w.admin, 'Employee', null, { name: 'Ravi', joiningDate: '2026-04-01' });
    const sheet = await save(w.admin, 'Timesheet', null, { project, employee: person, workDate: '2026-10-02', hours: 2, billable: true, status: 'Draft' });
    await patchData(w.orgId, sheet, { status: 'Approved' });
    const r = await draftInvoiceFrom(w.admin, 'Timesheet', sheet, await stored(w.orgId, 'Timesheet', sheet));
    expect(r).toMatchObject({ ok: true });
    const line = (await rawRecords(w.orgId, 'InvoiceLine')).find((l) => l.data.invoice === (r as { id: string }).id)!;
    const used = await stored(w.orgId, 'Product', String(line.data.product));
    expect(line.data.gstRate).toBe(used.gstRate);
  });
});

describe('GST-06: CGST, SGST and IGST on both sides', () => {
  it('splits bills by the state of the vendor, and notes as what they correct', async () => {
    const at = (name: string, more: Record<string, unknown>) => save(w.admin, 'Vendor', null, { name, ...more });
    const bill = async (vendor: string) => save(w.admin, 'VendorBill', null, { vendor, billDate: '2026-05-05', vendorInvoiceNo: 'V-1', taxableAmount: 1000, gstAmount: 180, status: 'Approved' });
    const local = await bill(await at('Local', { addressState: 'Karnataka' }));
    await bill(await at('Elsewhere', { addressState: 'Maharashtra' }));
    const unknown = await bill(await at('Nowhere', {}));
    await save(w.admin, 'CreditNote', null, { noteType: 'Vendor Debit Note', vendorBill: local, noteDate: '2026-05-06', taxableAmount: 100, gstAmount: 18, status: 'Issued' });
    const inv = await issuedInvoice(w.admin, customer, product, { invoiceDate: '2026-05-07' });
    await save(w.admin, 'CreditNote', null, { noteType: 'Customer Credit Note', customer, invoice: inv, noteDate: '2026-05-08', taxableAmount: 1000, gstAmount: 180, status: 'Issued' });

    const g = await gstSummary(w.admin, '2026-05-01', '2026-05-31', 'accrual');
    const sum = (k: 'igst' | 'cgst' | 'sgst') => g.inward.reduce((s, l) => s + l[k], 0);
    expect([sum('igst'), sum('cgst'), sum('sgst')]).toEqual([360, 81, 81]);
    expect(g.unplaced).toEqual([(await values(w.admin, 'VendorBill', unknown)).name]);
    expect(g.boxes.find((b) => b.box === '3.1(a)')).toMatchObject({ taxable: 9000, igst: 0, cgst: 810, sgst: 810, tax: 1620 });
  });

  it('lists issued invoices and credit notes in the sales register, with HSN codes', async () => {
    const draft = await save(w.admin, 'Invoice', null, { customer, invoiceDate: '2026-05-09', status: 'Draft' });
    const res = await GET(new NextRequest('http://localhost/api/exports/sales-register?month=2026-05&format=csv'));
    const rows = (await res.text()).trim().split(/\r?\n/);
    expect(rows[0]).toContain('HSN / SAC');
    expect(rows).toHaveLength(4);
    expect(rows[1]).toContain('8413');
    expect(rows[2]).toContain('Credit Note');
    expect(rows[2]).toContain('-1000');
    expect(rows[3]).toContain('9000');
    expect(rows.join()).not.toContain(String((await values(w.admin, 'Invoice', draft)).name));
  });
});

describe('GST-07: e-invoices', () => {
  it('asks for what is missing instead of making it up', async () => {
    const bare = await save(w.admin, 'Customer', null, { name: 'Bare', billingState: 'Karnataka' });
    const plain = await save(w.admin, 'Product', null, { name: 'Uncoded', gstRate: '18' });
    const id = await issuedInvoice(w.admin, bare, plain);
    await registered(id);
    const said = await why(gstEInvoice({ ...seller, org: { ...seller.org, pincode: null } } as CU, id));
    for (const part of ['your PIN code', "customer's street", "customer's city", "customer's PIN", 'Uncoded']) expect(said).toContain(part);
  });

  it('reports a credit note against its invoice', async () => {
    const id = await issuedInvoice(w.admin, customer, product, { invoiceDate: '2026-06-01' });
    await registered(id);
    const note = (taxableAmount: number, gstAmount: number) => save(w.admin, 'CreditNote', null, { noteType: 'Customer Credit Note', customer, invoice: id, noteDate: '2026-06-02', taxableAmount, gstAmount, status: 'Issued' });
    const j = await gstEInvoice(seller, await note(1000, 180), 'CreditNote');
    expect(j.DocDtls).toMatchObject({ Typ: 'CRN', Dt: '02/06/2026' });
    expect(j.ValDtls).toMatchObject({ AssVal: 1000, CgstVal: 90, SgstVal: 90, TotInvVal: 1180 });
    expect((j as { RefDtls?: unknown }).RefDtls).toEqual({ PrecDocDtls: [{ InvNo: (await values(w.admin, 'Invoice', id)).name, InvDt: '01/06/2026' }] });
    expect(await why(gstEInvoice(seller, await note(1000, 120), 'CreditNote'))).toContain('one credit note for each GST rate');
  });

  it('is in rupees for an invoice in another currency', async () => {
    const buyer = await save(w.admin, 'Customer', null, { name: 'Acme Inc', gstRegistration: 'Overseas', billingStreet: '1 Main St', billingCity: 'Austin', billingCountry: 'United States' });
    const usd = await currency('USD');
    const id = await issuedInvoice(w.admin, buyer, product, { invoiceType: 'Export Invoice', currency: usd, exchangeRate: 80 }, { unitPrice: 100, gstRate: '0' });
    const j = await gstEInvoice(seller, id);
    expect(j.ValDtls).toMatchObject({ AssVal: 8000, TotInvVal: 8000, TotInvValFc: 100 });
    expect(j.BuyerDtls).toMatchObject({ Pin: 999999, Stcd: '96' });
  });

  it('knows countries by name and code', () => {
    expect(['India', 'germany', 'US', 'Atlantis', ''].map(countryCode)).toEqual(['IN', 'DE', 'US', '', '']);
  });
});

it('writes money in its own currency', () => {
  expect(formatMoney(120000, 'USD')).toBe('USD 120,000.00');
  expect(formatMoney(120000)).toContain('1,20,000');
  expect(amountInWords(1250000.5, 'USD')).toBe('USD One Million Two Hundred Fifty Thousand and 50/100 Only');
  expect(amountInWords(99.999)).toBe('Rupees One Hundred Only');
});
