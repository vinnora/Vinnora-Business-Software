/**
 * Automatic double-entry postings. When an invoice is issued, a payment received, a vendor bill
 * approved or paid, or a credit note issued, a balanced journal entry is posted to the ledgers of the
 * India accounting setup (see chart.ts). Each document is posted once (JournalEntry.source); when it is
 * cancelled or bounces, its entry is cancelled. Without the chart of accounts nothing is posted.
 * Server-only.
 */
import { sql } from 'drizzle-orm';
import { calculatedValues, saveRecord } from '@/lib/data/records';
import { records } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';
import { ACCOUNT, ensureLedgers, ledgerIds } from './chart';
import { adminContext, isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU } from './system';

export interface PostLine {
  account: string; // ledger code
  debit?: number;
  credit?: number;
  customer?: unknown;
  vendor?: unknown;
  description?: string;
}

export interface Posting {
  source: string;
  entryDate: string;
  journal: 'General' | 'Sales' | 'Purchase' | 'Bank' | 'Cash' | 'Payroll' | 'Contra' | 'Opening';
  reference: string;
  narration: string;
  lines: PostLine[];
  extra?: Record<string, unknown>;
}

export async function entryForSource(orgId: string, source: string) {
  const rows = await rawRecords(orgId, 'JournalEntry', sql`${records.data}->>'source' = ${source}`, 1);
  return rows[0] ?? null;
}

/**
 * Posts a balanced entry as `cu` (a user allowed to create journal entries). Lines of zero are left
 * out; returns the entry id, or null when there is nothing to post or the ledgers are missing.
 */
export async function post(cu: CU, p: Posting): Promise<string | null> {
  const orgId = cu.org.id;
  if (await entryForSource(orgId, p.source)) return null;
  let ledgers = await ledgerIds(orgId);
  const wanted = p.lines.filter((l) => num(l.debit) || num(l.credit)).map((l) => l.account);
  if (wanted.some((a) => !ledgers.has(a))) {
    await ensureLedgers(cu, wanted);
    ledgers = await ledgerIds(orgId);
  }
  const lines = p.lines
    .map((l) => ({ ...l, debit: round2(num(l.debit)), credit: round2(num(l.credit)) }))
    .filter((l) => l.debit > 0 || l.credit > 0);
  if (!lines.length || lines.some((l) => !ledgers.has(l.account))) return null;
  const dr = round2(lines.reduce((s, l) => s + l.debit, 0));
  const cr = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(dr - cr) > 0.01) throw new Error(`Posting ${p.reference} does not balance (${dr} ≠ ${cr})`);

  const opts = { quiet: true, skipDuplicateCheck: true } as const;
  const { id } = await saveRecord(cu, 'JournalEntry', null, { entryDate: p.entryDate, journal: p.journal, status: 'Draft', reference: p.reference, narration: p.narration, source: p.source, ...(p.extra ?? {}) }, opts);
  for (const l of lines) {
    await saveRecord(
      cu,
      'JournalLine',
      null,
      {
        journalEntry: id,
        account: ledgers.get(l.account),
        debit: l.debit || undefined,
        credit: l.credit || undefined,
        customer: l.customer || undefined,
        vendor: l.vendor || undefined,
        description: l.description,
        isPosted: true,
      },
      opts,
    );
  }
  // Posted only once every line is in, so balance rules never see a half-made entry.
  await patchData(orgId, id, { status: 'Posted' });
  return id;
}

/** Cancels the entry posted for a document (its lines stop counting in ledger balances). */
export async function unpost(orgId: string, source: string) {
  const e = await entryForSource(orgId, source);
  if (!e || e.data.status === 'Cancelled') return;
  await patchData(orgId, e.id, { status: 'Cancelled' });
  for (const l of await rawRecords(orgId, 'JournalLine', sql`${records.data}->>'journalEntry' = ${e.id}`)) await patchData(orgId, l.id, { isPosted: false });
}

const POSTED_DOCS = ['Invoice', 'Payment', 'VendorBill', 'VendorPayment', 'CreditNote', 'ExpenseClaim'];

