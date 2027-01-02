/** FIN-13: moving over from other software: numbers, unpaid documents, opening balances, a trial run and undoing an import. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadIndiaSetup } from '@/lib/finance/chart';
import { openingAccounts, saveOpening } from '@/lib/finance/opening';
import { missingEntries } from '@/lib/finance/posting';
import { gstSummary, ledgerMovements } from '@/lib/finance/statements';
import { rawRecords, type CU } from '@/lib/finance/system';
import { runImportBatch, undoImport } from '@/lib/import/actions';
import { pastImports } from '@/lib/import/undo';
import { errorsOf, issuedInvoice, ledgerOf, save, values, workspace } from './helpers';

const now = vi.hoisted(() => ({ cu: null as unknown }));
vi.mock('@/lib/auth/current', async (original) => ({ ...(await original<typeof import('@/lib/auth/current')>()), requireUser: async () => now.cu, getCurrentUser: async () => now.cu }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

let w: Awaited<ReturnType<typeof workspace>>;
let customer: string;
const COLUMNS = ['name', 'customer', 'invoiceDate', 'dueDate', '__owed'];
const ROWS = [
  ['INV-2627-00041', 'Asha Traders', '10/05/2026', '10/06/2026', '11800.50'],
  ['OLD/77', 'Asha Traders', '12/05/2026', '12/06/2026', '5000'],
];
const bring = async (object: string, mapping: string[], rows: string[][], more: Record<string, unknown> = {}) => {
  const r = await runImportBatch(object, mapping, rows, 2, { mode: 'create', matchBy: '', allowDuplicates: false, history: true, fileName: 'old.xlsx', ...more });
  if (!r.ok) throw new Error(r.error);
  return r;
};
const count = async (object: string) => (await rawRecords(w.orgId, object)).length;
const refused = (p: Promise<unknown>) => p.then(() => 'accepted', (e) => (e as Error).message);

beforeAll(async () => {
  w = await workspace();
  await loadIndiaSetup(w.admin);
  now.cu = w.admin;
  customer = await save(w.admin, 'Customer', null, { name: 'Asha Traders', billingState: 'Karnataka' });
  await save(w.admin, 'Vendor', null, { name: 'Steel Co' });
});

describe('FIN-13: bringing over unpaid invoices and bills', () => {
  it('tries a file without saving any of it', async () => {
    const r = await bring('Invoice', COLUMNS, [...ROWS, ['OLD/78', 'Nobody', '12/05/2026', '', '10']], { dryRun: true });
    expect(r.results.map((x) => x.status)).toEqual(['created', 'created', 'failed']);
    expect([await count('Invoice'), r.importId]).toEqual([0, undefined]);
  });

  it('keeps their numbers and what is owed, and posts and reports nothing again', async () => {
    const r = await bring('Invoice', COLUMNS, ROWS);
    expect(r.results).toMatchObject([{ status: 'created' }, { status: 'created' }]);
    const [first] = r.results.map((x) => x.id!);
    expect(await values(w.admin, 'Invoice', first)).toMatchObject({ name: 'INV-2627-00041', isOpening: true, grandTotal: 11800.5, balanceDue: 11800.5, totalTax: 0 });
    expect((await ledgerOf(w.orgId, 'Invoice', first)).entries).toBe(0);
    expect((await missingEntries(w.admin)).map((m) => m.record.id)).not.toContain(first);
    expect((await gstSummary(w.admin, '2026-05-01', '2026-05-31', 'accrual')).outward).toEqual([]);
    // The next invoice made here carries on after it.
    const product = await save(w.admin, 'Product', null, { name: 'Pump', gstRate: '18' });
    expect((await values(w.admin, 'Invoice', await issuedInvoice(w.admin, customer, product, { invoiceDate: '2026-07-01' }))).name).toBe('INV-2627-00042');
    expect(await errorsOf(save(w.admin, 'Invoice', first, { customer: await save(w.admin, 'Customer', null, { name: 'Other' }) }))).toHaveProperty('customer');
  });

  it('refuses a number twice, a missing amount, and people who do not manage the books', async () => {
    const r = await bring('Invoice', COLUMNS, [ROWS[0], ['OLD/79', 'Asha Traders', '12/05/2026', '', '0'], ['', 'Asha Traders', '12/05/2026', '', '50']]);
    expect(r.results.map((x) => x.status)).toEqual(['failed', 'failed', 'failed']);
    expect(r.results[0].error).toContain('already used');
    await expect(bring('Payment', ['customer', 'amount'], [['Asha Traders', '10']])).rejects.toThrow('opening balances');
  });

  it('takes a payment on one, and brings over bills', async () => {
    const inv = (await rawRecords(w.orgId, 'Invoice')).find((i) => i.name === 'OLD/77')!;
    await save(w.admin, 'Payment', null, { customer, invoice: inv.id, paymentDate: '2026-07-02', amount: 2000, mode: 'UPI' });
    expect(Number((await values(w.admin, 'Invoice', inv.id)).balanceDue)).toBe(3000);
    const r = await bring('VendorBill', ['name', 'vendor', 'vendorInvoiceNo', 'billDate', '__owed'], [['PB-9', 'Steel Co', 'S-100', '01/05/2026', '7000']]);
    expect(r.results[0].status).toBe('created');
    expect(await values(w.admin, 'VendorBill', r.results[0].id!)).toMatchObject({ name: 'PB-9', isOpening: true, netPayable: 7000, balanceDue: 7000 });
    expect((await ledgerOf(w.orgId, 'VendorBill', r.results[0].id!)).entries).toBe(0);
  });
});

describe('FIN-13: undoing an import', () => {
  it('takes back everything that nothing else depends on', async () => {
    const [bills, invoices] = await pastImports(w.admin);
    expect([bills.label, invoices.created]).toEqual(['Vendor Bills', 2]);
    const r = await undoImport(invoices.id);
    expect(r).toMatchObject({ ok: true, removed: 1, done: true, kept: [{ name: 'OLD/77' }] });
    expect((await rawRecords(w.orgId, 'Invoice')).some((i) => i.name === 'INV-2627-00041')).toBe(false);
    const more = await bring('Customer', ['name'], Array.from({ length: 130 }, (_, i) => [`Old ${i}`]));
    const before = await count('Customer');
    const one = await undoImport(more.importId!);
    const two = await undoImport(more.importId!);
    expect([one, two]).toMatchObject([{ removed: 100, done: false }, { removed: 30, done: true }]);
    expect(await count('Customer')).toBe(before - 130);
    expect((await pastImports(w.admin))[0].undone).toBe(true);
  });

  it('is for whoever imported it and for administrators', async () => {
    const { importId } = await bring('Customer', ['name'], [['Mine']]);
    now.cu = { ...(await w.person('Standard User')), profile: { ...w.admin.profile, systemPermissions: { importData: true } } } as CU;
    expect(await undoImport(importId!)).toMatchObject({ ok: false });
    now.cu = w.admin;
  });
});

describe('FIN-13: opening balances', () => {
  it('saves only when debits and credits are equal, and shows in the trial balance', async () => {
    const at = new Map((await openingAccounts(w.admin)).map((a) => [a.code, a.id]));
    const entry = (code: string, debit: number, credit = 0) => ({ id: at.get(code)!, debit, credit });
    const income = (await openingAccounts(w.admin)).find((a) => a.group === 'Equity')!;
    expect(await refused(saveOpening(w.admin, [entry('1100', 5000)]))).toContain('differ by 5000');
    const r = await saveOpening(w.admin, [entry('1100', 5000), entry('2100', 0, 4000), { id: income.id, debit: 0, credit: 1000 }]);
    expect(r.changed).toBe(3);
    // Debtors match the one invoice left; creditors don't match the bill of 7,000.
    expect(r.warnings).toEqual([expect.stringContaining('Sundry Creditors')]);
    const tb = await ledgerMovements(w.admin, '2026-04-01', '2026-06-30');
    expect(tb.reduce((s, a) => s + a.opening, 0)).toBe(0);
    expect(tb.find((a) => a.code === '1100')!.opening).toBe(5000);
    expect(await refused(saveOpening({ ...w.admin, org: { ...w.admin.org, settings: { ...w.admin.org.settings, finance: { ...w.admin.org.settings?.finance, lockDates: { all: '2026-03-31' } } } } } as CU, [entry('1100', 1)]))).toContain('locked');
  });
});
