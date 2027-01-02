/**
 * Turns captured documents into draft vendor bills, and employees' receipts into expenses.
 *
 * Each document is read in this order: machine-readable data inside the file (e-invoice QR code,
 * invoice XML), then the AI with the vendor's template, then the vendor's usual classification. The
 * vendor and purchase order are matched, duplicates are caught, and a draft bill is saved with the
 * file attached. Documents are worked through in the background, a few at a time, so hundreds can be
 * uploaded at once. Server-only.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import { userContext } from '@/lib/auth/current';
import { DuplicateError, RecordError, saveRecord } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { objects, recordFiles, records } from '@/lib/db/schema';
import { isValidGSTIN } from '@/lib/india';
import { employeeOf } from '@/lib/finance/rules';
import { adminContext, isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU } from '@/lib/finance/system';
import { reportError } from '@/lib/ops/report';
import { aiConfigured, readWithAi, ReadError } from './ai';
import { GSTIN_ONE, readEmbedded, type Embedded } from './embedded';
import { applyTemplate, countBillRead, hintsFor, normName, templateFor, vendorByAlias, type ReadSnapshot, type Template } from './template';
import { EMPTY_READ, type BillRead } from './types';

const WORKERS = 3;
/** A document left "Reading" this long (server restarted mid-read) is read again. */
const STALE_MINUTES = 15;
/** Below this the bill is marked for review. */
const SURE = 0.85;

/* ------------------------------------------------------------------ */
/* Queue                                                                */
/* ------------------------------------------------------------------ */

const g = globalThis as unknown as { __vnrBillQueue?: Map<string, { again: boolean; run: Promise<void> }> };
const runs = (g.__vnrBillQueue ??= new Map());

/** Starts (or nudges) the background reader for a workspace. Resolves when the queue is empty. */
export function kickBillQueue(orgId: string, origin: string): Promise<void> {
  const cur = runs.get(orgId);
  if (cur) {
    cur.again = true;
    return cur.run;
  }
  const state = { again: false, run: Promise.resolve() };
  state.run = (async () => {
    do {
      state.again = false;
      await runQueue(orgId, origin).catch((e) => reportError('bill capture', e, 'queue'));
    } while (state.again);
  })().finally(() => runs.delete(orgId));
  runs.set(orgId, state);
  return state.run;
}

async function docObjectId(orgId: string): Promise<string | null> {
  const db = await getDb();
  const [o] = await db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, orgId), eq(objects.apiName, 'CapturedDocument'))).limit(1);
  return o?.id ?? null;
}