/** Whether a document in this state should have an entry, should lose it, or neither. */
function postingState(object: string, v: Record<string, unknown>): 'post' | 'unpost' | null {
  const s = str(v.status);
  switch (object) {
    case 'Invoice':
      return s === 'Cancelled' ? 'unpost' : s && s !== 'Draft' && v.invoiceType !== 'Proforma' ? 'post' : null;
    case 'Payment':
      return s === 'Bounced' || s === 'Refunded' ? 'unpost' : 'post';
    case 'VendorBill':
      return s === 'Cancelled' ? 'unpost' : ['Approved', 'Partly Paid', 'Paid'].includes(s) ? 'post' : null;
    case 'VendorPayment':
      return s === 'Cancelled' || s === 'Bounced' ? 'unpost' : ['Paid', 'Cleared'].includes(s) ? 'post' : null;
    case 'CreditNote':
      return s === 'Cancelled' ? 'unpost' : s === 'Issued' || s === 'Refunded' ? 'post' : null;
    case 'ExpenseClaim':
      return s === 'Approved' || s === 'Reimbursed' ? 'post' : s === 'Rejected' || s === 'Draft' || s === 'Submitted' ? 'unpost' : null;
  }
  return null;
}

const rateOf = (v: Record<string, unknown>) => (num(v.exchangeRate) > 0 ? num(v.exchangeRate) : 1);

async function bankCode(orgId: string, journalId: unknown, mode: unknown): Promise<string> {
  const j = await rawRecord(orgId, 'Journal', journalId);
  if (j?.data.journalType === 'Cash' || (!j && mode === 'Cash')) return ACCOUNT.cash;
  return ACCOUNT.bank;
}

/** A ledger's code, for a ledger chosen on a product or bill. */
async function codeOf(orgId: string, ledgerId: unknown): Promise<string | null> {
  if (!isId(ledgerId)) return null;
  const l = await rawRecord(orgId, 'LedgerAccount', ledgerId);
  return l && str(l.data.code) ? str(l.data.code) : null;
}

/** Invoice lines whose product has its own income ledger: taxable value by ledger code. */
async function incomeSplit(orgId: string, invoiceId: string, rate: number): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const lines = await rawRecords(orgId, 'InvoiceLine', sql`${records.data}->>'invoice' = ${invoiceId}`, 1000);
  for (const l of lines) {
    const p = isId(l.data.product) ? await rawRecord(orgId, 'Product', l.data.product) : null;
    const code = await codeOf(orgId, p?.data.incomeLedger);
    if (!code || code === ACCOUNT.sales) continue;
    // taxableValue is a formula (worked out on read), so it is not in the stored data
    const taxable = round2(num(l.data.quantity) * num(l.data.unitPrice) * (1 - num(l.data.discount) / 100));
    out.set(code, round2((out.get(code) ?? 0) + taxable * rate));
  }
  return out;
}

