/** Money and tax: numbering by financial year, locked months, balanced entries, currencies, GST on freight, SEZ and place of supply. */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { financialYear, formatAutoNumber } from '@/lib/data/values';
import { mergeRecords } from '@/lib/data/merge';
import { deleteRecord } from '@/lib/data/records';
import { saveWithLines } from '@/lib/data/with-lines';
import { fields, objects, orgs, type OrgSettings } from '@/lib/db/schema';
import { freightByRate, gstEInvoice } from '@/lib/finance/einvoice';
import { loadIndiaSetup } from '@/lib/finance/chart';
import { runDaily } from '@/lib/finance/daily';
import { nextCycle } from '@/lib/finance/hooks';
import { post } from '@/lib/finance/posting';
import { findGaps } from '@/lib/finance/sequence';
import { gstSummary } from '@/lib/finance/statements';
import { rawRecords, type CU } from '@/lib/finance/system';
import { ensureStandardApps } from '@/lib/metadata/upgrade';
import { convertQuotation } from '@/lib/sales/orders';
import { errorsOf, issuedInvoice, ledgerOf, save, stored, values, workspace } from './helpers';

let w: Awaited<ReturnType<typeof workspace>>;
let customer: string;
let product: string;
beforeAll(async () => {
  w = await workspace();
  await loadIndiaSetup(w.admin);
  customer = await save(w.admin, 'Customer', null, { name: 'Asha Traders', billingState: 'Karnataka' });
  product = await save(w.admin, 'Product', null, { name: 'Pump', listPrice: 10000, gstRate: '18' });
});
/** The same person once the finance settings are changed. */
const withFinance = (cu: CU, finance: OrgSettings['finance']): CU => ({ ...cu, org: { ...cu.org, settings: { ...cu.org.settings, finance: { ...cu.org.settings?.finance, ...finance } } } }) as CU;
const draft = async (header: Record<string, unknown> = {}, line: Record<string, unknown> = {}, cu = w.admin) => {
  const id = await save(cu, 'Invoice', null, { customer, invoiceDate: '2026-12-01', status: 'Draft', placeOfSupply: 'Karnataka', ...header });
  await save(cu, 'InvoiceLine', null, { invoice: id, product, quantity: 1, unitPrice: 10000, gstRate: '18', ...line });
  return id;
};
const currency = async (code: string) => (await rawRecords(w.orgId, 'Currency')).find((c) => c.data.code === code)!.id;

describe('FIN-12: invoice numbers by financial year', () => {
  it('knows the year a day is in', () => {
    expect(['2026-03-31', '2026-04-01', '2027-03-31', '2099-12-01'].map(financialYear)).toEqual(['25-26', '26-27', '26-27', '99-00']);
    expect(formatAutoNumber('INV/{FY}/{0000}', 7, new Date(), '2026-04-01')).toBe('INV/26-27/0007');
  });

  it('numbers by the invoice date, starts again in April, and leaves no gap when an issue is refused', async () => {
    const own = await workspace();
    const c = await save(own.admin, 'Customer', null, { name: 'C', billingState: 'Karnataka' });
    const p = await save(own.admin, 'Product', null, { name: 'P', gstRate: '18' });
    const name = async (date: string) => (await values(own.admin, 'Invoice', await issuedInvoice(own.admin, c, p, { invoiceDate: date }))).name;
    expect(await name('2027-03-31')).toBe('INV-2627-00001');
    expect(await name('2027-04-01')).toBe('INV-2728-00001');
    const empty = await save(own.admin, 'Invoice', null, { customer: c, invoiceDate: '2027-03-31', status: 'Draft' });
    await errorsOf(save(own.admin, 'Invoice', empty, { status: 'Issued' }));
    expect(await name('2027-03-30')).toBe('INV-2627-00002');
    expect(await name('2027-04-02')).toBe('INV-2728-00002');
  });

  it('goes on after numbers already used in the year', async () => {
    const own = await workspace();
    const c = await save(own.admin, 'Customer', null, { name: 'C', billingState: 'Karnataka' });
    const p = await save(own.admin, 'Product', null, { name: 'P', gstRate: '18' });
    await own.db.update(objects).set({ autoNumberFormat: 'INV-2627-{00000}', autoNumberNext: 41 }).where(and(eq(objects.orgId, own.orgId), eq(objects.apiName, 'Invoice')));
    await issuedInvoice(own.admin, c, p);
    await own.db.update(objects).set({ autoNumberFormat: 'INV-{FY2}-{00000}' }).where(and(eq(objects.orgId, own.orgId), eq(objects.apiName, 'Invoice')));
    expect((await values(own.admin, 'Invoice', await issuedInvoice(own.admin, c, p))).name).toBe('INV-2627-00042');
  });

  it('looks for missing numbers within each year', () => {
    expect(findGaps('INV-{FY2}-{00000}', ['INV-2627-00001', 'INV-2627-00003', 'INV-2728-00001', 'INV-2728-00002', 'Draft-1'])).toEqual({ missing: ['INV-2627-00002'], count: 1 });
    expect(findGaps('{FY}/{000}', ['25-26/009', '26-27/001', '26-27/002'])).toBeNull();
    // A month or calendar year in the number does not restart it.
    expect(findGaps('INV{YY}{MM}-{000}', ['INV2611-001', 'INV2612-003'])).toEqual({ missing: ['INV2611-002'], count: 1 });
  });
});

