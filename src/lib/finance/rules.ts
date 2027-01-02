/**
 * Rules applied before an invoice, bill or expense is saved: payment terms and due dates, the automatic
 * fiscal position (same state, other state, export, SEZ), rounding, the 3-way match of a vendor bill
 * against its purchase order and goods receipts, and expense claim defaults. Server-only.
 */
import { sql } from 'drizzle-orm';
import { hasSystemPermission } from '@/lib/auth/current';
import { records } from '@/lib/db/schema';
import { formatINR, STATES } from '@/lib/india';
import type { ObjectDef } from '@/lib/metadata/describe';
import { engineContext } from '@/lib/inventory/stock';
import { inBooks, isSample } from './issued';
import { financeOf } from './settings';
import { isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU } from './system';

const where = (field: string, value: string) => sql`${records.data}->>${field} = ${value}`;

/* ------------------------------------------------------------------ */
/* Payment terms                                                       */
/* ------------------------------------------------------------------ */

/** The due date for a document dated `day` under a payment term. */
export function dueDateFor(day: string, term: { days?: unknown; endOfMonth?: unknown }) {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  if (term.endOfMonth === true) d.setUTCDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate());
  d.setUTCDate(d.getUTCDate() + Math.max(0, Math.round(num(term.days))));
  return d.toISOString().slice(0, 10);
}

async function paymentTermDefaults(cu: CU, obj: ObjectDef, next: Record<string, unknown>, before: Record<string, unknown> | null) {
  const party = obj.apiName === 'Invoice' ? 'customer' : 'vendor';
  const dateField = obj.apiName === 'Invoice' ? 'invoiceDate' : 'billDate';
  if (!obj.byApi.paymentTerm) return;
  const partyChanged = !before || before[party] !== next[party];
  let partyRow = null;
  if (!isId(next.paymentTerm) && partyChanged && isId(next[party])) {
    partyRow = await rawRecord(cu.org.id, party === 'customer' ? 'Customer' : 'Vendor', next[party]);
    if (isId(partyRow?.data.paymentTerm)) next.paymentTerm = partyRow.data.paymentTerm;
  }
  const day = str(next[dateField]);
  if (!day) return;
  const termChanged = !before || before.paymentTerm !== next.paymentTerm || before[dateField] !== next[dateField];
  if (isId(next.paymentTerm) && (termChanged || !str(next.dueDate))) {
    const term = await rawRecord(cu.org.id, 'PaymentTerm', next.paymentTerm);
    const due = term ? dueDateFor(day, term.data) : null;
    if (due) next.dueDate = due;
  } else if (!str(next.dueDate) && !isId(next.paymentTerm)) {
    // No term: the customer's credit period, if any.
    partyRow ??= isId(next[party]) ? await rawRecord(cu.org.id, party === 'customer' ? 'Customer' : 'Vendor', next[party]) : null;
    const days = num(partyRow?.data.creditDays);
    if (days > 0) next.dueDate = dueDateFor(day, { days });
  }
}

/* ------------------------------------------------------------------ */
/* Fiscal positions                                                    */
/* ------------------------------------------------------------------ */

/** Which kind of supply an invoice is, from the customer's GST status and the place of supply. */
function supplyKind(cu: CU, gstStatus: string, placeOfSupply: string) {
  if (gstStatus === 'Overseas') return 'Export';
  if (gstStatus === 'SEZ') return 'SEZ';
  const home = STATES.find((s) => s.code === cu.org.stateCode)?.name;
  if (!placeOfSupply || !home) return null;
  if (placeOfSupply === 'Other Territory') return 'Export';
  return placeOfSupply === home ? 'Same State' : 'Other State';
}

async function fiscalPositionDefault(cu: CU, next: Record<string, unknown>, before: Record<string, unknown> | null) {
  // Respect a position someone picked by hand; re-decide when the customer or place of supply changes.
  const changed = !before || before.customer !== next.customer || before.placeOfSupply !== next.placeOfSupply;
  if (isId(next.fiscalPosition) && (!changed || (before && before.fiscalPosition !== next.fiscalPosition))) return;
  if (!isId(next.customer)) return;
  const customer = await rawRecord(cu.org.id, 'Customer', next.customer);
  if (!customer) return;
  if (isId(customer.data.fiscalPosition)) {
    next.fiscalPosition = customer.data.fiscalPosition;
  } else {
    const kind = supplyKind(cu, str(customer.data.gstRegistration), str(next.placeOfSupply));
    if (!kind) return;
    const [fp] = await rawRecords(cu.org.id, 'FiscalPosition', sql`${where('applies', kind)} and ${records.data}->>'autoApply' = 'true' and coalesce(${records.data}->>'isActive', 'true') = 'true'`, 1);
    if (!fp) return;
    next.fiscalPosition = fp.id;
  }
  const fp = await rawRecord(cu.org.id, 'FiscalPosition', next.fiscalPosition);
  if (fp?.data.applies === 'Export' && (!before || !str(next.invoiceType) || next.invoiceType === 'Tax Invoice')) next.invoiceType = 'Export Invoice';
}

