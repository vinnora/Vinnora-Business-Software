/**
 * Finance rules inside every record save: lock dates and closed periods, customer credit limits and
 * exchange rates before the save; after it, journal postings, online payments recorded as payments,
 * bank statement matching, depreciation schedules and subscriptions. Server-only.
 */
import { attempt } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { calculatedValues, listAllRecords, RecordError, saveRecord } from '@/lib/data/records';
import { records } from '@/lib/db/schema';
import { formatINR, istDay } from '@/lib/india';
import { engineContext } from '@/lib/inventory/stock';
import { describeObject, type ObjectDef } from '@/lib/metadata/describe';
import { inBooks, isSample, issuedRules, POSTED_DOCS } from './issued';
import { canManage, lockedReason } from './locks';
import { postDocument, setLinesPosted } from './posting';
import { documentRules } from './rules';
import { financeOf } from './settings';
import { adminContext, isForeign, isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU } from './system';

/** The date that places each kind of record in the books. */
export const BOOK_DATE: Record<string, string> = {
  Invoice: 'invoiceDate',
  Payment: 'paymentDate',
  CreditNote: 'noteDate',
  VendorBill: 'billDate',
  VendorPayment: 'paymentDate',
  JournalEntry: 'entryDate',
  BankStatementLine: 'txnDate',
  DepreciationLine: 'depreciationDate',
  Expense: 'expenseDate',
  StockMove: 'moveDate',
};

/** Fields that may still change on a record in a locked period (status, notes, reminders…). */
const LOCK_FREE = new Set(['status', 'notes', 'ownerId', 'lastReminder', 'dunningLevel', 'noReminders', 'narration', 'description', 'billCopy', 'scanUrl', 'overCreditLimit', 'isReconciled', 'matchingNumber', 'suggestion']);

export async function lockCheck(cu: CU, obj: ObjectDef, next: Record<string, unknown>, before: Record<string, unknown> | null, errors: Record<string, string>) {
  const field = BOOK_DATE[obj.apiName];
  if (!field || !obj.byApi[field]) return;
  const ledger = POSTED_DOCS.includes(obj.apiName) || obj.apiName === 'JournalEntry';
  if (before) {
    const changed = Object.keys(next).some((k) => !LOCK_FREE.has(k) && JSON.stringify(next[k] ?? null) !== JSON.stringify(before[k] ?? null));
    // Cancelling or approving changes the books as much as a new amount does.
    const books = ledger && inBooks(obj.apiName, before) !== inBooks(obj.apiName, next);
    if (!changed && !books) return;
  }
  // A draft left in a locked month may be moved to an open one: it was never in the books.
  const wasIn = before && (!ledger || inBooks(obj.apiName, before));
  for (const d of new Set([str(next[field]), wasIn ? str(before[field]) : ''])) {
    const why = await lockedReason(cu, d);
    if (why) return void (errors[field] ||= why);
  }
}

/** Outstanding on the customer's issued invoices, plus open sales orders not yet invoiced. */
async function customerExposure(cu: CU, customerId: string, skipId: string | null) {
  const actor = (await adminContext(cu.org.id)) ?? cu;
  const filters = [
    { field: 'customer', operator: 'equals' as const, value: customerId },
    { field: 'status', operator: 'notEquals' as const, value: 'Draft' },
    { field: 'status', operator: 'notEquals' as const, value: 'Cancelled' },
  ];
  const inv = await listAllRecords(actor, 'Invoice', { filters }, 2000);
  let total = 0;
  for (const r of inv.records) if (r.id !== skipId) total += Math.max(0, num(r.values.balanceDue));
  return round2(total);
}