describe('FIN-05: many at once', () => {
  it('issues an invoice once however many people press Issue', async () => {
    const id = await draft();
    const before = (await rawRecords(w.orgId, 'Invoice')).filter((i) => i.name.startsWith('INV-2627-')).length;
    await Promise.allSettled(Array.from({ length: 20 }, () => save(w.admin, 'Invoice', id, { status: 'Issued' })));
    expect((await ledgerOf(w.orgId, 'Invoice', id)).entries).toBe(1);
    const numbers = (await rawRecords(w.orgId, 'Invoice')).filter((i) => i.name.startsWith('INV-2627-')).map((i) => i.name);
    expect(numbers.length).toBe(before + 1);
    expect(findGaps('INV-{FY2}-{00000}', numbers)).toBeNull();
  });
});

describe('FIN-07: locked months', () => {
  it('refuses the ways round a lock', async () => {
    const vendor = await save(w.admin, 'Vendor', null, { name: 'V' });
    const expense = await save(w.admin, 'Expense', null, { name: 'Taxi', category: 'Travel', expenseDate: '2026-05-10', amount: 500 });
    const late = await draft({ invoiceDate: '2026-05-20' });
    const note = await issuedInvoice(w.admin, customer, product, { invoiceDate: '2026-04-20' });
    const refund = await save(w.admin, 'CreditNote', null, { noteType: 'Customer Credit Note', customer, invoice: note, noteDate: '2026-06-10', reason: 'Sales Return', taxableAmount: 100, gstAmount: 18, status: 'Issued', settlement: 'Refund', refundDate: '2026-05-25' });
    await save(w.admin, 'CreditNote', refund, { status: 'Refunded' });
    const locked = withFinance(w.admin, { lockDates: { all: '2026-05-31' } } as never);

    await expect(deleteRecord(locked, 'Expense', expense)).rejects.toThrow(/locked up to 2026-05-31/);
    // The refund went out in the locked month: its entry can't be taken back.
    await expect(save(locked, 'CreditNote', refund, { status: 'Cancelled' })).rejects.toThrow(/locked/);
    expect((await ledgerOf(w.orgId, 'CreditNoteRefund', refund)).entries).toBe(1);
    // A draft was never in the books, so it may move to an open month.
    await save(locked, 'Invoice', late, { invoiceDate: '2026-06-01' });
    expect(await errorsOf(save(locked, 'Invoice', late, { invoiceDate: '2026-05-31' }))).toHaveProperty('invoiceDate');
    await save(w.admin, 'VendorBill', null, { vendor, vendorInvoiceNo: 'L-1', billDate: '2026-06-02', taxableAmount: 100, status: 'Draft' });
  });

  it('merges nothing into a document in the books', async () => {
    const [a, b] = [await issuedInvoice(w.admin, customer, product), await draft()];
    await expect(mergeRecords(w.admin, 'Invoice', a, [b], {})).rejects.toThrow(/already in the books/);
  });
});