/**
 * Supplies to a SEZ and exports are inter-state by law, so they carry IGST even within our own state.
 * Called for quotations and orders by the save itself, and for invoices once their position is known.
 */
export async function igstRule(cu: CU, obj: ObjectDef, next: Record<string, unknown>) {
  if (!obj.byApi.igstOnly) return;
  const customer = await rawRecord(cu.org.id, 'Customer', next.customer);
  const fp = await rawRecord(cu.org.id, 'FiscalPosition', isId(next.fiscalPosition) ? next.fiscalPosition : customer?.data.fiscalPosition);
  next.igstOnly = ['SEZ', 'Overseas'].includes(str(customer?.data.gstRegistration)) || ['SEZ', 'Export'].includes(str(fp?.data.applies)) || next.invoiceType === 'Export Invoice';
}

/** Exports and SEZ supplies under a LUT are zero rated. */
async function zeroRated(cu: CU, position: unknown) {
  const fp = await rawRecord(cu.org.id, 'FiscalPosition', position);
  return ['Export', 'SEZ'].includes(str(fp?.data.applies)) && /zero rated|LUT/i.test(str(fp?.data.taxMapping));
}

/** Invoice lines take 0% GST when the invoice's position says so. */
async function lineTaxMapping(cu: CU, next: Record<string, unknown>) {
  const inv = await rawRecord(cu.org.id, 'Invoice', next.invoice);
  if (isId(inv?.data.fiscalPosition) && (await zeroRated(cu, inv.data.fiscalPosition))) next.gstRate = '0';
}

/** A draft whose position changes after its lines were added: the lines follow. */
async function remapLines(cu: CU, id: string, next: Record<string, unknown>, before: Record<string, unknown>) {
  if (before.fiscalPosition === next.fiscalPosition || inBooks('Invoice', before)) return;
  const [was, now] = [await zeroRated(cu, before.fiscalPosition), await zeroRated(cu, next.fiscalPosition)];
  if (was === now) return;
  for (const l of await rawRecords(cu.org.id, 'InvoiceLine', where('invoice', id))) {
    if (now) await patchData(cu.org.id, l.id, { gstRate: '0' });
    else if (str(l.data.gstRate) === '0') {
      const product = await rawRecord(cu.org.id, 'Product', l.data.product);
      if (str(product?.data.gstRate)) await patchData(cu.org.id, l.id, { gstRate: str(product!.data.gstRate) });
    }
  }
}

/* ------------------------------------------------------------------ */
/* 3-way match                                                         */
/* ------------------------------------------------------------------ */

const canManage = (cu: CU) => hasSystemPermission(cu, 'manageAccounting') || hasSystemPermission(cu, 'modifyAllData');
const PAYABLE = ['Approved', 'Partly Paid', 'Paid'];

