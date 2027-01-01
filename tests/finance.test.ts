/** FIN-01, FIN-02, FIN-03 and APP-04: what is in the books stays right. */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteRecord } from '@/lib/data/records';
import { fields, objects, orgs } from '@/lib/db/schema';
import { runDaily } from '@/lib/finance/daily';
import { missingEntries, postMissing } from '@/lib/finance/posting';
import { patchData, rawRecords } from '@/lib/finance/system';
import { ledgerMovements } from '@/lib/finance/statements';
import { ensureStandardApps } from '@/lib/metadata/upgrade';
import { withLock } from '@/lib/db/lock';
import { errorsOf, issuedInvoice, ledgerOf, save, stored, values, workspace } from './helpers';

type W = Awaited<ReturnType<typeof workspace>>;
let w: W;
let customer: string;
let vendor: string;
let product: string;
const refused = (p: Promise<unknown>) => expect(p).rejects.toThrow(/in the books|used up a number|posted for a document/);

beforeAll(async () => {
  w = await workspace();
  customer = await save(w.admin, 'Customer', null, { name: 'Asha Traders', billingState: 'Karnataka' });
  vendor = await save(w.admin, 'Vendor', null, { name: 'Ravi Supplies' });
  product = await save(w.admin, 'Product', null, { name: 'Pump', unitPrice: 10000, gstRate: '18' });
});

describe('APP-04: the first invoice reaches the ledgers', () => {
  it('posts it in a workspace where nobody set up accounting', async () => {
    expect(await rawRecords(w.orgId, 'LedgerAccount')).toHaveLength(0);
    const id = await issuedInvoice(w.admin, customer, product);
    expect((await ledgerOf(w.orgId, 'Invoice', id)).by).toEqual({ 1100: 11800, 4000: -10000, 2310: -900, 2311: -900 });
    const tb = await ledgerMovements(w.admin, '', '2026-12-31');
    expect(tb.find((a) => a.code === '1100')?.closing).toBe(11800);
    expect(new Set(tb.map((a) => a.code)).size).toBe(tb.length);
  });

  it('finds documents without an entry, posts them and reports them', async () => {
    const id = await issuedInvoice(w.admin, customer, product);
    const [e] = (await rawRecords(w.orgId, 'JournalEntry')).filter((x) => x.data.source === `Invoice:${id}`);
    await patchData(w.orgId, e.id, { source: 'lost' });
    expect((await missingEntries(w.admin)).map((m) => m.record.id)).toEqual([id]);
    expect((await runDaily(w.admin, '2026-12-02')).posted).toBe(1);
    expect((await ledgerOf(w.orgId, 'Invoice', id)).entries).toBe(1);
    expect(await postMissing(w.admin)).toEqual({ posted: 0, failed: [] });
    await patchData(w.orgId, e.id, { status: 'Cancelled' });
  });

  it('refuses to issue an invoice with no lines', async () => {
    const id = await save(w.admin, 'Invoice', null, { customer, invoiceDate: '2026-12-01', status: 'Draft' });
    expect((await errorsOf(save(w.admin, 'Invoice', id, { status: 'Issued' }))).status).toContain('add its lines');
  });
});

describe('FIN-01: what is in the books is not deleted', () => {
  it('refuses issued invoices, payments, approved bills and posted entries and their lines', async () => {
    const inv = await issuedInvoice(w.admin, customer, product);
    const [line] = (await rawRecords(w.orgId, 'InvoiceLine')).filter((l) => l.data.invoice === inv);
    const pay = await save(w.admin, 'Payment', null, { customer, invoice: inv, paymentDate: '2026-12-02', amount: 500 });
    const bill = await save(w.admin, 'VendorBill', null, { vendor, vendorInvoiceNo: 'D-1', billDate: '2026-12-01', taxableAmount: 1000, status: 'Approved' });
    const [entry] = (await rawRecords(w.orgId, 'JournalEntry')).filter((x) => x.data.source === `Invoice:${inv}`);
    const [jl] = (await rawRecords(w.orgId, 'JournalLine')).filter((x) => x.data.journalEntry === entry.id);
    for (const [object, id] of [['Invoice', inv], ['InvoiceLine', line.id], ['Payment', pay], ['VendorBill', bill], ['JournalEntry', entry.id], ['JournalLine', jl.id]]) await refused(deleteRecord(w.admin, object, id));
    await save(w.admin, 'Invoice', inv, { status: 'Cancelled' });
    await refused(deleteRecord(w.admin, 'Invoice', inv));
    expect((await stored(w.orgId, 'Invoice', inv)).status).toBe('Cancelled');
  });

  it('lets drafts go, with their lines', async () => {
    const id = await save(w.admin, 'Invoice', null, { customer, invoiceDate: '2026-12-01', status: 'Draft' });
    await save(w.admin, 'InvoiceLine', null, { invoice: id, product, quantity: 1, unitPrice: 5 });
    await deleteRecord(w.admin, 'Invoice', id);
    expect((await rawRecords(w.orgId, 'InvoiceLine')).filter((l) => l.data.invoice === id)).toHaveLength(0);
  });

  it('does not cancel a document dated in a locked period', async () => {
    const id = await issuedInvoice(w.admin, customer, product, { invoiceDate: '2026-04-05' });
    const locked = { ...w.admin, org: { ...w.admin.org, settings: { ...w.admin.org.settings, finance: { lockDates: { all: '2026-04-30' } } } } } as typeof w.admin;
    expect((await errorsOf(save(locked, 'Invoice', id, { status: 'Cancelled' }))).invoiceDate).toContain('locked');
    expect((await ledgerOf(w.orgId, 'Invoice', id)).total).toBe(11800);
  });
});