describe('FIN-08: entries balance to the paisa', () => {
  const ledger = async (code: string) => (await rawRecords(w.orgId, 'LedgerAccount')).find((l) => l.data.code === code)!.id;
  it('puts a few paise over into Round Off and refuses more', async () => {
    const entry = { entryDate: '2026-12-01', journal: 'General' as const, reference: 'T', narration: 'T' };
    const id = await post(w.admin, { ...entry, source: 'Test:1', lines: [{ account: '1100', debit: 100.02 }, { account: '4000', credit: 100 }] });
    const lines = (await rawRecords(w.orgId, 'JournalLine')).filter((l) => l.data.journalEntry === id);
    expect(lines.reduce((s, l) => s + Math.round(Number(l.data.debit ?? 0) * 100) - Math.round(Number(l.data.credit ?? 0) * 100), 0)).toBe(0);
    expect(lines).toHaveLength(3);
    await expect(post(w.admin, { ...entry, source: 'Test:2', lines: [{ account: '1100', debit: 101 }, { account: '4000', credit: 100 }] })).rejects.toThrow(/does not balance/);
  });

  it('refuses a line with both sides, neither, or a negative amount', async () => {
    const [cash, sales] = [await ledger('1100'), await ledger('4000')];
    const entry = async (lines: Record<string, unknown>[]) => {
      const id = await save(w.admin, 'JournalEntry', null, { entryDate: '2026-12-01', journal: 'General', status: 'Draft', narration: 'T' });
      for (const l of lines) await save(w.admin, 'JournalLine', null, { journalEntry: id, ...l });
      return save(w.admin, 'JournalEntry', id, { status: 'Posted' });
    };
    expect(await errorsOf(entry([{ account: cash, debit: 100, credit: 100 }]))).toHaveProperty('status');
    expect(await errorsOf(entry([{ account: cash, debit: -100 }, { account: sales, credit: -100 }]))).toHaveProperty('status');
    await entry([{ account: cash, debit: 100 }, { account: sales, credit: 100 }]);
  });
});

describe('FIN-09: a document with its lines in one API request', () => {
  const body = (over: Record<string, unknown> = {}) => ({ customer, invoiceDate: '2026-12-05', status: 'Issued', placeOfSupply: 'Karnataka', lines: [{ product, quantity: 2, unitPrice: 500, gstRate: '18' }], ...over });
  it('issues it with the lines on it', async () => {
    const id = await saveWithLines(w.admin, 'Invoice', body(), { channel: 'api' });
    expect(await values(w.admin, 'Invoice', id)).toMatchObject({ status: 'Issued', grandTotal: 1180 });
    expect((await ledgerOf(w.orgId, 'Invoice', id)).by[1100]).toBe(1180);
  });
  it('saves nothing when a line is wrong', async () => {
    const count = async () => (await rawRecords(w.orgId, 'Invoice')).length;
    const before = await count();
    await expect(saveWithLines(w.admin, 'Invoice', body({ lines: [{ product, quantity: 1, unitPrice: 5, gstRate: '18' }, { quantity: 1, unitPrice: 5 }] }), { channel: 'api' })).rejects.toThrow(/^Line 2:/);
    expect(await count()).toBe(before);
    await expect(saveWithLines(w.admin, 'Customer', { name: 'X', lines: [] }, { channel: 'api' })).rejects.toThrow(/Lines can be sent with/);
  });
});

