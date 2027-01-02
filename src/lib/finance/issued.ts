/**
 * Documents that are in the books: which ones they are, what may no longer change on them, and that they
 * are cancelled or credited instead of deleted. Used by every save (financeBeforeSave) and every delete
 * (deleteRecord, record merges). Server-only.
 */
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import type { ObjectDef } from '@/lib/metadata/describe';
import { lockedReason } from './locks';
import { num, rawRecord, rawRecords, str, type CU, type RawRecord } from './system';

type Values = Record<string, unknown>;

/** Whether a document in this state should have a journal entry, should lose it, or neither. */
export function postingState(object: string, v: Values): 'post' | 'unpost' | null {
  const s = str(v.status);
  switch (object) {
    case 'Invoice':
      if (v.invoiceType === 'Proforma') return null;
      return s === 'Cancelled' ? 'unpost' : s && s !== 'Draft' ? 'post' : null;
    case 'Payment':
      return s === 'Bounced' || s === 'Refunded' || s === 'Cancelled' ? 'unpost' : 'post';
    case 'VendorBill':
      // On Hold keeps what it had: a bill held after approval is still owed.
      return s === 'Cancelled' || s === 'Draft' || !s ? 'unpost' : ['Approved', 'Partly Paid', 'Paid'].includes(s) ? 'post' : null;
    case 'VendorPayment':
      return ['Paid', 'Cleared'].includes(s) ? 'post' : 'unpost';
    case 'CreditNote':
      return s === 'Cancelled' ? 'unpost' : s === 'Issued' || s === 'Refunded' ? 'post' : null;
    case 'ExpenseClaim':
      return s === 'Approved' || s === 'Reimbursed' ? 'post' : 'unpost';
  }
  return null;
}

export const POSTED_DOCS = ['Invoice', 'Payment', 'VendorBill', 'VendorPayment', 'CreditNote', 'ExpenseClaim'];

/** In the books, going by its own values. */
export const inBooks = (object: string, v: Values | null | undefined) =>
  Boolean(v) && (object === 'JournalEntry' ? str(v!.status) === 'Posted' : postingState(object, v!) === 'post');

/** What decides a document's ledger entry and its tax: fixed once it is in the books. */
const LOCKED: Record<string, string[]> = {
  Invoice: ['customer', 'invoiceDate', 'invoiceType', 'placeOfSupply', 'customerGstin', 'reverseCharge', 'shippingCharges', 'currency', 'exchangeRate', 'roundToRupee', 'fiscalPosition', 'company', 'igstOnly', 'freightTaxed'],
  Payment: ['customer', 'paymentDate', 'amount', 'tdsDeducted', 'mode', 'journal', 'currency', 'exchangeRate'],
  VendorBill: ['vendor', 'vendorInvoiceNo', 'billDate', 'taxableAmount', 'gstAmount', 'itcEligible', 'reverseCharge', 'tdsSection', 'tdsRate', 'currency', 'exchangeRate', 'expenseLedger', 'company'],
  VendorPayment: ['vendor', 'paymentDate', 'amount', 'mode', 'journal', 'currency', 'exchangeRate'],
  CreditNote: ['noteType', 'customer', 'invoice', 'vendor', 'vendorBill', 'noteDate', 'taxableAmount', 'gstAmount', 'currency', 'exchangeRate'],
  ExpenseClaim: ['employee', 'approvedOn'],
  JournalEntry: ['entryDate', 'journal', 'source'],
};

/** Lines that belong to a document: the parent object, the link to it, and what is fixed on a line. */
const LINES: Record<string, { parent: string; field: string; locked: string[] }> = {
  InvoiceLine: { parent: 'Invoice', field: 'invoice', locked: ['invoice', 'product', 'hsnCode', 'quantity', 'unit', 'unitPrice', 'discount', 'gstRate'] },
  JournalLine: { parent: 'JournalEntry', field: 'journalEntry', locked: ['journalEntry', 'account', 'debit', 'credit', 'customer', 'vendor', 'isPosted'] },
  Expense: { parent: 'ExpenseClaim', field: 'claim', locked: ['claim', 'amount', 'gstAmount', 'vendorGstin', 'category', 'paidBy'] },
};