/** The posting for a document, from its values with totals worked out. */
async function postingFor(cu: CU, object: string, id: string, v: Record<string, unknown>): Promise<Posting | null> {
  const orgId = cu.org.id;
  const source = `${object}:${id}`;
  const ref = str(v.name);
  switch (object) {
    case 'Invoice': {
      const r = rateOf(v);
      const tax = (k: string) => round2(num(v[k]) * r);
      const total = round2(num(v.grandTotal) * r);
      const taxes = tax('cgst') + tax('sgst') + tax('igst');
      const roundOff = round2(num(v.roundOff) * r);
      const split = await incomeSplit(orgId, id, r);
      const own = round2([...split.values()].reduce((s, x) => s + x, 0));
      return {
        source,
        entryDate: str(v.invoiceDate) || isoDay(),
        journal: 'Sales',
        reference: ref,
        narration: `Invoice ${ref}`,
        lines: [
          { account: ACCOUNT.debtors, debit: total, customer: v.customer },
          { account: ACCOUNT.sales, credit: round2(total - taxes - roundOff - own) },
          ...[...split.entries()].map(([account, credit]) => ({ account, credit })),
          { account: ACCOUNT.roundOff, credit: Math.max(0, roundOff), debit: Math.max(0, -roundOff) },
          { account: ACCOUNT.cgst, credit: tax('cgst') },
          { account: ACCOUNT.sgst, credit: tax('sgst') },
          { account: ACCOUNT.igst, credit: tax('igst') },
        ],
      };
    }
    case 'Payment': {
      const r = rateOf(v);
      const amount = round2(num(v.amount) * r);
      const tds = round2(num(v.tdsDeducted) * r);
      // Foreign currency: the customer's balance is cleared at the invoice's rate; the difference from
      // today's rate is an exchange gain or loss.
      const inv = isId(v.invoice) ? await rawRecord(orgId, 'Invoice', v.invoice) : null;
      const invRate = inv && num(inv.data.exchangeRate) > 0 ? num(inv.data.exchangeRate) : null;
      const cleared = invRate && isId(v.currency) && inv?.data.currency === v.currency ? round2((num(v.amount) + num(v.tdsDeducted)) * invRate) : amount + tds;
      const fx = round2(amount + tds - cleared);
      if (fx !== num(v.fxDifference)) await patchData(orgId, id, { fxDifference: fx || null });
      return {
        source,
        entryDate: str(v.paymentDate) || isoDay(),
        journal: v.mode === 'Cash' ? 'Cash' : 'Bank',
        reference: ref,
        narration: `Payment received ${ref}${str(v.reference) ? ` (${str(v.reference)})` : ''}`,
        lines: [
          { account: await bankCode(orgId, v.journal, v.mode), debit: amount },
          { account: ACCOUNT.tdsReceivable, debit: tds },
          { account: ACCOUNT.debtors, credit: cleared, customer: v.customer },
          { account: ACCOUNT.fxGainLoss, credit: Math.max(0, fx), debit: Math.max(0, -fx) },
        ],
      };
    }
    case 'VendorBill': {
      const r = rateOf(v);
      const taxable = round2(num(v.taxableAmount) * r);
      const gst = round2(num(v.gstAmount) * r);
      const tds = round2(num(v.tdsAmount) * r);
      const itc = v.itcEligible !== false;
      return {
        source,
        entryDate: str(v.billDate) || isoDay(),
        journal: 'Purchase',
        reference: ref,
        narration: `Vendor bill ${ref}${str(v.vendorInvoiceNo) ? ` (${str(v.vendorInvoiceNo)})` : ''}`,
        lines: [
          { account: (await codeOf(orgId, v.expenseLedger)) ?? ACCOUNT.purchases, debit: taxable + (itc ? 0 : gst) },
          { account: ACCOUNT.inputGst, debit: itc ? gst : 0 },
          { account: ACCOUNT.creditors, credit: taxable + gst - tds, vendor: v.vendor },
          { account: ACCOUNT.tdsPayable, credit: tds },
        ],
      };
    }
    case 'VendorPayment': {
      const amount = round2(num(v.amount));
      return {
        source,
        entryDate: str(v.paymentDate) || isoDay(),
        journal: v.mode === 'Cash' ? 'Cash' : 'Bank',
        reference: ref,
        narration: `Payment to vendor ${ref}${str(v.chequeNo) ? ` (cheque ${str(v.chequeNo)})` : ''}`,
        lines: [
          { account: ACCOUNT.creditors, debit: amount, vendor: v.vendor },
          { account: await bankCode(orgId, v.journal, v.mode), credit: amount },
        ],
      };
    }
    case 'CreditNote': {
      const taxable = round2(num(v.taxableAmount));
      const gst = round2(num(v.gstAmount));
      if (v.noteType === 'Vendor Debit Note') {
        return {
          source,
          entryDate: str(v.noteDate) || isoDay(),
          journal: 'Purchase',
          reference: ref,
          narration: `Debit note ${ref}: ${str(v.reason)}`,
          lines: [
            { account: ACCOUNT.creditors, debit: taxable + gst, vendor: v.vendor },
            { account: ACCOUNT.purchases, credit: taxable },
            { account: ACCOUNT.inputGst, credit: gst },
          ],
        };
      }
      // Output tax is reversed the way the invoice charged it: IGST, or CGST and SGST halves.
      const inv = await rawRecord(orgId, 'Invoice', v.invoice);
      let igst = true;
      if (inv) {
        const obj = await describeObject(orgId, 'Invoice');
        const iv = obj ? await calculatedValues(cu, obj, inv.id, { ...inv.data }) : {};
        igst = num(iv.igst) > 0 || num(iv.cgst) === 0;
      }
      const half = round2(gst / 2);
      return {
        source,
        entryDate: str(v.noteDate) || isoDay(),
        journal: 'Sales',
        reference: ref,
        narration: `Credit note ${ref}: ${str(v.reason)}`,
        lines: [
          { account: ACCOUNT.sales, debit: taxable },
          ...(igst ? [{ account: ACCOUNT.igst, debit: gst }] : [{ account: ACCOUNT.cgst, debit: half }, { account: ACCOUNT.sgst, debit: round2(gst - half) }]),
          { account: ACCOUNT.debtors, credit: taxable + gst, customer: v.customer },
        ],
      };
    }
    case 'ExpenseClaim': {
      const expenses = await rawRecords(orgId, 'Expense', sql`${records.data}->>'claim' = ${id}`);
      if (!expenses.length) return null;
      const lines: PostLine[] = [];
      for (const e of expenses) {
        const amount = round2(num(e.data.amount));
        const gst = str(e.data.vendorGstin) ? Math.min(round2(num(e.data.gstAmount)), amount) : 0;
        const what = `${str(e.data.category) || 'Expense'}${str(e.data.description) ? `: ${str(e.data.description)}` : ''}`.slice(0, 120);
        lines.push({ account: ACCOUNT.expenses, debit: amount - gst, description: what });
        if (gst) lines.push({ account: ACCOUNT.inputGst, debit: gst, description: what });
        const paidBy = str(e.data.paidBy);
        lines.push({ account: paidBy.startsWith('Company Card') ? ACCOUNT.bank : paidBy.startsWith('Company Cash') ? ACCOUNT.cash : ACCOUNT.employeePayable, credit: amount, description: what });
      }
      return { source, entryDate: str(v.approvedOn) || isoDay(), journal: 'General', reference: ref, narration: `Expense claim ${ref}: ${str(v.purpose)}`.slice(0, 200), lines };
    }
  }
  return null;
}