describe('FIN-02: the ledger always equals the document', () => {
  const agree = async (object: string, id: string, total: string) => {
    const l = await ledgerOf(w.orgId, object, id);
    expect(l.entries).toBe(1);
    expect(l.total).toBe(Number((await values(w.admin, object, id))[total]));
  };

  it('locks an issued invoice and its lines, and leaves the rest free', async () => {
    const id = await issuedInvoice(w.admin, customer, product);
    const [line] = (await rawRecords(w.orgId, 'InvoiceLine')).filter((l) => l.data.invoice === id);
    const other = await save(w.admin, 'Customer', null, { name: 'Other' });
    for (const [k, v] of [['customer', other], ['invoiceDate', '2026-12-05'], ['placeOfSupply', 'Kerala'], ['shippingCharges', 100], ['reverseCharge', true]] as const) expect(await errorsOf(save(w.admin, 'Invoice', id, { [k]: v }))).toHaveProperty(k);
    expect(await errorsOf(save(w.admin, 'InvoiceLine', line.id, { unitPrice: 9000 }))).toHaveProperty('unitPrice');
    expect(await errorsOf(save(w.admin, 'InvoiceLine', null, { invoice: id, product, quantity: 1, unitPrice: 1 }))).toHaveProperty('invoice');
    expect((await errorsOf(save(w.admin, 'Invoice', id, { status: 'Draft' }))).status).toContain('credit note');
    await save(w.admin, 'Invoice', id, { notes: 'Deliver after 5 pm', eWayBillNo: '123', dueDate: '2027-01-15' });
    await agree('Invoice', id, 'grandTotal');
    await save(w.admin, 'Invoice', id, { status: 'Cancelled' });
    expect((await ledgerOf(w.orgId, 'Invoice', id)).entries).toBe(0);
    expect(await errorsOf(save(w.admin, 'Invoice', id, { status: 'Issued' }))).toHaveProperty('status');
  });

  it('reposts a vendor bill that was set back to draft, corrected and approved again', async () => {
    const id = await save(w.admin, 'VendorBill', null, { vendor, vendorInvoiceNo: 'D-2', billDate: '2026-12-01', taxableAmount: 1000, gstAmount: 180, status: 'Approved' });
    expect(await errorsOf(save(w.admin, 'VendorBill', id, { taxableAmount: 2000 }))).toHaveProperty('taxableAmount');
    await save(w.admin, 'VendorBill', id, { status: 'On Hold' });
    expect(await errorsOf(save(w.admin, 'VendorBill', id, { taxableAmount: 2000 }))).toHaveProperty('taxableAmount');
    await save(w.admin, 'VendorBill', id, { status: 'Draft' });
    expect((await ledgerOf(w.orgId, 'VendorBill', id)).entries).toBe(0);
    await save(w.admin, 'VendorBill', id, { taxableAmount: 2000, gstAmount: 360 });
    await save(w.admin, 'VendorBill', id, { status: 'Approved' });
    await agree('VendorBill', id, 'billTotal');
  });

  it('keeps payments, vendor payments, credit notes and expense claims equal too', async () => {
    const inv = await issuedInvoice(w.admin, customer, product);
    const pay = await save(w.admin, 'Payment', null, { customer, invoice: inv, paymentDate: '2026-12-02', amount: 500 });
    expect(await errorsOf(save(w.admin, 'Payment', pay, { amount: 700 }))).toHaveProperty('amount');
    await agree('Payment', pay, 'amount');
    const vp = await save(w.admin, 'VendorPayment', null, { vendor, paymentDate: '2026-12-02', amount: 400, status: 'Paid' });
    await save(w.admin, 'VendorPayment', vp, { status: 'Draft' });
    expect((await ledgerOf(w.orgId, 'VendorPayment', vp)).entries).toBe(0);
    await save(w.admin, 'VendorPayment', vp, { amount: 450, status: 'Paid' });
    await agree('VendorPayment', vp, 'amount');
    const cn = await save(w.admin, 'CreditNote', null, { noteType: 'Customer Credit Note', customer, invoice: inv, noteDate: '2026-12-03', reason: 'Sales Return', taxableAmount: 100, gstAmount: 18, status: 'Issued' });
    expect(await errorsOf(save(w.admin, 'CreditNote', cn, { taxableAmount: 200 }))).toHaveProperty('taxableAmount');
    await agree('CreditNote', cn, 'total');
    const emp = await save(w.admin, 'Employee', null, { name: 'Meena', joiningDate: '2026-01-01' });
    const claim = await save(w.admin, 'ExpenseClaim', null, { employee: emp, purpose: 'Visit', status: 'Draft' });
    const exp = await save(w.admin, 'Expense', null, { claim, employee: emp, expenseDate: '2026-12-01', category: 'Travel', amount: 300 });
    await save(w.admin, 'ExpenseClaim', claim, { status: 'Approved' });
    expect(await errorsOf(save(w.admin, 'Expense', exp, { amount: 900 }))).toHaveProperty('amount');
    expect((await ledgerOf(w.orgId, 'ExpenseClaim', claim)).total).toBe(300);
  });

  it('posts a journal by hand only when it balances, and only cancels it after that', async () => {
    const acc = await rawRecords(w.orgId, 'LedgerAccount');
    const code = (c: string) => acc.find((a) => a.data.code === c)!.id;
    const je = await save(w.admin, 'JournalEntry', null, { entryDate: '2026-12-01', status: 'Draft' });
    await save(w.admin, 'JournalLine', null, { journalEntry: je, account: code('6000'), debit: 100 });
    const l2 = await save(w.admin, 'JournalLine', null, { journalEntry: je, account: code('1210'), credit: 90 });
    expect((await errorsOf(save(w.admin, 'JournalEntry', je, { status: 'Posted' }))).status).toContain('equal');
    await save(w.admin, 'JournalLine', l2, { credit: 100 });
    await save(w.admin, 'JournalEntry', je, { status: 'Posted' });
    expect((await stored(w.orgId, 'JournalLine', l2)).isPosted).toBe(true);
    expect(await errorsOf(save(w.admin, 'JournalLine', l2, { credit: 50 }))).toHaveProperty('credit');
    await save(w.admin, 'JournalEntry', je, { status: 'Cancelled' });
    expect((await stored(w.orgId, 'JournalLine', l2)).isPosted).toBe(false);
  });
});