describe('FIN-10: other currencies', () => {
  it('clears a vendor at the rate of the bill and books the difference', async () => {
    const usd = await currency('USD');
    const vendor = await save(w.admin, 'Vendor', null, { name: 'Acme Inc' });
    const bill = await save(w.admin, 'VendorBill', null, { vendor, vendorInvoiceNo: 'US-1', billDate: '2026-11-01', taxableAmount: 1000, currency: usd, exchangeRate: 85, status: 'Approved' });
    const pay = await save(w.admin, 'VendorPayment', null, { vendor, vendorBill: bill, paymentDate: '2026-12-01', amount: 1000, exchangeRate: 86, status: 'Paid' });
    expect(await stored(w.orgId, 'VendorPayment', pay)).toMatchObject({ currency: usd, fxDifference: -1000 });
    const by = (await ledgerOf(w.orgId, 'VendorPayment', pay)).by;
    expect(by[2100]).toBe(85000);
    expect(Object.values(by).sort((a, b) => a - b)).toEqual([-86000, 1000, 85000]);
  });

  it('posts a credit note at the rate of its invoice, and refuses another currency', async () => {
    const usd = await currency('USD');
    const inv = await issuedInvoice(w.admin, customer, product, { currency: usd, exchangeRate: 80 }, { unitPrice: 100 });
    const note = { noteType: 'Customer Credit Note', customer, invoice: inv, noteDate: '2026-12-12', reason: 'Sales Return', taxableAmount: 10, gstAmount: 1.8, status: 'Issued' };
    const id = await save(w.admin, 'CreditNote', null, note);
    expect((await ledgerOf(w.orgId, 'CreditNote', id)).by[1100]).toBe(-944);
    expect(await errorsOf(save(w.admin, 'CreditNote', null, { ...note, currency: await currency('EUR') }))).toHaveProperty('currency');
    expect(await errorsOf(save(w.admin, 'Payment', null, { customer, invoice: await issuedInvoice(w.admin, customer, product), paymentDate: '2026-12-12', amount: 10, currency: usd, status: 'Received' }))).toHaveProperty('currency');
  });

  it('does not match a rupee bank line to a dollar invoice', async () => {
    const usd = await currency('USD');
    const inv = await issuedInvoice(w.admin, customer, product, { currency: usd, exchangeRate: 80 }, { unitPrice: 777, gstRate: '0' });
    const [journal] = (await rawRecords(w.orgId, 'Journal')).filter((j) => j.data.journalType === 'Bank');
    const statement = await save(w.admin, 'BankStatement', null, { journal: journal.id, statementDate: '2026-12-31', startingBalance: 0, endingBalance: 777 });
    const line = await save(w.admin, 'BankStatementLine', null, { statement, txnDate: '2026-12-20', description: 'NEFT', deposit: 777, status: 'Unreconciled' });
    expect((await stored(w.orgId, 'BankStatementLine', line)).invoice).toBeUndefined();
    // The same in rupees is matched.
    const rupees = await issuedInvoice(w.admin, customer, product, {}, { unitPrice: 779, gstRate: '0' });
    const match = await save(w.admin, 'BankStatementLine', null, { statement, txnDate: '2026-12-20', description: 'NEFT', deposit: 779, status: 'Unreconciled' });
    expect((await stored(w.orgId, 'BankStatementLine', match)).invoice).toBe(rupees);
    expect(await errorsOf(save(w.admin, 'BankStatementLine', line, { invoice: inv, customer, status: 'Reconciled' }))).toHaveProperty('invoice');
  });

  it('reports GST in rupees', async () => {
    const usd = await currency('USD');
    await issuedInvoice(w.admin, customer, product, { invoiceDate: '2026-08-10', currency: usd, exchangeRate: 80 }, { unitPrice: 100 });
    expect((await gstSummary(w.admin, '2026-08-01', '2026-08-31', 'accrual')).totals.outTax).toBe(1440);
  });
});

describe('GST-02: SEZ and exports', () => {
  it('charges IGST to a SEZ in our own state, on the quotation as on the invoice', async () => {
    const sez = await save(w.admin, 'Customer', null, { name: 'SEZ Unit', billingState: 'Karnataka', gstRegistration: 'SEZ', gstin: '29AAACS1234F1Z2' }).catch(() => save(w.admin, 'Customer', null, { name: 'SEZ Unit', billingState: 'Karnataka', gstRegistration: 'SEZ' }));
    const quote = await save(w.admin, 'Quotation', null, { customer: sez, quoteDate: '2026-12-01', placeOfSupply: 'Karnataka' });
    await save(w.admin, 'QuotationLine', null, { quotation: quote, product, quantity: 1, unitPrice: 10000, gstRate: '18' });
    expect(await values(w.admin, 'Quotation', quote)).toMatchObject({ igst: 1800, cgst: 0, sgst: 0 });
    const id = await issuedInvoice(w.admin, sez, product, { invoiceDate: '2026-09-10' });
    expect(await values(w.admin, 'Invoice', id)).toMatchObject({ igst: 1800, cgst: 0, sgst: 0, grandTotal: 11800 });
    const g = await gstSummary(w.admin, '2026-09-01', '2026-09-30', 'accrual');
    expect(g.boxes.find((b) => b.box === '3.1(b)')).toMatchObject({ taxable: 10000, tax: 1800 });
  });

  it('zero rates a draft when a LUT position is chosen, and puts the tax back when it is not', async () => {
    const position = (await rawRecords(w.orgId, 'FiscalPosition')).find((p) => p.name === 'SEZ under LUT')!;
    expect(position.data.autoApply).not.toBe(true);
    const id = await draft();
    const was = (await stored(w.orgId, 'Invoice', id)).fiscalPosition;
    await save(w.admin, 'Invoice', id, { fiscalPosition: position.id });
    expect(await values(w.admin, 'Invoice', id)).toMatchObject({ totalTax: 0, grandTotal: 10000, igstOnly: true });
    await save(w.admin, 'InvoiceLine', null, { invoice: id, product, quantity: 1, unitPrice: 100, gstRate: '18' });
    expect((await values(w.admin, 'Invoice', id)).totalTax).toBe(0);
    await save(w.admin, 'Invoice', id, { fiscalPosition: was });
    expect(await values(w.admin, 'Invoice', id)).toMatchObject({ totalTax: 1818, cgst: 909, igst: 0 });
  });
});