/** Second entries some documents need: a refund paid out, an expense claim reimbursed. */
async function postSettlement(cu: CU, object: string, id: string, v: Record<string, unknown>) {
  const orgId = cu.org.id;
  if (object === 'CreditNote') {
    const source = `CreditNoteRefund:${id}`;
    if (v.status !== 'Refunded' || v.settlement !== 'Refund') return await unpost(orgId, source);
    if (await entryForSource(orgId, source)) return;
    const amount = round2(num(v.taxableAmount) + num(v.gstAmount));
    const bank = v.refundMode === 'Cash' ? ACCOUNT.cash : ACCOUNT.bank;
    const vendorSide = v.noteType === 'Vendor Debit Note';
    await post(cu, {
      source,
      entryDate: str(v.refundDate) || str(v.noteDate) || isoDay(),
      journal: bank === ACCOUNT.cash ? 'Cash' : 'Bank',
      reference: str(v.name),
      narration: `${vendorSide ? 'Refund received for debit note' : 'Refund paid for credit note'} ${str(v.name)}${str(v.refundReference) ? ` (${str(v.refundReference)})` : ''}`,
      lines: vendorSide
        ? [{ account: bank, debit: amount }, { account: ACCOUNT.creditors, credit: amount, vendor: v.vendor }]
        : [{ account: ACCOUNT.debtors, debit: amount, customer: v.customer }, { account: bank, credit: amount }],
    });
  }
  if (object === 'ExpenseClaim') {
    const source = `ExpenseClaimPaid:${id}`;
    if (v.status !== 'Reimbursed' || v.reimburseVia === 'Next Payslip') return await unpost(orgId, source);
    if (await entryForSource(orgId, source)) return;
    const amount = round2(num(v.toReimburse));
    await post(cu, {
      source,
      entryDate: str(v.reimbursedOn) || isoDay(),
      journal: 'Bank',
      reference: str(v.name),
      narration: `Expense claim ${str(v.name)} reimbursed${str(v.paymentReference) ? ` (UTR ${str(v.paymentReference)})` : ''}`,
      lines: [{ account: ACCOUNT.employeePayable, debit: amount }, { account: ACCOUNT.bank, credit: amount }],
    });
  }
}

/** Called after a document is saved: posts or cancels its journal entry. Never blocks the save. */
export async function postDocument(cu: CU, object: string, id: string, saved: Record<string, unknown>) {
  if (!POSTED_DOCS.includes(object)) return;
  try {
    const state = postingState(object, saved);
    if (!state) return;
    const source = `${object}:${id}`;
    const actor = (await adminContext(cu.org.id)) ?? cu;
    const values = async () => {
      const obj = await describeObject(cu.org.id, object);
      return obj ? await calculatedValues(cu, obj, id, saved) : null;
    };
    if (state === 'unpost') {
      await unpost(cu.org.id, source);
      if (object === 'CreditNote' || object === 'ExpenseClaim') await postSettlement(actor, object, id, saved);
      return;
    }
    if (!(await entryForSource(cu.org.id, source))) {
      const v = await values();
      const p = v ? await postingFor(actor, object, id, v) : null;
      if (p) await post(actor, p);
    }
    if (object === 'CreditNote' || object === 'ExpenseClaim') {
      const v = await values();
      if (v) await postSettlement(actor, object, id, v);
    }
  } catch (e) {
    console.error('[finance] posting failed', object, id, e);
  }
}
