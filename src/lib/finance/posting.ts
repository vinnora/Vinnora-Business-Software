/**
 * Automatic double-entry postings. When an invoice is issued, a payment received, a vendor bill
 * approved or paid, or a credit note issued, a balanced journal entry is posted to the ledgers of the
 * India accounting setup (see chart.ts). Each document is posted once (JournalEntry.source); when it is
 * cancelled or bounces, its entry is cancelled; when it is good again, a new one is posted. A workspace with
 * no ledgers yet gets the standard chart of accounts first.
 * Server-only.
 */
import { sql } from 'drizzle-orm';
import { calculatedValues, RecordError, saveRecord } from '@/lib/data/records';
import { withLock } from '@/lib/db/lock';
import { records } from '@/lib/db/schema';
import { engineContext } from '@/lib/inventory/stock';
import { describeObject } from '@/lib/metadata/describe';
import { ACCOUNT, ensureChart, ensureLedgers, ledgerIds } from './chart';
import { POSTED_DOCS, isSample, postingState } from './issued';
import { lockedReason } from './locks';
import { adminContext, isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from './system';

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

/** The entry a document has in the ledgers now. Cancelled ones are history and don't count. */
export async function entryForSource(orgId: string, source: string) {
  const rows = await rawRecords(orgId, 'JournalEntry', sql`${records.data}->>'source' = ${source} and coalesce(${records.data}->>'status', '') <> 'Cancelled'`, 1);
  return rows[0] ?? null;
}

/**
 * Posts a balanced entry as `cu` (a user allowed to create journal entries). Lines of zero are left
 * out; returns the entry id, or null when there is nothing to post or the ledgers are missing.
 */
export async function post(cu: CU, p: Posting): Promise<string | null> {
  return withLock(`post:${cu.org.id}:${p.source}`, () => postLocked(cu, p));
}

async function postLocked(cu: CU, p: Posting): Promise<string | null> {
  const orgId = cu.org.id;
  const unfinished = await entryForSource(orgId, p.source);
  if (unfinished && unfinished.data.status !== 'Draft') return null;
  // Left half made by a server that stopped: its lines don't count, so start again.
  if (unfinished) await cancelEntry(orgId, unfinished.id);
  await ensureChart(cu);
  let ledgers = await ledgerIds(orgId);
  const lines = p.lines
    .map((l) => ({ ...l, debit: round2(num(l.debit)), credit: round2(num(l.credit)) }))
    .filter((l) => l.debit > 0 || l.credit > 0);
  // Each amount is rounded on its own, which can leave a few paise over: they go to Round Off.
  const over = round2(lines.reduce((s, l) => s + l.debit - l.credit, 0));
  if (Math.abs(over) > 0.05) throw new Error(`Posting ${p.reference} does not balance (${over} too much on the ${over > 0 ? 'debit' : 'credit'} side)`);
  if (over) lines.push({ account: ACCOUNT.roundOff, debit: Math.max(0, -over), credit: Math.max(0, over), description: 'Rounding' });
  const wanted = lines.map((l) => l.account);
  if (wanted.some((a) => !ledgers.has(a))) {
    await ensureLedgers(cu, wanted);
    ledgers = await ledgerIds(orgId);
  }
  if (!lines.length || lines.some((l) => !ledgers.has(l.account))) return null;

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
  if (e) await cancelEntry(orgId, e.id);
}

/** The same when a person's change undoes it: an entry in a locked month stays as it is. */
export async function undo(cu: CU, source: string) {
  const e = await entryForSource(cu.org.id, source);
  const why = e?.data.status === 'Posted' ? await lockedReason(cu, str(e.data.entryDate)) : null;
  if (why) throw new RecordError(why, 400, { status: why });
  if (e) await cancelEntry(cu.org.id, e.id);
}

/** Posted lines count in ledger balances; an entry's lines follow its status. */
export async function setLinesPosted(orgId: string, entryId: string, isPosted: boolean) {
  for (const l of await rawRecords(orgId, 'JournalLine', sql`${records.data}->>'journalEntry' = ${entryId}`)) await patchData(orgId, l.id, { isPosted });
}

async function cancelEntry(orgId: string, entryId: string) {
  await patchData(orgId, entryId, { status: 'Cancelled' });
  await setLinesPosted(orgId, entryId, false);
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
      // Under reverse charge the customer pays the tax to the government: none of it is collected here.
      const rcm = v.reverseCharge === true && v.taxInTotal !== true;
      const tax = (k: string) => (rcm ? 0 : round2(num(v[k]) * r));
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
      const rcm = v.reverseCharge === true && v.taxInTotal !== true;
      return {
        source,
        entryDate: str(v.billDate) || isoDay(),
        journal: 'Purchase',
        reference: ref,
        narration: `Vendor bill ${ref}${str(v.vendorInvoiceNo) ? ` (${str(v.vendorInvoiceNo)})` : ''}`,
        lines: [
          { account: (await codeOf(orgId, v.expenseLedger)) ?? ACCOUNT.purchases, debit: taxable + (itc ? 0 : gst) },
          { account: ACCOUNT.inputGst, debit: itc ? gst : 0 },
          { account: ACCOUNT.creditors, credit: taxable + (rcm ? 0 : gst) - tds, vendor: v.vendor },
          { account: ACCOUNT.rcmPayable, credit: rcm ? gst : 0 },
          { account: ACCOUNT.tdsPayable, credit: tds },
        ],
      };
    }
    case 'VendorPayment': {
      const amount = round2(num(v.amount) * rateOf(v));
      // As for a payment received: the vendor is cleared at the bill's rate, the difference is a gain or loss.
      const bill = await rawRecord(orgId, 'VendorBill', v.vendorBill);
      const cleared = bill && num(bill.data.exchangeRate) > 0 && isId(v.currency) && bill.data.currency === v.currency ? round2(num(v.amount) * num(bill.data.exchangeRate)) : amount;
      const fx = round2(cleared - amount);
      if (fx !== num(v.fxDifference)) await patchData(orgId, id, { fxDifference: fx || null });
      return {
        source,
        entryDate: str(v.paymentDate) || isoDay(),
        journal: v.mode === 'Cash' ? 'Cash' : 'Bank',
        reference: ref,
        narration: `Payment to vendor ${ref}${str(v.chequeNo) ? ` (cheque ${str(v.chequeNo)})` : ''}`,
        lines: [
          { account: ACCOUNT.creditors, debit: cleared, vendor: v.vendor },
          { account: await bankCode(orgId, v.journal, v.mode), credit: amount },
          { account: ACCOUNT.fxGainLoss, credit: Math.max(0, fx), debit: Math.max(0, -fx) },
        ],
      };
    }
    case 'CreditNote': {
      const taxable = round2(num(v.taxableAmount) * rateOf(v));
      const gst = round2(num(v.gstAmount) * rateOf(v));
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
async function postSettlement(cu: CU, by: CU, object: string, id: string, v: Record<string, unknown>) {
  const orgId = cu.org.id;
  if (object === 'CreditNote') {
    const source = `CreditNoteRefund:${id}`;
    if (v.status !== 'Refunded' || v.settlement !== 'Refund') return await undo(by, source);
    if (await entryForSource(orgId, source)) return;
    const amount = round2(num(v.taxableAmount) * rateOf(v)) + round2(num(v.gstAmount) * rateOf(v));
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
    if (v.status !== 'Reimbursed' || v.reimburseVia === 'Next Payslip') return await undo(by, source);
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

/** Brings a document's journal entry in line with its state. Throws when it can't be posted. */
export async function syncDocument(cu: CU, object: string, id: string, saved: Record<string, unknown>): Promise<boolean> {
  const state = postingState(object, saved);
  // Brought forward: the opening balances already have it.
  if (!state || saved.isOpening === true || isSample(cu, id) || engineContext().sample) return false;
  const orgId = cu.org.id;
  const source = `${object}:${id}`;
  const settles = object === 'CreditNote' || object === 'ExpenseClaim';
  return withLock(`doc:${orgId}:${source}`, async () => {
    const actor = (await adminContext(orgId)) ?? cu;
    if (state === 'unpost') {
      await undo(cu, source);
      if (settles) await postSettlement(actor, cu, object, id, saved);
      return false;
    }
    const obj = await describeObject(orgId, object);
    if (!obj) return false;
    let posted = false;
    const v = (await entryForSource(orgId, source))?.data.status === 'Posted' && !settles ? null : await calculatedValues(cu, obj, id, saved);
    if (v && (await entryForSource(orgId, source))?.data.status !== 'Posted') {
      const p = await postingFor(actor, object, id, v);
      if (p) posted = Boolean(await post(actor, p));
    }
    if (settles && v) await postSettlement(actor, cu, object, id, v);
    return posted;
  });
}

/** Called after a document is saved. A document that can't be posted is not saved either. */
export async function postDocument(cu: CU, object: string, id: string, saved: Record<string, unknown>) {
  if (POSTED_DOCS.includes(object)) await syncDocument(cu, object, id, saved);
}

/** Documents that should be in the ledgers but have no entry there. */
export async function missingEntries(cu: CU, limit = 500): Promise<{ object: string; record: RawRecord }[]> {
  const out: { object: string; record: RawRecord }[] = [];
  for (const object of POSTED_DOCS) {
    const rows = await rawRecords(
      cu.org.id,
      object,
      sql`not exists (select 1 from records e join objects eo on eo.id = e.object_id and eo.api_name = 'JournalEntry'
        where e.org_id = ${cu.org.id} and e.is_deleted = false and e.data->>'status' = 'Posted' and e.data->>'source' = ${`${object}:`} || ${records.id}::text)`,
      20000,
    );
    for (const r of rows) {
      if (out.length >= limit) return out;
      if (postingState(object, r.data) === 'post' && r.data.isOpening !== true && !isSample(cu, r.id)) out.push({ object, record: r });
    }
  }
  return out;
}

/** Posts documents that missed their entry. Ones with nothing to post (a zero total) are not counted. */
export async function postMissing(cu: CU): Promise<{ posted: number; failed: string[] }> {
  let posted = 0;
  const failed: string[] = [];
  for (const { object, record } of await missingEntries(cu)) {
    try {
      if (await syncDocument(cu, object, record.id, { ...record.data, name: record.name, ownerId: record.ownerId })) posted++;
    } catch (e) {
      const fields = (e as { fieldErrors?: Record<string, string> }).fieldErrors;
      failed.push(`${record.name}: ${(fields && Object.values(fields)[0]) || (e instanceof Error ? e.message : String(e))}`);
    }
  }
  return { posted, failed };
}
