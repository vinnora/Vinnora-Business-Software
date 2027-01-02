/**
 * Moving over from other software: unpaid invoices and bills brought forward with their own numbers, and
 * the opening balance of every ledger account. The trial balance from the old software holds the totals;
 * the documents brought forward say who owes them, and are not posted again. Server-only.
 */
import { RecordError, saveRecord } from '@/lib/data/records';
import { inTransaction } from '@/lib/db';
import { ACCOUNT } from './chart';
import { serviceProduct } from './draft-invoice';
import { canManage } from './locks';
import { financeOf } from './settings';
import { listOpening } from './statements';
import { num, patchData, rawRecords, round2, str, type CU } from './system';

export const BRINGS_FORWARD = ['Invoice', 'VendorBill'];
const QUIET = { quiet: true, history: true, allowDuplicates: true } as const;

/** An unpaid invoice or bill of the old software, for what is still owed on it. */
export function bringForward(cu: CU, object: string, input: Record<string, unknown>, owed: number): Promise<{ id: string }> {
  if (!canManage(cu)) throw new RecordError('Only a finance manager can bring unpaid invoices and bills forward', 403);
  if (!str(input.name)) throw new RecordError('Please fix the highlighted fields', 400, { name: 'Its number in your earlier software is needed' });
  if (!(owed > 0)) throw new RecordError('Please fix the highlighted fields', 400, { owed: 'The amount still owed must be more than zero' });
  return inTransaction(async () => {
    if (object === 'VendorBill') {
      const { id } = await saveRecord(cu, object, null, { ...input, status: 'Draft', taxableAmount: round2(owed), gstAmount: null, reverseCharge: false, tdsSection: 'None', tdsRate: null }, QUIET);
      await patchData(cu.org.id, id, { isOpening: true });
      await saveRecord(cu, object, id, { status: 'Approved' }, QUIET);
      return { id };
    }
    const { id } = await saveRecord(cu, object, null, { ...input, status: 'Draft', invoiceType: 'Tax Invoice', reverseCharge: false, shippingCharges: null }, QUIET);
    await patchData(cu.org.id, id, { isOpening: true });
    await saveRecord(cu, 'InvoiceLine', null, { invoice: id, product: await serviceProduct(cu, 'Balance Brought Forward'), description: 'Balance brought forward', quantity: 1, unitPrice: round2(owed), gstRate: '0' }, QUIET);
    await saveRecord(cu, object, id, { status: 'Issued', roundToRupee: false }, QUIET);
    return { id };
  });
}

/** What the documents brought forward add up to, in rupees. */
export async function broughtForward(cu: CU): Promise<{ owedToUs: number; weOwe: number; documents: number }> {
  const [invoices, bills] = await Promise.all([listOpening(cu, 'Invoice'), listOpening(cu, 'VendorBill')]);
  const sum = (list: typeof invoices, field: string) => round2(list.reduce((s, r) => s + num(r.values[field]) * (num(r.values.exchangeRate) || 1), 0));
  return { owedToUs: sum(invoices, 'grandTotal'), weOwe: sum(bills, 'netPayable'), documents: invoices.length + bills.length };
}

export interface OpeningAccount {
  id: string;
  code: string;
  name: string;
  group: string;
  /** Debit positive, credit negative. */
  balance: number;
}

export async function openingAccounts(cu: CU): Promise<OpeningAccount[]> {
  return (await rawRecords(cu.org.id, 'LedgerAccount'))
    .map((a) => ({ id: a.id, code: str(a.data.code), name: a.name, group: str(a.data.accountGroup), balance: round2(num(a.data.openingBalance)) }))
    .sort((a, b) => (a.code || a.name).localeCompare(b.code || b.name, undefined, { numeric: true }));
}

/** Saves the whole opening trial balance, or none of it: debits and credits must be equal. */
export async function saveOpening(cu: CU, entries: { id: string; debit: number; credit: number }[]): Promise<{ changed: number; warnings: string[] }> {
  if (!canManage(cu)) throw new RecordError('Only a finance manager can enter opening balances', 403);
  const lock = financeOf(cu.org.settings).lockDates.all;
  if (lock) throw new RecordError(`The books are locked up to ${lock}, so opening balances can't change.`);
  const accounts = new Map((await openingAccounts(cu)).map((a) => [a.id, a]));
  const next = new Map<string, number>();
  for (const e of entries) {
    const a = accounts.get(e.id);
    if (!a) throw new RecordError('One of these accounts no longer exists. Refresh the page.');
    const [dr, cr] = [round2(num(e.debit)), round2(num(e.credit))];
    if (dr < 0 || cr < 0 || (dr > 0 && cr > 0)) throw new RecordError(`${a.name}: enter either a debit or a credit, without a minus sign.`);
    next.set(a.id, round2(dr - cr));
  }
  const after = [...accounts.values()].map((a) => ({ ...a, balance: next.get(a.id) ?? a.balance }));
  const dr = round2(after.reduce((s, a) => s + Math.max(0, a.balance), 0));
  const cr = round2(after.reduce((s, a) => s - Math.min(0, a.balance), 0));
  if (dr !== cr) throw new RecordError(`Debits (${dr}) and credits (${cr}) differ by ${round2(Math.abs(dr - cr))}. Nothing was saved.`);
  const changed = after.filter((a) => a.balance !== accounts.get(a.id)!.balance);
  await inTransaction(async () => {
    for (const a of changed) await saveRecord(cu, 'LedgerAccount', a.id, { openingBalance: a.balance || null }, { quiet: true, skipDuplicateCheck: true });
  });
  const bf = await broughtForward(cu);
  const at = (code: string) => after.find((a) => a.code === code)?.balance ?? 0;
  const warnings: string[] = [];
  if (at(ACCOUNT.debtors) !== bf.owedToUs) warnings.push(`Sundry Debtors opens at ${at(ACCOUNT.debtors)}, but the invoices brought forward add up to ${bf.owedToUs}.`);
  if (-at(ACCOUNT.creditors) !== bf.weOwe) warnings.push(`Sundry Creditors opens at ${round2(-at(ACCOUNT.creditors))}, but the bills brought forward add up to ${bf.weOwe}.`);
  return { changed: changed.length, warnings };
}