describe('FIN-03: a payment that failed leaves the invoice due', () => {
  it('bounced, refunded and cancelled payments are not counted; receiving it again closes the balance', async () => {
    const inv = await issuedInvoice(w.admin, customer, product);
    const pay = await save(w.admin, 'Payment', null, { customer, invoice: inv, paymentDate: '2026-12-02', amount: 11600, tdsDeducted: 200 });
    const due = async () => (await values(w.admin, 'Invoice', inv)).balanceDue;
    expect(await due()).toBe(0);
    for (const status of ['Bounced', 'Refunded', 'Cancelled']) {
      await save(w.admin, 'Payment', pay, { status });
      expect(await due()).toBe(11800);
      expect((await ledgerOf(w.orgId, 'Payment', pay)).entries).toBe(0);
      await save(w.admin, 'Payment', pay, { status: 'Received' });
      expect(await due()).toBe(0);
      expect(await ledgerOf(w.orgId, 'Payment', pay)).toMatchObject({ entries: 1, total: 11800 });
    }
  });

  it('reaches workspaces made before the change', async () => {
    const old = await workspace();
    const [f] = await old.db.select({ id: fields.id, settings: fields.settings }).from(fields).innerJoin(objects, eq(objects.id, fields.objectId)).where(and(eq(objects.orgId, old.orgId), eq(objects.apiName, 'Invoice'), eq(fields.apiName, 'amountReceived')));
    const { filters: _filters, ...rollup } = f.settings.rollup!;
    await old.db.update(fields).set({ settings: { ...f.settings, rollup } }).where(eq(fields.id, f.id));
    await old.db.update(orgs).set({ settings: { metadataVersion: 17 } }).where(eq(orgs.id, old.orgId));
    (globalThis as unknown as { __vinnoraAppsChecked: Map<string, unknown> }).__vinnoraAppsChecked.delete(old.orgId); // as after a restart
    await ensureStandardApps(old.orgId);
    const [after] = await old.db.select({ settings: fields.settings }).from(fields).where(eq(fields.id, f.id));
    expect(after.settings.rollup!.filters?.map((x) => x.value)).toEqual(['Bounced', 'Refunded', 'Cancelled']);
  });
});

describe('the shared lock', () => {
  it('lets one caller in at a time', async () => {
    let inside = 0;
    let most = 0;
    await Promise.all(Array.from({ length: 8 }, () => withLock('k', async () => { most = Math.max(most, ++inside); await new Promise((r) => setTimeout(r, 5)); await withLock('k', async () => {}); inside--; })));
    expect(most).toBe(1);
  });
  it('posts a document once when several saves race', async () => {
    const inv = await issuedInvoice(w.admin, customer, product);
    await Promise.all(Array.from({ length: 5 }, () => save(w.admin, 'Invoice', inv, { notes: 'x' })));
    expect((await ledgerOf(w.orgId, 'Invoice', inv)).entries).toBe(1);
  });
});