async function creditLimitCheck(cu: CU, obj: ObjectDef, id: string | null, next: Record<string, unknown>, before: Record<string, unknown> | null, errors: Record<string, string>) {
  const mode = financeOf(cu.org.settings).creditLimit;
  if (mode === 'off' || !obj.byApi.overCreditLimit || next.isOpening === true) return;
  const trigger = obj.apiName === 'SalesOrder' ? ['Confirmed'] : obj.apiName === 'Invoice' ? ['Issued'] : [];
  // A non-approver can't tick the override when limits block.
  if (mode === 'block' && next.overCreditLimit === true && before?.overCreditLimit !== true && !canManage(cu)) {
    errors.overCreditLimit ||= 'Only a finance manager can allow a sale over the credit limit.';
    return;
  }
  if (!trigger.includes(str(next.status)) || str(before?.status) === str(next.status) || next.overCreditLimit === true) return;
  if (!isId(next.customer)) return;
  const customer = await rawRecord(cu.org.id, 'Customer', next.customer);
  const limit = num(customer?.data.creditLimit);
  if (!customer || limit <= 0) return;
  const own = id ? num((await calculatedValues(cu, obj, id, next)).grandTotal) : 0;
  const exposure = (await customerExposure(cu, customer.id, obj.apiName === 'Invoice' ? id : null)) + own;
  if (exposure <= limit) return;
  const msg = `${customer.name} would owe ${formatINR(exposure)}, over their credit limit of ${formatINR(limit)}.`;
  errors.status ||=
    mode === 'block' ? `${msg} A finance manager can tick "Allow Over Credit Limit" to go ahead.` : `${msg} Tick "Allow Over Credit Limit" to go ahead anyway.`;
}

/** What a payment or note settles. */
const SETTLES: Record<string, [field: string, object: string][]> = {
  Payment: [['invoice', 'Invoice']],
  VendorPayment: [['vendorBill', 'VendorBill']],
  CreditNote: [['invoice', 'Invoice'], ['vendorBill', 'VendorBill']],
};

/** A payment or note is in the currency of the invoice or bill it is for; a note also keeps its rate. */
async function documentCurrency(cu: CU, obj: ObjectDef, next: Record<string, unknown>, before: Record<string, unknown> | null, errors: Record<string, string>) {
  if (!SETTLES[obj.apiName] || !obj.byApi.currency) return;
  const [field, object] = SETTLES[obj.apiName].find(([f]) => isId(next[f])) ?? [];
  if (!field || (before && before[field] === next[field] && before.currency === next.currency)) return;
  const doc = await rawRecord(cu.org.id, object!, next[field]);
  if (!doc) return;
  const foreign = async (id: unknown) => {
    const c = await rawRecord(cu.org.id, 'Currency', id);
    return c && str(c.data.code) !== 'INR' ? c.id : null;
  };
  const [theirs, ours] = [await foreign(doc.data.currency), await foreign(next.currency)];
  if (theirs === ours) return;
  if (theirs && !next.currency && !(before && inBooks(obj.apiName, before))) {
    next.currency = theirs;
    if (obj.apiName === 'CreditNote' && !num(next.exchangeRate)) next.exchangeRate = num(doc.data.exchangeRate) || undefined;
    return;
  }
  errors[before && inBooks(obj.apiName, before) ? field : 'currency'] ||= `${doc.name} is in ${theirs ? 'another currency' : 'rupees'}. Use the same currency here.`;
}

async function exchangeRateDefault(cu: CU, obj: ObjectDef, next: Record<string, unknown>, before: Record<string, unknown> | null) {
  if (!obj.byApi.exchangeRate || !obj.byApi.currency) return;
  if (!isId(next.currency)) {
    if (before?.currency && !next.currency) next.exchangeRate = null;
    return;
  }
  // Keep a rate typed in (on a new record, or with the currency unchanged); a new currency takes its rate.
  if (next.exchangeRate && (!before || next.currency === before.currency)) return;
  const c = await rawRecord(cu.org.id, 'Currency', next.currency);
  if (c && num(c.data.rateToInr) > 0) next.exchangeRate = num(c.data.rateToInr);
}