async function runQueue(orgId: string, origin: string) {
  const objectId = await docObjectId(orgId);
  if (!objectId) return;
  const db = await getDb();
  await db
    .update(records)
    .set({ data: sql`${records.data} || '{"status":"Queued"}'::jsonb` })
    .where(
      and(
        eq(records.orgId, orgId),
        eq(records.objectId, objectId),
        sql`${records.data}->>'status' = 'Reading'`,
        sql`${records.updatedAt} < now() - make_interval(mins => ${STALE_MINUTES})`,
      ),
    );

  /** Takes the oldest queued document, marking it Reading in the same statement. */
  const claim = async (): Promise<string | null> => {
    const res = (await db.execute(sql`
      update ${records} set data = ${records.data} || '{"status":"Reading"}'::jsonb, updated_at = now()
      where id = (
        select id from ${records}
        where org_id = ${orgId} and object_id = ${objectId} and is_deleted = false and data->>'status' = 'Queued'
          and exists (select 1 from ${recordFiles} f where f.record_id = ${records}.id)
        order by created_at limit 1 for update skip locked
      )
      returning id`)) as unknown as { rows?: { id: string }[] } | { id: string }[];
    const rows = Array.isArray(res) ? res : (res.rows ?? []);
    return rows[0]?.id ?? null;
  };

  const worker = async () => {
    for (let id = await claim(); id; id = await claim()) {
      try {
        await processDocument(orgId, id, origin);
      } catch (e) {
        reportError('bill capture', e, `document ${id}`);
        await patchData(orgId, id, { status: 'Failed', message: e instanceof Error ? e.message.slice(0, 500) : 'Reading failed' });
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));
}

/* ------------------------------------------------------------------ */
/* One document                                                         */
/* ------------------------------------------------------------------ */

async function actingUser(orgId: string, ownerId: string | null): Promise<CU | null> {
  const cu = ownerId ? await userContext(ownerId, orgId) : null;
  return cu ?? (await adminContext(orgId));
}

async function fileOf(orgId: string, recordId: string) {
  const db = await getDb();
  const [f] = await db
    .select()
    .from(recordFiles)
    .where(and(eq(recordFiles.orgId, orgId), eq(recordFiles.recordId, recordId)))
    .orderBy(asc(recordFiles.createdAt))
    .limit(1);
  return f ?? null;
}

const lower = (v: string) => v.trim().toLowerCase();

async function vendorByGstin(orgId: string, gstin: string | null): Promise<string | null> {
  if (!gstin) return null;
  const [v] = await rawRecords(orgId, 'Vendor', sql`upper(${records.data}->>'gstin') = ${gstin.toUpperCase()}`, 1);
  return v?.id ?? null;
}

async function vendorByEmail(orgId: string, email: string | null): Promise<string | null> {
  const addr = email && /<([^>]+)>/.exec(email)?.[1] ? /<([^>]+)>/.exec(email)![1] : email;
  if (!addr || !addr.includes('@')) return null;
  const [v] = await rawRecords(orgId, 'Vendor', sql`lower(${records.data}->>'email') = ${lower(addr)}`, 1);
  return v?.id ?? null;
}

async function vendorByName(orgId: string, name: string | null): Promise<string | null> {
  const key = normName(name);
  if (key.length < 3) return null;
  const first = (name ?? '').replace(/^m\/s\.?\s*/i, '').trim().split(/\s+/)[0]?.replace(/[%_]/g, '');
  if (!first) return null;
  const list = await rawRecords(orgId, 'Vendor', sql`${records.name} ilike ${`%${first}%`}`, 200);
  return list.find((v) => normName(v.name) === key)?.id ?? null;
}

async function matchVendor(orgId: string, read: BillRead, emailFrom: string | null): Promise<string | null> {
  return (
    (await vendorByGstin(orgId, read.vendorGstin)) ??
    (await vendorByAlias(orgId, read.vendorName, read.vendorGstin)) ??
    (await vendorByName(orgId, read.vendorName)) ??
    (await vendorByEmail(orgId, emailFrom))
  );
}

async function createVendor(cu: CU, read: BillRead): Promise<string | null> {
  if (!read.vendorName) return null;
  const base: Record<string, unknown> = { name: read.vendorName.slice(0, 200) };
  if (read.vendorEmail) base.email = read.vendorEmail;
  if (read.vendorPhone) base.phone = read.vendorPhone;
  if (read.vendorAddress) base.notes = `Address on bill: ${read.vendorAddress}`;
  const withIds = { ...base, ...(read.vendorGstin && GSTIN_ONE.test(read.vendorGstin) ? { gstin: read.vendorGstin } : {}), ...(read.vendorPan ? { pan: read.vendorPan } : {}) };
  for (const input of [withIds, base]) {
    try {
      return (await saveRecord(cu, 'Vendor', null, input, { channel: 'import' })).id;
    } catch (e) {
      if (e instanceof DuplicateError) return null; // a similar vendor exists: let a person choose
      if (!(e instanceof RecordError)) throw e;
    }
  }
  return null;
}

const sum = (...v: (number | null | undefined)[]) => (v.some((x) => typeof x === 'number') ? round2(v.reduce<number>((a, x) => a + (x ?? 0), 0)) : null);

function merged(ai: BillRead | null, emb: Embedded): BillRead {
  const read: BillRead = { ...(ai ?? EMPTY_READ) };
  // Exact values from the file win over what was read visually.
  for (const [k, v] of Object.entries(emb.fields)) if (v !== null && v !== undefined && v !== '') (read as unknown as Record<string, unknown>)[k] = v;
  if (!ai) read.confidence = read.taxableAmount !== null && read.invoiceNumber && read.invoiceDate ? 0.95 : null;
  return read;
}

export async function processDocument(orgId: string, docId: string, origin: string) {
  const doc = await rawRecord(orgId, 'CapturedDocument', docId);
  if (!doc) return;
  const cu = await actingUser(orgId, doc.ownerId);
  if (!cu) throw new Error('No active user to create the bill as.');
  const file = await fileOf(orgId, docId);
  if (!file) return void (await patchData(orgId, docId, { status: 'Failed', message: 'The document has no file.' }));
  const emailFrom = str(doc.data.emailFrom) || null;

  const emb = await readEmbedded(file.content, file.contentType);
  if (doc.data.kind === 'Expense Receipt') return await processReceipt(cu, doc, file, emb, origin);
  // A vendor known from the exact data lets the first read use its template.
  let vendorId = (await vendorByGstin(orgId, emb.fields.vendorGstin ?? null)) ?? (await vendorByEmail(orgId, emailFrom));
  // GSTINs in the PDF's text: the buyer's own GSTIN never matches a vendor, so the first match is the seller.
  for (const gstin of emb.gstins) vendorId ??= await vendorByGstin(orgId, gstin);
  let tpl: Template | null = await templateFor(orgId, vendorId);
  const vendorName = async (id: string | null) => (id ? ((await rawRecord(orgId, 'Vendor', id))?.name ?? '') : '');
  let usedTemplate = false;

  let ai: BillRead | null = null;
  const fileArg = { bytes: file.content, contentType: file.contentType, fileName: file.fileName };
  if (aiConfigured()) {
    try {
      const hints = hintsFor(tpl, await vendorName(vendorId));
      ai = await readWithAi(orgId, fileArg, emb, hints);
      usedTemplate = Boolean(hints);
    } catch (e) {
      if (!(e instanceof ReadError)) throw e;
      if (!emb.sources.length) return void (await patchData(orgId, docId, { status: 'Failed', message: e.message }));
    }
  }
  let read = merged(ai, emb);
  if (!read.isBill) return void (await patchData(orgId, docId, { status: 'Not a Bill', message: read.notes ?? 'This does not look like a supplier bill.', readBy: readBy(emb, ai), extracted: snapshot(read, {}, emb) }));

  const matched = await matchVendor(orgId, read, emailFrom);
  if (matched && matched !== vendorId) {
    vendorId = matched;
    tpl = await templateFor(orgId, vendorId);
    const hints = hintsFor(tpl, await vendorName(vendorId));
    // The vendor turned out to have a learnt template: read again with it.
    if (hints && ai) {
      try {
        ai = await readWithAi(orgId, fileArg, emb, hints);
        read = merged(ai, emb);
        usedTemplate = true;
      } catch (e) {
        if (!(e instanceof ReadError)) throw e;
      }
    }
  }

  const review: string[] = [];
  if (!ai && !aiConfigured()) review.push('AI reading is not set up on this server (ANTHROPIC_API_KEY), so only data embedded in the file was used.');
  if (read.isCreditNote) {
    return void (await patchData(orgId, docId, {
      status: 'Needs Review',
      vendor: vendorId,
      readBy: readBy(emb, ai),
      message: 'This is a credit note from the vendor. Record it as a debit note against the bill it reduces.',
      extracted: snapshot(read, {}, emb),
    }));
  }
  let newVendor = false;
  if (!vendorId) {
    vendorId = await createVendor(cu, read);
    newVendor = Boolean(vendorId);
    if (newVendor) review.push(`New vendor “${read.vendorName}” was added from the bill; check its details.`);
  }

  // A tax total from embedded XML is exact; otherwise add up the split that was read.
  const gst = read.totalTax ?? sum(read.cgst, read.sgst, read.igst, read.cess);
  const taxable = read.taxableAmount ?? (read.totalAmount !== null && gst !== null ? round2(read.totalAmount - gst) : null);
  const proposed: Record<string, unknown> = {
    vendor: vendorId,
    purchaseOrder: await purchaseOrder(orgId, read.poNumber),
    vendorInvoiceNo: read.invoiceNumber,
    billDate: read.invoiceDate,
    dueDate: read.dueDate,
    taxableAmount: taxable,
    gstAmount: gst ?? 0,
    expenseHead: read.expenseHead,
    tdsSection: read.tdsSection ?? 'None',
    tdsRate: null,
    itcEligible: true,
    reverseCharge: read.reverseCharge ?? false,
  };
  applyTemplate(proposed, read, tpl);

  if (read.totalAmount !== null && taxable !== null && Math.abs(taxable + num(proposed.gstAmount) - read.totalAmount) > 1.5)
    review.push(`Taxable value + GST (${round2(taxable + num(proposed.gstAmount))}) differs from the bill total (${read.totalAmount}).`);
  if (read.confidence !== null && read.confidence < SURE) review.push(`The reader was ${Math.round(read.confidence * 100)}% sure of the main details.`);
  if (read.notes) review.push(read.notes);
  if (proposed.tdsSection !== 'None' && proposed.tdsRate === null) review.push(`TDS section ${proposed.tdsSection} was suggested; set the TDS rate.`);

  const extra = await currencyOf(orgId, read.currency);
  const fileUrl = `${origin}/api/files/${file.id}`;
  const base = { readBy: readBy(emb, ai), confidence: read.confidence === null ? null : Math.round(read.confidence * 100), usedTemplate, vendor: vendorId };

  // The same vendor invoice already entered.
  if (vendorId && read.invoiceNumber) {
    const [dup] = await rawRecords(orgId, 'VendorBill', sql`${records.data}->>'vendor' = ${vendorId} and lower(${records.data}->>'vendorInvoiceNo') = ${lower(read.invoiceNumber)}`, 1);
    if (dup) {
      return void (await patchData(orgId, docId, { ...base, status: 'Duplicate', vendorBill: dup.id, message: `Invoice ${read.invoiceNumber} from this vendor is already entered as ${dup.name}.`, extracted: snapshot(read, proposed, emb) }));
    }
  }

  const missing = [!vendorId && 'vendor', !read.invoiceNumber && 'invoice number', !read.invoiceDate && 'bill date', taxable === null && 'taxable value'].filter(Boolean);
  if (missing.length) {
    return void (await patchData(orgId, docId, { ...base, status: 'Needs Review', message: [`Couldn't read the ${missing.join(', ')}. Create the bill by hand from this document.`, ...review].join('\n'), extracted: snapshot(read, proposed, emb) }));
  }

  const input: Record<string, unknown> = {
    ...Object.fromEntries(Object.entries(proposed).filter(([, v]) => v !== null && v !== undefined)),
    ...extra,
    status: 'Draft',
    billCopy: fileUrl,
    sourceDocument: docId,
    notes: billNotes(doc.name, read),
  };
  try {
    const { id: billId } = await saveRecord(cu, 'VendorBill', null, input, { channel: 'import', allowDuplicates: true });
    if (tpl) await countBillRead(orgId, tpl, (await rawRecord(orgId, 'BillTemplate', tpl.id))?.data ?? null);
    await patchData(orgId, docId, {
      ...base,
      status: review.length || newVendor ? 'Needs Review' : 'Bill Created',
      vendorBill: billId,
      message: review.join('\n') || null,
      extracted: snapshot(read, proposed, emb),
    });
  } catch (e) {
    if (!(e instanceof RecordError)) throw e;
    const why = Object.values(e.fieldErrors).join(' ') || e.message;
    await patchData(orgId, docId, { ...base, status: 'Needs Review', message: [`The bill could not be saved: ${why}`, ...review].join('\n'), extracted: snapshot(read, proposed, emb) });
  }
}

/* ------------------------------------------------------------------ */
/* Expense receipts                                                     */
/* ------------------------------------------------------------------ */

const CATEGORY_WORDS: [string, RegExp][] = [
  ['Fuel', /petrol|diesel|fuel|filling station|hpcl|bpcl|indian oil|iocl|shell|nayara|\bcng\b/i],
  ['Lodging', /hotel|lodge|resort|\binn\b|\bstay\b|\boyo\b|guest ?house|residency/i],
  ['Local Conveyance', /uber|\bola\b|rapido|taxi|\bcab\b|auto ?rickshaw|metro|parking|toll|fastag|bus pass/i],
  ['Travel', /airline|airways|indigo|vistara|akasa|spicejet|irctc|railway|train|flight|boarding|redbus|makemytrip|goibibo|yatra|cleartrip/i],
  ['Food & Meals', /restaurant|cafe|café|swiggy|zomato|dhaba|kitchen|bakery|food|meals|canteen|biryani|pizza|coffee/i],
  ['Mobile & Internet', /airtel|\bjio\b|vodafone|\bvi\b|bsnl|broadband|internet|recharge|fibernet/i],
  ['Courier', /courier|blue ?dart|dtdc|delhivery|india post|speed post|fedex|\bdhl\b|ekart/i],
  ['Office Supplies', /stationery|printing|xerox|office|amazon|flipkart|supplies/i],
];

/** A category for an expense from the merchant and what was bought. */
function categoryFor(read: BillRead): string {
  const text = [read.vendorName, ...read.lineItems.map((l) => l.description)].filter(Boolean).join(' ');
  return CATEGORY_WORDS.find(([, re]) => re.test(text))?.[0] ?? 'Other';
}

async function processReceipt(
  cu: CU,
  doc: { id: string; name: string; ownerId: string | null; data: Record<string, unknown> },
  file: { id: string; content: Buffer; contentType: string; fileName: string },
  emb: Embedded,
  origin: string,
) {
  const orgId = cu.org.id;
  let ai: BillRead | null = null;
  if (aiConfigured()) {
    try {
      ai = await readWithAi(orgId, { bytes: file.content, contentType: file.contentType, fileName: file.fileName }, emb, null, 'receipt');
    } catch (e) {
      if (!(e instanceof ReadError)) throw e;
      if (!emb.sources.length) return void (await patchData(orgId, doc.id, { status: 'Failed', message: e.message }));
    }
  }
  const read = merged(ai, emb);
  const gst = read.totalTax ?? sum(read.cgst, read.sgst, read.igst, read.cess);
  const amount = read.totalAmount ?? (read.taxableAmount !== null ? round2(read.taxableAmount + (gst ?? 0)) : null);
  const employee = isId(doc.data.employee) ? doc.data.employee : ((await employeeOf(orgId, doc.ownerId ?? cu.user.id))?.id ?? null);
  const base = { readBy: readBy(emb, ai), confidence: read.confidence === null ? null : Math.round(read.confidence * 100), employee };
  const review: string[] = [];
  if (!ai && !aiConfigured()) review.push('AI reading is not set up on this server (ANTHROPIC_API_KEY), so only data embedded in the file was used.');
  if (!read.isBill && ai) review.push(read.notes ?? 'This may not be a receipt.');
  if (read.confidence !== null && read.confidence < SURE) review.push(`The reader was ${Math.round(read.confidence * 100)}% sure of the details.`);
  if (read.notes && read.isBill) review.push(read.notes);
  if (!employee) review.push('No employee record is linked to the person who sent this receipt; pick the employee on the expense.');
  const proposed: Record<string, unknown> = {
    employee,
    expenseDate: read.invoiceDate ?? isoDay(),
    category: categoryFor(read),
    amount,
    gstAmount: gst || null,
    vendorGstin: read.vendorGstin && isValidGSTIN(read.vendorGstin) ? read.vendorGstin : null,
    merchant: read.vendorName,
    billNumber: read.invoiceNumber,
  };
  if (amount === null) {
    return void (await patchData(orgId, doc.id, { ...base, status: 'Needs Review', message: ["Couldn't read the amount. Add the expense by hand from this receipt.", ...review].join('\n'), extracted: snapshot(read, proposed, emb) }));
  }
  if (!read.invoiceDate) review.push('No date was found on the receipt; today was used.');
  if (read.vendorGstin && !proposed.vendorGstin) review.push(`The GSTIN read from the receipt (${read.vendorGstin}) is not a valid GSTIN, so no input tax credit is taken; check the receipt.`);
  const what = read.lineItems.map((l) => l.description).filter(Boolean).slice(0, 3).join(', ');
  try {
    const { id: expense } = await saveRecord(
      cu,
      'Expense',
      null,
      {
        ...Object.fromEntries(Object.entries(proposed).filter(([, v]) => v !== null && v !== undefined)),
        billCopy: `${origin}/api/files/${file.id}`,
        sourceDocument: doc.id,
        description: (what || str(doc.data.emailSubject) || '').slice(0, 250) || undefined,
      },
      { channel: 'import', skipDuplicateCheck: true },
    );
    await patchData(orgId, doc.id, { ...base, status: review.length ? 'Needs Review' : 'Expense Created', expense, message: review.join('\n') || null, extracted: snapshot(read, proposed, emb) });
  } catch (e) {
    if (!(e instanceof RecordError)) throw e;
    const why = Object.values(e.fieldErrors).join(' ') || e.message;
    await patchData(orgId, doc.id, { ...base, status: 'Needs Review', message: [`The expense could not be saved: ${why}`, ...review].join('\n'), extracted: snapshot(read, proposed, emb) });
  }
}

function readBy(emb: Embedded, ai: BillRead | null): string {
  const parts = emb.sources.filter((s) => s !== 'PDF text');
  if (ai) parts.push('AI');
  return parts.join(' + ') || (emb.sources.length ? 'PDF text' : 'Nothing readable');
}

function snapshot(read: BillRead, proposed: Record<string, unknown>, emb: Embedded): string {
  const snap: ReadSnapshot = { read, proposed, sources: emb.sources };
  return JSON.stringify(snap);
}

async function purchaseOrder(orgId: string, po: string | null): Promise<string | null> {
  if (!po) return null;
  const [r] = await rawRecords(orgId, 'PurchaseOrder', sql`lower(${records.name}) = ${lower(po)}`, 1);
  return r?.id ?? null;
}

async function currencyOf(orgId: string, code: string | null): Promise<Record<string, unknown>> {
  if (!code || code === 'INR') return {};
  const [c] = await rawRecords(orgId, 'Currency', sql`upper(${records.data}->>'code') = ${code}`, 1);
  return c ? { currency: c.id } : {};
}

function billNotes(docName: string, read: BillRead): string {
  const lines = [`Read from ${docName}${read.irn ? ` · IRN ${read.irn}` : ''}.`];
  for (const l of read.lineItems.slice(0, 30)) {
    const qty = l.quantity !== null ? `${l.quantity} × ${l.rate ?? '?'}` : '';
    lines.push(`• ${l.description ?? 'Item'}${l.hsn ? ` (HSN/SAC ${l.hsn})` : ''}${qty ? ` — ${qty}` : ''}${l.amount !== null ? ` = ${l.amount}` : ''}${l.gstRate !== null ? ` @ ${l.gstRate}% GST` : ''}`);
  }
  if (read.lineItems.length > 30) lines.push(`…and ${read.lineItems.length - 30} more lines.`);
  return lines.join('\n').slice(0, 30_000);
}

/** Documents waiting to be read in a workspace (for the Scan Bills page). */
export async function queuedCount(orgId: string): Promise<number> {
  const rows = await rawRecords(orgId, 'CapturedDocument', sql`${records.data}->>'status' in ('Queued', 'Reading')`, 1000);
  return rows.length;
}