describe('GST-03: place of supply', () => {
  it('takes our own state for a customer with no address, and CGST + SGST on a quotation without one', async () => {
    const walkIn = await save(w.admin, 'Customer', null, { name: 'Walk-in' });
    const id = await issuedInvoice(w.admin, walkIn, product, { placeOfSupply: undefined });
    expect(await values(w.admin, 'Invoice', id)).toMatchObject({ placeOfSupply: 'Karnataka', cgst: 900, sgst: 900, igst: 0 });
    const quote = await save(w.admin, 'Quotation', null, { customer: walkIn, quoteDate: '2026-12-01' });
    await save(w.admin, 'QuotationLine', null, { quotation: quote, product, quantity: 1, unitPrice: 10000, gstRate: '18' });
    expect(await values(w.admin, 'Quotation', quote)).toMatchObject({ cgst: 900, igst: 0 });
  });
  it('does not issue an invoice without one', async () => {
    const id = await draft();
    await save(w.admin, 'Invoice', id, { placeOfSupply: '' });
    expect(await errorsOf(save(w.admin, 'Invoice', id, { status: 'Issued' }))).toHaveProperty('placeOfSupply');
  });
});

describe('GST-04: GST on freight', () => {
  it('taxes freight at the rate of the goods, in the total, the ledger and the return', async () => {
    const id = await issuedInvoice(w.admin, customer, product, { invoiceDate: '2026-07-10', shippingCharges: 1000 });
    expect(await values(w.admin, 'Invoice', id)).toMatchObject({ freightTaxed: true, freightTax: 180, cgst: 990, sgst: 990, grandTotal: 12980 });
    const by = (await ledgerOf(w.orgId, 'Invoice', id)).by;
    expect(by[1100]).toBe(12980);
    expect(by[4000]).toBe(-11000);
    const g = await gstSummary(w.admin, '2026-07-01', '2026-07-31', 'accrual');
    expect(g.boxes.find((b) => b.box === '3.1(a)')).toMatchObject({ taxable: 11000, tax: 1980 });
    expect(await errorsOf(save(w.admin, 'Invoice', id, { freightTaxed: false }))).toHaveProperty('freightTaxed');
  });

  it('shares it between the rates on the invoice without losing a paisa', () => {
    const lines = [{ taxableValue: 100, taxAmount: 5, gstRate: '5', hsnCode: '1001' }, { taxableValue: 200, taxAmount: 36, gstRate: '18', hsnCode: '8413' }];
    const parts = freightByRate({ freightTaxed: true, shippingCharges: 100, freightTax: 13.67 }, lines);
    expect(parts.map((p) => [p.rate, p.base, p.tax, p.hsn])).toEqual([[5, 33.33, 1.67, '1001'], [18, 66.67, 12, '8413']]);
    expect(freightByRate({ shippingCharges: 100 }, lines)).toEqual([]);
  });

  it('adds up in the e-invoice', async () => {
    const buyer = await save(w.admin, 'Customer', null, { name: 'Reg', billingStreet: '12 MG Road', billingCity: 'Bengaluru', billingPincode: '560001', billingState: 'Karnataka' });
    const id = await issuedInvoice(w.admin, buyer, product, { shippingCharges: 1000 }, { hsnCode: '8413' });
    const cu = { ...w.admin, org: { ...w.admin.org, gstin: '29AAGCB7383J1Z4', address: '1 Test Road', city: 'Bengaluru', pincode: '560002' } } as CU;
    await w.db.execute(`update records set data = data || '{"customerGstin":"29AAGCB7383J1Z4"}' where id = '${id}'`);
    const j = await gstEInvoice(cu, id);
    expect(j.ItemList).toHaveLength(2);
    expect(j.ValDtls).toMatchObject({ AssVal: 11000, CgstVal: 990, SgstVal: 990, OthChrg: 0, TotInvVal: 12980 });
  });

  it('leaves what was agreed before the change as it was, in an upgraded workspace too', async () => {
    const quote = await save(w.admin, 'Quotation', null, { customer, quoteDate: '2026-12-01', shippingCharges: 1000 });
    await save(w.admin, 'QuotationLine', null, { quotation: quote, product, quantity: 1, unitPrice: 10000, gstRate: '18' });
    await w.db.execute(`update records set data = data - 'freightTaxed' where id = '${quote}'`);
    expect((await values(w.admin, 'Quotation', quote)).grandTotal).toBe(12800);
    const order = await convertQuotation(w.admin, quote);
    expect(order.ok && (await values(w.admin, 'SalesOrder', order.id)).grandTotal).toBe(12800);
  });

  it('brings an existing workspace up to date', async () => {
    const old = await workspace();
    const [inv] = await old.db.select().from(objects).where(and(eq(objects.orgId, old.orgId), eq(objects.apiName, 'Invoice')));
    const own = and(eq(fields.objectId, inv.id));
    const formula = async (api: string, to?: string) => {
      const [f] = await old.db.select().from(fields).where(and(own, eq(fields.apiName, api)));
      if (to) await old.db.update(fields).set({ settings: { ...f.settings, formula: to } }).where(eq(fields.id, f.id));
      return f?.settings.formula;
    };
    const now = { total: await formula('grandTotal'), igst: await formula('igst') };
    for (const api of ['igstOnly', 'freightTaxed', 'freightTax']) await old.db.delete(fields).where(and(own, eq(fields.apiName, api)));
    await formula('grandTotal', 'ROUND(subtotal + IF(AND(reverseCharge, NOT(taxInTotal)), 0, totalTax) + BLANKVALUE(shippingCharges, 0), IF(roundToRupee, 0, 2))');
    await formula('igst', 'IF(placeOfSupply = $Org.State, 0, totalTax)');
    await old.db.update(objects).set({ autoNumberFormat: 'INV-{00000}' }).where(eq(objects.id, inv.id));
    await old.db.update(orgs).set({ settings: { metadataVersion: 21 } }).where(eq(orgs.id, old.orgId));
    (globalThis as unknown as { __vinnoraAppsChecked: Map<string, unknown> }).__vinnoraAppsChecked.delete(old.orgId);
    await ensureStandardApps(old.orgId);
    expect({ total: await formula('grandTotal'), igst: await formula('igst') }).toEqual(now);
    expect(await formula('freightTax')).toContain('freightTaxed');
    // Its own way of numbering stays until someone changes it.
    const c = await save(old.admin, 'Customer', null, { name: 'C', billingState: 'Karnataka' });
    const p = await save(old.admin, 'Product', null, { name: 'P', gstRate: '18' });
    expect((await values(old.admin, 'Invoice', await issuedInvoice(old.admin, c, p))).name).toBe('INV-00001');
  });
});