/** Compares a bill with what was ordered and what was received; sets matchStatus and matchNotes. */
export async function threeWayMatch(cu: CU, id: string | null, next: Record<string, unknown>) {
  if (!isId(next.purchaseOrder)) return { status: 'No Purchase Order', notes: 'Not raised against a purchase order.' };
  const orgId = cu.org.id;
  const { tolerancePct } = financeOf(cu.org.settings).threeWay;
  const tol = Math.max(0, num(tolerancePct)) / 100;
  const lines = await rawRecords(orgId, 'PurchaseOrderLine', where('purchaseOrder', next.purchaseOrder));
  const moves = await rawRecords(orgId, 'StockMove', sql`${where('purchaseOrder', next.purchaseOrder)} and ${where('moveType', 'Goods Receipt')} and ${where('status', 'Done')}`);
  const received = new Map<string, { qty: number; cost: number }>();
  for (const m of moves) {
    const k = str(m.data.product);
    const r = received.get(k) ?? { qty: 0, cost: 0 };
    r.qty += num(m.data.quantity);
    r.cost += num(m.data.quantity) * num(m.data.unitCost);
    received.set(k, r);
  }
  let ordered = 0;
  let receivedValue = 0;
  const priceIssues: string[] = [];
  for (const l of lines) {
    const price = num(l.data.unitPrice) * (1 - num(l.data.discount) / 100);
    const qty = num(l.data.quantity);
    ordered += qty * price;
    const r = received.get(str(l.data.product));
    const got = Math.min(qty, Math.max(num(l.data.receivedQty), r?.qty ?? 0));
    receivedValue += got * price;
    if (r && r.qty > 0 && r.cost > 0) {
      const avg = r.cost / r.qty;
      if (price > 0 && Math.abs(avg - price) / price > tol) priceIssues.push(`${str(l.name) || 'a line'} received at ${formatINR(avg)}, ordered at ${formatINR(price)}`);
    }
  }
  ordered = round2(ordered);
  receivedValue = round2(receivedValue);
  const others = await rawRecords(orgId, 'VendorBill', sql`${where('purchaseOrder', next.purchaseOrder)} and ${records.data}->>'status' <> 'Cancelled'`);
  const billedBefore = round2(others.filter((b) => b.id !== id).reduce((s, b) => s + num(b.data.taxableAmount), 0));
  const billed = round2(billedBefore + num(next.taxableAmount));
  const notes = `Ordered ${formatINR(ordered)} · Received ${formatINR(receivedValue)} · Billed ${formatINR(billed)} (this bill ${formatINR(num(next.taxableAmount))}${billedBefore ? `, earlier bills ${formatINR(billedBefore)}` : ''}). Tolerance ${round2(tol * 100)}%.`;
  if (!lines.length) return { status: 'No Purchase Order', notes: 'The purchase order has no lines to match against.' };
  if (billed > ordered * (1 + tol) + 0.5) return { status: 'Over-billed', notes };
  if (receivedValue <= 0) return { status: 'Not Received', notes: `${notes} Nothing has been received against the order yet.` };
  if (billed > receivedValue * (1 + tol) + 0.5) return { status: 'Quantity Mismatch', notes: `${notes} Billed for more than was received.` };
  if (priceIssues.length) return { status: 'Price Mismatch', notes: `${notes} ${priceIssues.slice(0, 3).join('; ')}.` };
  return { status: 'Matched', notes };
}

async function vendorBillMatch(cu: CU, id: string | null, next: Record<string, unknown>, before: Record<string, unknown> | null, errors: Record<string, string>) {
  const cfg = financeOf(cu.org.settings).threeWay;
  if (!cfg.enabled) return;
  if (next.matchOverride === true && before?.matchOverride !== true && !canManage(cu)) {
    errors.matchOverride ||= 'Only a finance manager can approve a bill that does not match its order and receipts.';
    return;
  }
  const m = await threeWayMatch(cu, id, next);
  next.matchStatus = m.status;
  next.matchNotes = m.notes;
  const ok = m.status === 'Matched' || m.status === 'No Purchase Order';
  const toPayable = PAYABLE.includes(str(next.status)) && !PAYABLE.includes(str(before?.status));
  if (cfg.block && toPayable && !ok && next.matchOverride !== true) {
    errors.status ||= `3-way match: ${m.status}. ${m.notes} A finance manager can tick "Approve Despite Mismatch" to go ahead.`;
  }
}

/* ------------------------------------------------------------------ */
/* Expenses                                                            */
/* ------------------------------------------------------------------ */

/** The Employee record of a Vinnora user. */
export async function employeeOf(orgId: string, userId: string) {
  const [e] = await rawRecords(orgId, 'Employee', where('user', userId), 1);
  return e ?? null;
}

async function claimDefaults(cu: CU, next: Record<string, unknown>, before: Record<string, unknown> | null, errors: Record<string, string>) {
  if (!isId(next.employee) && !before) {
    const me = await employeeOf(cu.org.id, cu.user.id);
    if (me) next.employee = me.id;
  }
  if (!isId(next.approver) && isId(next.employee)) {
    const emp = await rawRecord(cu.org.id, 'Employee', next.employee);
    const manager = isId(emp?.data.manager) ? await rawRecord(cu.org.id, 'Employee', emp.data.manager) : null;
    // The employee's own expense approver, else their manager.
    if (isId(emp?.data.expenseApprover)) next.approver = emp.data.expenseApprover;
    else if (isId(manager?.data.user)) next.approver = manager.data.user;
  }
  const s = str(next.status);
  if (s === str(before?.status)) return;
  if (s === 'Submitted' && !str(next.submittedOn)) next.submittedOn = isoDay();
  if (s === 'Approved' && !str(next.approvedOn)) next.approvedOn = isoDay();
  if (s === 'Reimbursed' && !str(next.reimbursedOn)) next.reimbursedOn = isoDay();
  // Someone can't approve their own claim, unless they manage accounting.
  if ((s === 'Approved' || s === 'Rejected') && !canManage(cu)) {
    const own = isId(next.employee) ? await rawRecord(cu.org.id, 'Employee', next.employee) : null;
    if (own?.data.user === cu.user.id) errors.status ||= 'You can’t approve or refuse your own expense claim.';
  }
  if (s === 'Rejected' && !str(next.approverComments)) errors.approverComments ||= 'Say why the claim is refused.';
}