/** Records in the books that have no state of their own: their date alone decides whether they may still go. */
const DATED: Record<string, string> = { Expense: 'expenseDate', BankStatementLine: 'txnDate', DepreciationLine: 'depreciationDate' };

/** How to put right a document that can't be edited or deleted. */
const INSTEAD: Record<string, string> = {
  Invoice: 'Cancel it, or issue a credit note',
  Payment: 'Set its status to Cancelled, Bounced or Refunded, and record the right one',
  VendorBill: 'Cancel it, or set it back to Draft to correct it',
  VendorPayment: 'Cancel it and record the right one',
  CreditNote: 'Cancel it and issue the right one',
  ExpenseClaim: 'Set it back to Draft to correct it',
  JournalEntry: 'Cancel it and post the right one',
};

// An unticked box, an empty text and a missing value are all "nothing".
const plain = (v: unknown) => JSON.stringify(v === undefined || v === '' || v === false ? null : v);
const differs = (a: unknown, b: unknown) => plain(a) !== plain(b);

export const isSample = (cu: CU, id: string | null) => Boolean(id && cu.org.settings?.sampleData?.ids?.includes(id));

/** A journal entry that counts in the ledgers and was made for this record. */
async function liveEntry(orgId: string, id: string) {
  const [e] = await rawRecords(orgId, 'JournalEntry', sql`${records.data}->>'source' like ${`%:${id}%`} and ${records.data}->>'status' = 'Posted'`, 1);
  return e ?? null;
}

/** Whether the document's figures are fixed as it is stored now. */
export async function isLocked(cu: CU, object: string, id: string, v: Values) {
  if (inBooks(object, v)) return true;
  return object === 'VendorBill' && str(v.status) === 'On Hold' && Boolean(await liveEntry(cu.org.id, id));
}

async function lineCount(orgId: string, line: string, field: string, parentId: string | null) {
  if (!parentId) return 0;
  return (await rawRecords(orgId, line, sql`${records.data}->>${field} = ${parentId}`, 2000)).length;
}

/**
 * Refuses changes to what is in the books. Returns the values to put back after the other rules have
 * filled in their defaults, so none of them can alter an issued document either.
 */
export async function issuedRules(cu: CU, obj: ObjectDef, id: string | null, next: Values, before: Values | null, errors: Record<string, string>): Promise<Values | null> {
  const api = obj.apiName;
  const line = LINES[api];
  if (line) {
    for (const pid of new Set([next[line.field], before?.[line.field]])) {
      const parent = await rawRecord(cu.org.id, line.parent, pid);
      if (!parent || isSample(cu, parent.id) || !inBooks(line.parent, parent.data)) continue;
      const changed = before ? line.locked.find((k) => differs(next[k], before[k])) : line.field;
      if (changed) errors[obj.byApi[changed] ? changed : line.field] ||= `${parent.name} is already in the books, so its lines can't be added or changed. ${INSTEAD[line.parent]}.`;
      return null;
    }
    return null;
  }
  const fields = LOCKED[api];
  if (!fields || isSample(cu, id)) return null;
  const was = str(before?.status);
  const now = str(next.status);

  // A number given to a customer stays used: an issued invoice or note ends as Cancelled.
  if ((api === 'Invoice' || api === 'CreditNote') && before && before.invoiceType !== 'Proforma' && was !== now) {
    const numbered = !str(before.name).startsWith('Draft-');
    if (inBooks(api, before) && now === 'Draft') errors.status ||= `An issued ${obj.label.toLowerCase()} can't go back to draft. ${INSTEAD[api]}.`;
    if (was === 'Cancelled' && numbered) errors.status ||= `A cancelled ${obj.label.toLowerCase()} stays cancelled. Make a new one.`;
  }
  if (api === 'JournalEntry' && before && was !== now) {
    if (was === 'Posted' && str(before.source)) errors.status ||= 'This entry was posted for a document. Cancel the document and the entry goes with it.';
    else if (was === 'Posted' && now === 'Draft') errors.status ||= "A posted entry can't go back to draft. Cancel it and post the right one.";
    else if (was === 'Cancelled') errors.status ||= 'A cancelled entry stays cancelled. Make a new one.';
  }

  // Going into the books with nothing on it would use up a number and post nothing.
  if (inBooks(api, next) && !inBooks(api, before)) {
    if (api === 'Invoice' && !(await lineCount(cu.org.id, 'InvoiceLine', 'invoice', id))) errors.status ||= 'Save the invoice as a draft, add its lines, then issue it.';
    if (api === 'JournalEntry') {
      const lines = id ? await rawRecords(cu.org.id, 'JournalLine', sql`${records.data}->>'journalEntry' = ${id}`, 5000) : [];
      const sum = (k: string) => Math.round(lines.reduce((s, l) => s + (Number(l.data[k]) || 0) * 100, 0));
      if (!lines.length) errors.status ||= 'Save the entry as a draft, add its debit and credit lines, then post it.';
      else if (lines.some((l) => num(l.data.debit) < 0 || num(l.data.credit) < 0 || num(l.data.debit) > 0 === num(l.data.credit) > 0)) errors.status ||= 'Each line needs either a debit or a credit, and neither can be negative.';
      else if (sum('debit') !== sum('credit') || sum('debit') === 0) errors.status ||= `Debits (${sum('debit') / 100}) and credits (${sum('credit') / 100}) must be equal before the entry is posted.`;
    }
  }

  if (!before || !id || !(await isLocked(cu, api, id, before))) return null;
  // Set back to draft to be corrected: its entry is cancelled, and a new one is posted at approval.
  if (!inBooks(api, next) && now === 'Draft') return null;
  for (const k of fields) {
    if (!obj.byApi[k] || !differs(next[k], before[k])) continue;
    errors[k] ||= `${obj.byApi[k].label} can't change: ${str(before.name) || 'this record'} is already in the books. ${INSTEAD[api]}.`;
  }
  return Object.fromEntries(fields.filter((k) => obj.byApi[k]).map((k) => [k, before[k]]));
}