export async function financeBeforeSave(
  cu: CU,
  obj: ObjectDef,
  id: string | null,
  next: Record<string, unknown>,
  isNew: boolean,
  errors: Record<string, string>,
  before: Record<string, unknown> | null,
) {
  await lockCheck(cu, obj, next, before, errors);
  const fixed = engineContext().sample ? null : await issuedRules(cu, obj, id, next, before, errors);
  await documentCurrency(cu, obj, next, before, errors);
  await exchangeRateDefault(cu, obj, next, before);
  await documentRules(cu, obj, id, next, isNew, errors, before);
  if (obj.apiName === 'SalesOrder' || obj.apiName === 'Invoice') await creditLimitCheck(cu, obj, id, next, before, errors);
  if (obj.apiName === 'Subscription' && !next.nextInvoiceDate && next.startDate) next.nextInvoiceDate = next.startDate;
  if (obj.apiName === 'CreditNote' && isNew && isId(next.invoice) && !next.customer) {
    const inv = await rawRecord(cu.org.id, 'Invoice', next.invoice);
    if (inv) next.customer = inv.data.customer;
  }
  if (obj.apiName === 'VendorPayment' && isNew && isId(next.vendorBill) && !next.vendor) {
    const bill = await rawRecord(cu.org.id, 'VendorBill', next.vendorBill);
    if (bill) next.vendor = bill.data.vendor;
  }
  if (fixed) for (const [k, v] of Object.entries(fixed)) if (!errors[k]) next[k] = v;
}

/* ------------------------------------------------------------------ */
/* After the save                                                      */
/* ------------------------------------------------------------------ */

/** The day in India a payment was made: one at 1 a.m. is still the evening before in UTC. */
const paidOn = (at: unknown) => istDay(Number.isNaN(Date.parse(str(at))) ? new Date() : new Date(str(at)));

/** A successful online payment becomes a payment on the invoice. */
async function recordOnlinePayment(cu: CU, id: string, v: Record<string, unknown>) {
  if (v.status !== 'Success' || isId(v.payment)) return;
  const inv = await rawRecord(cu.org.id, 'Invoice', v.invoice);
  const customer = isId(v.customer) ? v.customer : inv?.data.customer;
  if (!isId(customer)) return;
  // Money online arrives in rupees, and this invoice is not in rupees: a person decides how much of it is paid.
  if (inv && isForeign(inv.data)) return void (await patchData(cu.org.id, id, { errorMessage: `${inv.name} is in another currency. Record the payment on it yourself.` }));
  const actor = (await adminContext(cu.org.id)) ?? cu;
  const { id: paymentId } = await saveRecord(actor, 'Payment', null, {
    customer,
    invoice: inv?.id,
    paymentDate: paidOn(v.paidAt),
    amount: num(v.amount),
    mode: v.method === 'UPI' ? 'UPI' : 'Payment Gateway',
    reference: str(v.utr) || str(v.transactionId) || str(v.name),
    status: 'Received',
    notes: `Paid online${str(v.upiApp) ? ` with ${str(v.upiApp)}` : ''} (${str(v.name)}).`,
  });
  await patchData(cu.org.id, id, { payment: paymentId, customer });
}

const words = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ');

/**
 * Smart matching for a statement line: an open invoice (money in) or vendor bill (money out) whose
 * number appears in the description or reference, else one for the same amount, else a partial
 * payment of the party's oldest open document.
 */