describe('FIN-11: a billing run with a customer over their credit limit', () => {
  it('bills them once, as a draft to look at, and everyone else as usual', async () => {
    const own = await workspace();
    const p = await save(own.admin, 'Product', null, { name: 'Plan', type: 'Service', gstRate: '18' });
    const sub = async (name: string, creditLimit?: number) => {
      const c = await save(own.admin, 'Customer', null, { name, billingState: 'Karnataka', creditLimit });
      return save(own.admin, 'Subscription', null, { name, customer: c, product: p, quantity: 1, unitPrice: 1000, gstRate: '18', billingPeriod: 'Monthly', startDate: '2026-12-31', nextInvoiceDate: '2026-12-31', status: 'Active', autoIssue: true });
    };
    const [over, fine] = [await sub('Over', 500), await sub('Fine')];
    const problems: string[] = [];
    for (let i = 0; i < 10; i++) problems.push(...(await runDaily(own.admin, '2026-12-31')).errors);
    const billed = async (id: string) => (await rawRecords(own.orgId, 'Invoice')).filter((i) => i.data.subscription === id).map((i) => i.data.status);
    expect(await billed(over)).toEqual(['Draft']);
    expect(await billed(fine)).toEqual(['Issued']);
    expect(problems).toEqual([expect.stringMatching(/^SUB-\d+: the invoice was left as a draft\. Over would owe/)]);
    expect((await stored(own.orgId, 'Subscription', over)).nextInvoiceDate).toBe('2027-01-31');
  });
});

describe('FIN-15 and BIL-04: monthly billing keeps its day', () => {
  it('comes back to the 31st after February', () => {
    expect(nextCycle('2026-12-31', '2027-01-31', 1)).toBe('2027-02-28');
    expect(nextCycle('2026-12-31', '2027-02-28', 1)).toBe('2027-03-31');
    expect(nextCycle('2026-12-31', '2027-03-31', 1)).toBe('2027-04-30');
    expect(nextCycle('2026-01-15', '2027-02-01', 1)).toBe('2027-03-01');
  });
});