/** Payments and notes recorded on a document brought forward. */
async function settledBy(orgId: string, object: string, id: string): Promise<string[]> {
  const field = object === 'Invoice' ? 'invoice' : 'vendorBill';
  const out: string[] = [];
  for (const o of [object === 'Invoice' ? 'Payment' : 'VendorPayment', 'CreditNote']) out.push(...(await rawRecords(orgId, o, sql`${records.data}->>${field} = ${id}`, 10)).map((r) => r.name));
  return out;
}

/** Why a record can't be deleted, or null when it can. */
export async function deleteRefusal(cu: CU, object: string, r: RawRecord): Promise<string | null> {
  if (isSample(cu, r.id)) return null;
  const s = str(r.data.status);
  const line = LINES[object];
  if (line) {
    const parent = await rawRecord(cu.org.id, line.parent, r.data[line.field]);
    if (parent && !isSample(cu, parent.id) && inBooks(line.parent, parent.data)) return `${parent.name} is already in the books, so its lines can't be deleted. ${INSTEAD[line.parent]}.`;
  }
  // Brought forward from earlier software: nothing was posted for it, so a wrong one can simply go.
  if (r.data.isOpening === true && (object === 'Invoice' || object === 'VendorBill')) {
    const used = await settledBy(cu.org.id, object, r.id);
    return used.length ? `${r.name} has ${used.join(', ')} recorded against it, so it can't be deleted.` : null;
  }
  if (await isLocked(cu, object, r.id, r.data)) return `${r.name} is already in the books and can't be deleted. ${INSTEAD[object]}.`;
  if ((object === 'Invoice' || object === 'CreditNote') && s === 'Cancelled' && r.data.invoiceType !== 'Proforma' && !r.name.startsWith('Draft-')) return `${r.name} used up a number, so it stays on record as cancelled.`;
  if (object === 'JournalEntry' && str(r.data.source)) return `${r.name} was posted for a document and is kept with it.`;
  const late = DATED[object] ? await lockedReason(cu, str(r.data[DATED[object]])) : null;
  if (late) return `${r.name} can't be deleted. ${late}`;
  if ((object === 'PayrollRun' || object === 'Payslip') && ['Approved', 'Paid', 'On Hold'].includes(s)) return `${r.name} is ${s.toLowerCase()} and can't be deleted.`;
  if (object === 'StockMove' && s === 'Done') return `${r.name} is done and can't be deleted. Cancel it, or record the opposite movement.`;
  const entry = await liveEntry(cu.org.id, r.id);
  return entry ? `${r.name} has a journal entry (${entry.name}) in the books and can't be deleted.` : null;
}