async function suggestMatch(cu: CU, id: string, v: Record<string, unknown>) {
  if (v.status !== 'Unreconciled' || isId(v.invoice) || isId(v.vendorBill) || isId(v.bankDeposit)) return;
  const inAmt = num(v.deposit);
  const outAmt = num(v.withdrawal);
  if (!inAmt && !outAmt) return;
  const actor = (await adminContext(cu.org.id)) ?? cu;
  const isIn = inAmt > 0;
  const amount = isIn ? inAmt : outAmt;
  // Several cheques paid in on one slip arrive as one line: match a deposit of the same total.
  if (isIn && !isId(v.bankDeposit)) {
    const deposits = (await listAllRecords(actor, 'Deposit', { filters: [{ field: 'status', operator: 'equals', value: 'Deposited' }] }, 500)).records;
    const text = ` ${words(`${str(v.description)} ${str(v.reference)}`)} `;
    const dep =
      deposits.find((d) => str(d.values.slipNumber) && text.includes(` ${words(str(d.values.slipNumber)).trim()} `) && Math.abs(num(d.values.total) - amount) < 0.5) ??
      deposits.find((d) => Math.abs(num(d.values.total) - amount) < 0.5);
    if (dep) {
      await patchData(cu.org.id, id, {
        bankDeposit: dep.id,
        suggestion: `Deposit ${str(dep.values.name)} · ${num(dep.values.paymentCount)} payments · ${formatINR(num(dep.values.total))}`,
        status: 'Suggested',
      });
      return;
    }
  }
  const object = isIn ? 'Invoice' : 'VendorBill';
  const party = isIn ? 'customer' : 'vendor';
  const open = (await listAllRecords(actor, object, { filters: [{ field: 'status', operator: 'notEquals', value: 'Cancelled' }, { field: 'status', operator: 'notEquals', value: 'Draft' }] }, 3000)).records.filter(
    // The statement is in rupees: an invoice for $1,000 is not a match for ₹1,000.
    (r) => num(r.values.balanceDue) > 0.5 && !isForeign(r.values),
  );
  if (!open.length) return;
  const text = ` ${words(`${str(v.description)} ${str(v.reference)} ${str(v.partnerName)}`)} `;
  const byNumber = open.find((r) => str(r.values.name) && text.includes(` ${words(str(r.values.name)).trim()} `)) ?? open.find((r) => str(r.values.vendorInvoiceNo) && text.includes(` ${words(str(r.values.vendorInvoiceNo)).trim()} `));
  const byAmount = open.filter((r) => Math.abs(num(r.values.balanceDue) - amount) < 0.5);
  const byParty = isId(v[party])
    ? open.filter((r) => r.values[party] === v[party]).sort((a, b) => str(a.values.dueDate).localeCompare(str(b.values.dueDate)))
    : open.filter((r) => str(r.refNames[party]) && text.includes(` ${words(str(r.refNames[party])).trim()} `));
  const pick = byNumber ?? (byAmount.length === 1 ? byAmount[0] : byAmount.find((r) => byParty.includes(r))) ?? byParty[0];
  if (!pick) return;
  const balance = num(pick.values.balanceDue);
  const kind = Math.abs(balance - amount) < 0.5 ? 'full' : amount < balance ? `partial, ${formatINR(balance - amount)} will remain` : `${formatINR(amount - balance)} more than due`;
  await patchData(cu.org.id, id, {
    [object === 'Invoice' ? 'invoice' : 'vendorBill']: pick.id,
    [party]: pick.values[party],
    suggestion: `${str(pick.values.name)} · ${str(pick.refNames[party])} · due ${formatINR(balance)} (${kind})`,
    status: 'Suggested',
  });
}