async function expenseDefaults(cu: CU, next: Record<string, unknown>, before: Record<string, unknown> | null) {
  if (!isId(next.employee) && !before) {
    const me = await employeeOf(cu.org.id, cu.user.id);
    if (me) next.employee = me.id;
  }
  if (!isId(next.employee) && isId(next.claim)) {
    const claim = await rawRecord(cu.org.id, 'ExpenseClaim', next.claim);
    if (isId(claim?.data.employee)) next.employee = claim.data.employee;
  }
  // A name when none was typed: what it was and where, e.g. "Food & Meals at Cafe Coffee Day".
  if (!str(next.name)) {
    const what = str(next.category) || 'Expense';
    next.name = (str(next.merchant) ? `${what} at ${str(next.merchant)}` : str(next.description) ? `${what}: ${str(next.description)}` : what).slice(0, 120);
  }
}

/* ------------------------------------------------------------------ */

/** No GST was charged on a reverse-charge document, so none can be given back on a note against it. */
async function noteTax(cu: CU, next: Record<string, unknown>, errors: Record<string, string>) {
  if (!(num(next.gstAmount) > 0) || next.status === 'Cancelled') return;
  const doc = next.noteType === 'Vendor Debit Note' ? await rawRecord(cu.org.id, 'VendorBill', next.vendorBill) : await rawRecord(cu.org.id, 'Invoice', next.invoice);
  if (doc?.data.reverseCharge === true && doc.data.taxInTotal !== true) errors.gstAmount ||= `${doc.name} is under reverse charge, so its total has no GST. Leave GST empty here; correct the tax you pay yourself with a journal entry.`;
}

export async function documentRules(cu: CU, obj: ObjectDef, id: string | null, next: Record<string, unknown>, isNew: boolean, errors: Record<string, string>, before: Record<string, unknown> | null) {
  switch (obj.apiName) {
    case 'Invoice':
      // An unticked box arrives as false, so a new invoice simply takes the setting; it can be changed after.
      if (isNew && next.roundToRupee !== true && obj.byApi.roundToRupee && financeOf(cu.org.settings).roundTotals) next.roundToRupee = true;
      await paymentTermDefaults(cu, obj, next, before);
      if (obj.byApi.fiscalPosition) await fiscalPositionDefault(cu, next, before);
      await igstRule(cu, obj, next);
      if (id && before) await remapLines(cu, id, next, before);
      // Without it the tax can't be split between CGST + SGST and IGST.
      if (cu.org.stateCode && inBooks('Invoice', next) && !inBooks('Invoice', before) && !str(next.placeOfSupply) && next.igstOnly !== true && !engineContext().sample && !isSample(cu, id))
        errors.placeOfSupply ||= 'Choose the place of supply: it decides between CGST + SGST and IGST.';
      return;
    case 'InvoiceLine':
      return await lineTaxMapping(cu, next);
    case 'VendorBill':
      await paymentTermDefaults(cu, obj, next, before);
      // Money typed in here would clear the bill with nothing in the ledgers.
      if (num(next.amountPaid) > num(before?.amountPaid) && !engineContext().sample) errors.amountPaid ||= 'Record a vendor payment for this bill instead: it posts to the ledgers and reduces the balance.';
      if (next.reverseCharge === true && PAYABLE.includes(str(next.status)) && !PAYABLE.includes(str(before?.status)) && !(num(next.gstAmount) > 0))
        errors.gstAmount ||= 'Enter the GST you must pay under reverse charge. It is not added to what the vendor is owed.';
      return await vendorBillMatch(cu, id, next, before, errors);
    case 'CreditNote':
      return await noteTax(cu, next, errors);
    case 'ExpenseClaim':
      return await claimDefaults(cu, next, before, errors);
    case 'Expense':
      return await expenseDefaults(cu, next, before);
  }
}