/** A reconciled statement line records the payment it is evidence of. */
async function reconcileLine(cu: CU, id: string, v: Record<string, unknown>) {
  if (v.status !== 'Reconciled' || isId(v.payment) || isId(v.vendorPayment)) return;
  const actor = (await adminContext(cu.org.id)) ?? cu;
  const stmt = await rawRecord(cu.org.id, 'BankStatement', v.statement);
  const journal = stmt?.data.journal;
  if (isId(v.bankDeposit)) {
    const dep = await rawRecord(cu.org.id, 'Deposit', v.bankDeposit);
    if (dep && dep.data.status !== 'Reconciled') await saveRecord(actor, 'Deposit', dep.id, { status: 'Reconciled', journal: dep.data.journal || (isId(journal) ? journal : undefined) }, { quiet: true, skipDuplicateCheck: true });
    return;
  }
  const reference = str(v.reference) || str(v.description).slice(0, 60) || str(v.name);
  const doc = (await rawRecord(cu.org.id, 'Invoice', v.invoice)) ?? (await rawRecord(cu.org.id, 'VendorBill', v.vendorBill));
  if (doc && isForeign(doc.data)) {
    const say = `${doc.name} is in another currency. Record its payment with the exchange rate first, then reconcile this line against the payment.`;
    throw new RecordError(say, 400, { [doc.data.vendor ? 'vendorBill' : 'invoice']: say });
  }
  if (num(v.deposit) > 0 && isId(v.invoice)) {
    const inv = await rawRecord(cu.org.id, 'Invoice', v.invoice);
    const { id: pid } = await saveRecord(actor, 'Payment', null, {
      customer: v.customer || inv?.data.customer,
      invoice: v.invoice,
      paymentDate: str(v.txnDate) || isoDay(),
      amount: num(v.deposit),
      mode: stmt?.data.statementType === 'Cash Register' ? 'Cash' : 'NEFT / RTGS',
      reference,
      status: 'Cleared',
      journal: isId(journal) ? journal : undefined,
      notes: `Reconciled from ${str(stmt?.name) || 'a bank statement'}.`,
    });
    await patchData(cu.org.id, id, { payment: pid });
  } else if (num(v.withdrawal) > 0 && isId(v.vendorBill)) {
    const bill = await rawRecord(cu.org.id, 'VendorBill', v.vendorBill);
    const { id: vp } = await saveRecord(actor, 'VendorPayment', null, {
      vendor: v.vendor || bill?.data.vendor,
      vendorBill: v.vendorBill,
      paymentDate: str(v.txnDate) || isoDay(),
      amount: num(v.withdrawal),
      mode: stmt?.data.statementType === 'Cash Register' ? 'Cash' : 'NEFT / RTGS',
      status: 'Cleared',
      reference,
      journal: isId(journal) ? journal : undefined,
    });
    await patchData(cu.org.id, id, { vendorPayment: vp });
  }
}

const addMonths = (day: string, m: number) => {
  const [y, mo, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, mo - 1 + m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, mo - 1 + m, Math.min(d, last))).toISOString().slice(0, 10);
};
export { addMonths };

/**
 * The next date of something billed every few months. Started on the 31st, it falls on 28 February and
 * then on 31 March again; a date someone moved on purpose keeps its own day.
 */
export function nextCycle(start: string, last: string, months: number): string {
  const day = Number(start.slice(8, 10));
  const end = (d: string) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();
  const next = addMonths(last, months);
  if (!day || Number(last.slice(8, 10)) !== Math.min(day, end(last))) return next;
  return `${next.slice(0, 8)}${String(Math.min(day, end(next))).padStart(2, '0')}`;
}

/** Depreciation lines for an asset put into use: straight line or written down value. */
export async function buildDepreciation(cu: CU, assetId: string, v: Record<string, unknown>) {
  if (v.status !== 'Running') return 0;
  if ((await rawRecords(cu.org.id, 'DepreciationLine', sql`${records.data}->>'asset' = ${assetId}`, 1)).length) return 0;
  const cost = num(v.cost);
  const salvage = num(v.salvageValue);
  const life = Math.max(1, Math.round(num(v.usefulLifeMonths)));
  const step = v.frequency === 'Year' ? 12 : v.frequency === 'Quarter' ? 3 : 1;
  const start = str(v.firstDepreciationDate) || str(v.acquisitionDate);
  if (!(cost > salvage) || !start) return 0;
  const periods = Math.ceil(life / step);
  const wdv = String(v.method).startsWith('Written');
  const rate = wdv ? (num(v.wdvRate) || 15) / 100 : 0;
  const actor = (await adminContext(cu.org.id)) ?? cu;
  let book = cost;
  let acc = 0;
  for (let i = 0; i < periods; i++) {
    const remainingDepreciable = round2(book - salvage);
    if (remainingDepreciable <= 0) break;
    let amount = wdv ? round2(book * rate * (step / 12)) : round2((cost - salvage) / periods);
    if (i === periods - 1 || amount > remainingDepreciable) amount = remainingDepreciable;
    book = round2(book - amount);
    acc = round2(acc + amount);
    // Period end dates: the end of each month / quarter / year from the start.
    const end = addMonths(start, (i + 1) * step);
    const day = new Date(Date.parse(`${end}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    await saveRecord(actor, 'DepreciationLine', null, { asset: assetId, depreciationDate: day, amount, accumulated: acc, remaining: book, isPosted: false }, { quiet: true, skipDuplicateCheck: true });
  }
  return periods;
}

/** Payments in a deposit paid into the bank are cleared, into the deposit's bank journal. */
async function depositPayments(cu: CU, id: string, v: Record<string, unknown>) {
  if (v.status !== 'Deposited' && v.status !== 'Reconciled') return;
  const payments = await rawRecords(cu.org.id, 'Payment', sql`${records.data}->>'deposit' = ${id}`);
  for (const p of payments) {
    const patch: Record<string, unknown> = {};
    if (p.data.status === 'Received') patch.status = 'Cleared';
    if (isId(v.journal) && p.data.journal !== v.journal) patch.journal = v.journal;
    if (Object.keys(patch).length) await patchData(cu.org.id, p.id, patch);
  }
}

/* ------------------------------------------------------------------ */
/* Intercompany                                                        */
/* ------------------------------------------------------------------ */

/** The group company a customer stands for, and the company selling to it (the document's own company, else the parent). */
async function intercompanyParties(cu: CU, customerId: unknown, sellerId: unknown) {
  if (!isId(customerId)) return null;
  const [buyer] = await rawRecords(cu.org.id, 'Company', sql`${records.data}->>'asCustomer' = ${customerId}`, 1);
  if (!buyer || buyer.data.mirrorDocuments === false) return null;
  const seller = isId(sellerId)
    ? await rawRecord(cu.org.id, 'Company', sellerId)
    : ((await rawRecords(cu.org.id, 'Company', sql`coalesce(${records.data}->>'parentCompany', '') = ''`, 5)).find((c) => c.id !== buyer.id) ?? null);
  if (!seller || seller.id === buyer.id || !isId(seller.data.asVendor)) return null;
  return { buyer, seller, vendor: seller.data.asVendor as string };
}

/** An invoice issued to a group company becomes a draft vendor bill in that company's books. */
async function mirrorInvoice(cu: CU, id: string, v: Record<string, unknown>) {
  if (v.status !== 'Issued') return;
  if ((await rawRecords(cu.org.id, 'VendorBill', sql`${records.data}->>'intercompanyInvoice' = ${id}`, 1)).length) return;
  const p = await intercompanyParties(cu, v.customer, v.company);
  if (!p) return;
  const obj = await describeObject(cu.org.id, 'Invoice');
  if (!obj) return;
  const c = await calculatedValues(cu, obj, id, v);
  const actor = (await adminContext(cu.org.id)) ?? cu;
  await saveRecord(
    actor,
    'VendorBill',
    null,
    {
      vendor: p.vendor,
      company: p.buyer.id,
      vendorInvoiceNo: str(v.name),
      billDate: str(v.invoiceDate) || isoDay(),
      dueDate: str(v.dueDate) || undefined,
      taxableAmount: round2(num(c.subtotal) + num(c.shippingCharges)),
      gstAmount: round2(num(c.totalTax) + num(c.freightTax)),
      currency: isId(v.currency) ? v.currency : undefined,
      exchangeRate: num(v.exchangeRate) || undefined,
      status: 'Draft',
      intercompanyInvoice: id,
      notes: `Mirrors invoice ${str(v.name)} from ${p.seller.name}.`,
    },
    { quiet: true, skipDuplicateCheck: true },
  );
}

/** A sales order confirmed for a group company becomes a purchase order in that company's books. */
async function mirrorSalesOrder(cu: CU, id: string, v: Record<string, unknown>) {
  if (v.status !== 'Confirmed' || isId(v.intercompanyOrder)) return;
  if ((await rawRecords(cu.org.id, 'PurchaseOrder', sql`${records.data}->>'intercompanyOrder' = ${id}`, 1)).length) return;
  const p = await intercompanyParties(cu, v.customer, v.company);
  if (!p) return;
  const actor = (await adminContext(cu.org.id)) ?? cu;
  const { id: po } = await saveRecord(
    actor,
    'PurchaseOrder',
    null,
    { vendor: p.vendor, company: p.buyer.id, orderDate: str(v.orderDate) || isoDay(), expectedDate: str(v.expectedDelivery) || undefined, status: 'Confirmed', intercompanyOrder: id, terms: `Mirrors sales order ${str(v.name)} from ${p.seller.name}.` },
    { quiet: true, skipDuplicateCheck: true },
  );
  for (const l of await rawRecords(cu.org.id, 'SalesOrderLine', sql`${records.data}->>'salesOrder' = ${id}`)) {
    const d = l.data;
    await saveRecord(
      actor,
      'PurchaseOrderLine',
      null,
      { purchaseOrder: po, product: d.product, hsnCode: d.hsnCode, quantity: d.quantity, unit: d.unit, unitPrice: d.unitPrice, discount: d.discount, gstRate: d.gstRate, description: d.description },
      { quiet: true, skipDuplicateCheck: true },
    );
  }
}

/** A re-fetch request on a bank connection: there is no live bank feed provider configured yet. */
async function bankResync(cu: CU, id: string, v: Record<string, unknown>) {
  if (v.resyncRequested !== true) return;
  await patchData(cu.org.id, id, {
    resyncRequested: false,
    lastError: `Re-fetch ${str(v.syncFrom) || '…'} to ${str(v.syncTo) || 'today'} needs a bank feed provider (Account Aggregator). Until one is connected, import the statement file from the Bank Statements list.`,
  });
}

/** What follows in the books. An error here undoes the save; only extras that a person can redo are attempted. */
export async function financeAfterSave(cu: CU, obj: ObjectDef, id: string, saved: Record<string, unknown>) {
  await postDocument(cu, obj.apiName, id, saved);
  switch (obj.apiName) {
    case 'JournalEntry':
      // Posted by hand: its lines count from now on, and stop counting when it is cancelled.
      if (!isSample(cu, id) && (saved.status === 'Posted' || saved.status === 'Cancelled')) await setLinesPosted(cu.org.id, id, saved.status === 'Posted');
      return;
    case 'OnlinePayment':
      // The money has arrived: the gateway's message is kept even when it can't be booked yet.
      return void (await attempt('[finance] online payment', () => recordOnlinePayment(cu, id, saved)));
    case 'BankStatementLine':
      await attempt('[finance] match suggestion', () => suggestMatch(cu, id, saved));
      return await reconcileLine(cu, id, saved);
    case 'Asset':
      await buildDepreciation(cu, id, saved);
      return;
    case 'BankConnection':
      return await bankResync(cu, id, saved);
    case 'Deposit':
      return await depositPayments(cu, id, saved);
    case 'Invoice':
      return void (await attempt('[finance] intercompany invoice', () => mirrorInvoice(cu, id, saved)));
    case 'SalesOrder':
      return void (await attempt('[finance] intercompany order', () => mirrorSalesOrder(cu, id, saved)));
  }
}

/** Loaded lazily by callers that only need the object definition for a calculation. */
export async function invoiceValues(cu: CU, id: string) {
  const inv = await rawRecord(cu.org.id, 'Invoice', id);
  const obj = await describeObject(cu.org.id, 'Invoice');
  if (!inv || !obj) return null;
  return { record: inv, values: await calculatedValues(cu, obj, inv.id, { ...inv.data, name: inv.name, ownerId: inv.ownerId }) };
}
