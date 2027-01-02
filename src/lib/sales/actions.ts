'use server';

/**
 * Sales actions from record pages and the call queue: follow a record, email with a template, turn a
 * quotation into a sales order, make product variants, redeem loyalty points, enrich an enquiry and
 * log a queued call (rescheduled automatically when nobody answered).
 */
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { sql } from 'drizzle-orm';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { act } from '@/lib/data/once';
import { recordFor } from '@/lib/data/record-guard';
import { deleteRecord, getRecord, RecordError, saveRecord } from '@/lib/data/records';
import { records } from '@/lib/db/schema';
import { isId, isoDay, num, rawRecords, str } from '@/lib/finance/system';
import { describeObject } from '@/lib/metadata/describe';
import { CALL_OUTCOMES } from '@/lib/metadata/standard-objects';
import { allowedFrom, routeTemplate, type RoutedEmail } from '@/lib/templates/email-routing';
import { reportError } from '@/lib/ops/report';
import { documentEmail, isFollowing } from './rules';
import { enrichFromEmail } from './enrich';
import { dispatchOrder, type DispatchInput } from './fulfil';
import { convertQuotation } from './orders';

export type ActionResult = { ok: true; href?: string; message?: string } | { ok: false; error: string };

const SAFE = /^[A-Za-z0-9_]+$/;
const APP = /^\/app\/[A-Za-z0-9_-]+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function run(fn: () => Promise<ActionResult>): Promise<ActionResult> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: e.message };
    throw e;
  }
}

/* ------------------------------------------------------------------ */
/* Follow                                                              */
/* ------------------------------------------------------------------ */

/** Follow or stop following a record: followers are emailed when its stage or status changes. */
export async function toggleFollow(appHref: string, object: string, id: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !SAFE.test(object) || !isId(id)) return { ok: false, error: 'Invalid request' };
  return run(async () => {
    const { record } = await getRecord(cu, object, id);
    const existing = await isFollowing(cu.user.id, cu.org.id, object, id);
    if (existing) await deleteRecord(cu, 'RecordFollow', existing.id);
    else await saveRecord(cu, 'RecordFollow', null, { user: cu.user.id, relatedObject: object, relatedId: id, recordName: str(record.values.name).slice(0, 255) }, { quiet: true, skipDuplicateCheck: true });
    revalidatePath(`${appHref}/${object}/${id}`);
    return { ok: true, message: existing ? 'Unfollowed' : 'Following' };
  });
}

/* ------------------------------------------------------------------ */
/* Email with a template                                               */
/* ------------------------------------------------------------------ */

/** Templates for an object, and who the email would go to. */
export async function templateChoices(object: string, id: string) {
  const cu = await requireUser();
  if (!SAFE.test(object) || !isId(id)) return { templates: [], to: '' };
  const { record } = await getRecord(cu, object, id);
  const templates = (await rawRecords(cu.org.id, 'EmailTemplate', sql`${records.data}->>'relatedObject' = ${object}`, 200))
    .filter((t) => t.data.isActive !== false)
    .map((t) => ({ id: t.id, name: t.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { templates, to: (await documentEmail(cu.org.id, record.values)) ?? '' };
}

/** The template filled in for this record, with its recipients and sender, to check before sending. */
export async function previewTemplate(object: string, id: string, templateId: string): Promise<RoutedEmail | null> {
  const cu = await requireUser();
  if (!SAFE.test(object) || !isId(id) || !isId(templateId)) return null;
  const obj = await describeObject(cu.org.id, object);
  const t = await recordFor(cu, 'EmailTemplate', templateId);
  if (!obj || !t) return null;
  const { record } = await getRecord(cu, object, id);
  return routeTemplate(cu, obj, id, record.values, t);
}

/** Sends the (possibly edited) email and logs it on the record as a completed email follow-up. */
export async function sendRecordEmail(
  appHref: string,
  object: string,
  id: string,
  input: { to: string; cc?: string; bcc?: string; subject: string; body: string; templateId?: string },
): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !SAFE.test(object) || !isId(id)) return { ok: false, error: 'Invalid request' };
  const list = (s: string | undefined) =>
    (s ?? '')
      .split(/[,;\s]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  const to = list(input.to).slice(0, 10);
  const cc = list(input.cc).slice(0, 10);
  const bcc = list(input.bcc).slice(0, 10);
  if (!to.length || ![...to, ...cc, ...bcc].every((t) => EMAIL_RE.test(t))) return { ok: false, error: 'Enter valid email addresses' };
  const subject = input.subject.trim().slice(0, 255);
  const body = input.body.trim().slice(0, 20000);
  if (!subject || !body) return { ok: false, error: 'Write a subject and a message' };
  return run(async () => {
    const { record } = await getRecord(cu, object, id);
    // The template's sender: its name (merge fields filled), Send From when it is a workspace address, Reply-To.
    const t = isId(input.templateId) ? await recordFor(cu, 'EmailTemplate', input.templateId) : null;
    const obj = t ? await describeObject(cu.org.id, object) : null;
    const routed = t && obj ? await routeTemplate(cu, obj, id, record.values, t) : null;
    const { sendEmail } = await import('@/lib/automation/senders');
    const r = await sendEmail({
      org: cu.org.id,
      fromName: routed?.fromName || cu.user.name || cu.org.name,
      fromAddress: allowedFrom(cu, t?.data.fromAddress),
      replyTo: routed?.replyTo || cu.user.email,
      to,
      cc,
      bcc,
      subject,
      text: body,
    });
    if (r.status === 'failed') return { ok: false, error: r.message ?? 'The email could not be sent' };
    await saveRecord(cu, 'FollowUp', null, {
      name: `Emailed: ${subject}`.slice(0, 255),
      type: 'Email',
      status: 'Completed',
      dueDate: isoDay(),
      relatedObject: object,
      relatedId: id,
      contact: isId(record.values.contact) ? record.values.contact : isId(record.values.primaryContact) ? record.values.primaryContact : undefined,
      comments: `To ${to.join(', ')}${cc.length ? `\nCC ${cc.join(', ')}` : ''}\n\n${body}`.slice(0, 5000),
    });
    revalidatePath(`${appHref}/${object}/${id}`);
    return { ok: true, message: r.status === 'skipped' ? 'Logged. Email is not set up on this server, so nothing was sent.' : `Sent to ${to.join(', ')}` };
  });
}

/* ------------------------------------------------------------------ */
/* Quotation → sales order                                              */
/* ------------------------------------------------------------------ */

/** One click: an accepted (or sent) quotation becomes a draft sales order with the same lines, optional extras left out. */
export async function quotationToOrder(appHref: string, quotationId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(quotationId)) return { ok: false, error: 'Invalid request' };
  if (!objectAccess(cu, 'SalesOrder').create) return { ok: false, error: "You can't create sales orders" };
  return run(async () => {
    const r = await convertQuotation(cu, quotationId);
    if (!r.ok) return r;
    revalidatePath(`${appHref}/Quotation/${quotationId}`);
    return { ok: true, href: `${appHref}/SalesOrder/${r.id}` };
  });
}

/** Dispatches all or part of an order from a warehouse: stock goes out (kits as their components) and the order's lines and status follow. */
export async function dispatchSalesOrder(appHref: string, orderId: string, input: DispatchInput, requestKey?: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(orderId) || !isId(input?.warehouse)) return { ok: false, error: !isId(input?.warehouse) ? 'Choose the warehouse it goes from' : 'Invalid request' };
  if (!objectAccess(cu, 'StockMove').create) return { ok: false, error: "You can't record stock movements" };
  const quantities: Record<string, number> = {};
  for (const [k, q] of Object.entries(input.quantities ?? {}).slice(0, 500)) if (isId(k) && Number.isFinite(q) && q > 0) quantities[k] = q;
  const sent: DispatchInput = { warehouse: input.warehouse, quantities, trackingNumber: typeof input.trackingNumber === 'string' ? input.trackingNumber : undefined, packages: Number(input.packages) || undefined };
  return act<ActionResult>(cu, requestKey, `dispatch ${orderId}`, sent, async () => {
    const r = await dispatchOrder(cu, orderId, sent);
    if (!r.ok) return r;
    revalidatePath(`${appHref}/SalesOrder/${orderId}`);
    return { ok: true, message: `Dispatched: ${r.moves} stock movement${r.moves === 1 ? '' : 's'}` };
  });
}

/** Sales order → draft invoice (ordered or delivered quantities, per the order's invoice policy). */
export async function orderToInvoice(appHref: string, orderId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(orderId)) return { ok: false, error: 'Invalid request' };
  if (!objectAccess(cu, 'Invoice').create) return { ok: false, error: "You can't create invoices" };
  return run(async () => {
    const { record: so } = await getRecord(cu, 'SalesOrder', orderId);
    const { draftInvoiceFrom } = await import('@/lib/finance/draft-invoice');
    const r = await draftInvoiceFrom(cu, 'SalesOrder', orderId, so.values);
    if (!r.ok) return { ok: false, error: r.reason };
    return { ok: true, href: `${appHref}/Invoice/${r.id}` };
  });
}

/* ------------------------------------------------------------------ */
/* Variants                                                            */
/* ------------------------------------------------------------------ */

/** "Size: S, M, L; Colour: Red, Blue" → [["Size", ["S","M","L"]], ["Colour", ["Red","Blue"]]]. */
function parseAttributes(text: string): [string, string[]][] {
  return text
    .split(';')
    .map((part) => {
      const [k, vs = ''] = part.split(':');
      return [k.trim(), vs.split(',').map((v) => v.trim()).filter(Boolean)] as [string, string[]];
    })
    .filter(([k, vs]) => k && vs.length);
}

/** One product per combination of the main product's variant options; those already made are kept. */
export async function makeVariants(appHref: string, productId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(productId)) return { ok: false, error: 'Invalid request' };
  if (!objectAccess(cu, 'Product').create) return { ok: false, error: "You can't create products" };
  return run(async () => {
    const { record: p } = await getRecord(cu, 'Product', productId);
    const attrs = parseAttributes(str(p.values.variantAttributes));
    if (!attrs.length) return { ok: false, error: 'Fill in Variant Options first, e.g. "Size: S, M, L; Colour: Red, Blue"' };
    // Counted before they are made: a few long lists multiply into millions.
    const count = attrs.reduce((n, [, vs]) => n * vs.length, 1);
    if (count > 100) return { ok: false, error: `That makes ${count.toLocaleString('en-IN')} variants; 100 at most at a time` };
    let combos: string[][] = [[]];
    for (const [, vs] of attrs) combos = combos.flatMap((c) => vs.map((v) => [...c, v]));
    const have = new Set((await rawRecords(cu.org.id, 'Product', sql`${records.data}->>'variantOf' = ${productId}`, 1000)).map((r) => str(r.data.variantValues)));
    const copy = ['productType', 'category', 'brand', 'hsnCode', 'gstRate', 'unit', 'mrp', 'listPrice', 'costPrice', 'weightKg', 'packUnit', 'unitsPerPack', 'invoicePolicy', 'description'];
    let made = 0;
    for (const combo of combos) {
      const label = combo.map((v, i) => `${attrs[i][0]}: ${v}`).join('; ');
      if (have.has(label)) continue;
      const data: Record<string, unknown> = { name: `${str(p.values.name)} (${combo.join(', ')})`.slice(0, 255), variantOf: productId, variantValues: label, isActive: true };
      for (const k of copy) if (p.values[k] !== null && p.values[k] !== undefined && p.values[k] !== '') data[k] = p.values[k];
      if (str(p.values.sku)) data.sku = `${str(p.values.sku)}-${combo.map((v) => v.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase()).join('-')}`.slice(0, 255);
      await saveRecord(cu, 'Product', null, data, { skipDuplicateCheck: true });
      made++;
    }
    revalidatePath(`${appHref}/Product/${productId}`);
    return { ok: true, message: made ? `Made ${made} variant${made === 1 ? '' : 's'}` : 'Every variant already exists' };
  });
}

/** Variant grid: quantities per variant of a product added as lines on a quotation or order. */
export async function addVariantLines(appHref: string, object: 'Quotation' | 'SalesOrder' | 'PurchaseOrder', docId: string, quantities: Record<string, number>): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !['Quotation', 'SalesOrder', 'PurchaseOrder'].includes(object) || !isId(docId)) return { ok: false, error: 'Invalid request' };
  const entries = Object.entries(quantities).filter(([id, q]) => isId(id) && Number.isFinite(q) && q > 0);
  if (!entries.length) return { ok: false, error: 'Enter a quantity for at least one variant' };
  return run(async () => {
    await getRecord(cu, object, docId);
    const lineApi = object === 'Quotation' ? 'QuotationLine' : object === 'PurchaseOrder' ? 'PurchaseOrderLine' : 'SalesOrderLine';
    const field = object === 'Quotation' ? 'quotation' : object === 'PurchaseOrder' ? 'purchaseOrder' : 'salesOrder';
    for (const [product, quantity] of entries.slice(0, 200)) await saveRecord(cu, lineApi, null, { [field]: docId, product, quantity });
    revalidatePath(`${appHref}/${object}/${docId}`);
    return { ok: true, message: `Added ${entries.length} line${entries.length === 1 ? '' : 's'}` };
  });
}

/* ------------------------------------------------------------------ */
/* Loyalty                                                             */
/* ------------------------------------------------------------------ */

/** Points → eWallet credit for the customer (their open eWallet is topped up by a new card entry). */
export async function redeemPoints(appHref: string, customerId: string, points: number): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(customerId) || !Number.isInteger(points) || points <= 0) return { ok: false, error: 'Enter whole points to redeem' };
  const loyalty = cu.org.settings?.sales?.loyalty;
  if (!loyalty?.enabled) return { ok: false, error: 'Loyalty points are off (Settings → Sales)' };
  if (!objectAccess(cu, 'GiftCard').create || !objectAccess(cu, 'LoyaltyEntry').create) return { ok: false, error: "You can't redeem points" };
  return run(async () => {
    const { record: c } = await getRecord(cu, 'Customer', customerId);
    if (num(c.values.loyaltyPoints) < points) return { ok: false, error: `${str(c.values.name)} has ${num(c.values.loyaltyPoints)} points` };
    const value = Math.round(points * num(loyalty.pointValue || 1) * 100) / 100;
    const code = `EW-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const card = await saveRecord(cu, 'GiftCard', null, { code, kind: 'eWallet', customer: customerId, initialValue: value, status: 'Active' }, { skipDuplicateCheck: true });
    await saveRecord(cu, 'LoyaltyEntry', null, { customer: customerId, entryType: 'Redeemed', points: -points, giftCard: card.id, entryDate: isoDay() }, { skipDuplicateCheck: true });
    revalidatePath(`${appHref}/Customer/${customerId}`);
    return { ok: true, href: `${appHref}/GiftCard/${card.id}`, message: `${points} points redeemed` };
  });
}

/* ------------------------------------------------------------------ */
/* Enrichment                                                          */
/* ------------------------------------------------------------------ */

/** Fills an enquiry's blanks from its email's company domain: website, company name, LinkedIn page. */
export async function enrichEnquiry(appHref: string, id: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(id)) return { ok: false, error: 'Invalid request' };
  return run(async () => {
    const { record } = await getRecord(cu, 'Enquiry', id);
    const found = await enrichFromEmail(str(record.values.email));
    if (!found) return { ok: false, error: 'Nothing to find: the email is blank or from a personal mail service' };
    const patch: Record<string, unknown> = {};
    const obj = await describeObject(cu.org.id, 'Enquiry');
    if (obj?.byApi.website && !str(record.values.website)) patch.website = found.website;
    if (!str(record.values.company) || /^(unknown|-|na|n\/a)$/i.test(str(record.values.company))) patch.company = found.company;
    if (!str(record.values.linkedin) && found.linkedin) patch.linkedin = found.linkedin;
    const notes = [found.title && `Website: ${found.title}`, found.description].filter(Boolean).join('\n');
    if (notes && !str(record.values.description).includes(notes)) patch.description = [str(record.values.description), `From ${found.website}:\n${notes}`].filter(Boolean).join('\n\n').slice(0, 5000);
    if (!Object.keys(patch).length) return { ok: true, message: 'Nothing new found' };
    await saveRecord(cu, 'Enquiry', id, patch);
    revalidatePath(`${appHref}/Enquiry/${id}`);
    return { ok: true, message: `Filled in ${Object.keys(patch).join(', ')}` };
  });
}

/* ------------------------------------------------------------------ */
/* Call queue                                                          */
/* ------------------------------------------------------------------ */

const NOT_REACHED = ['Busy', 'No Answer', 'Switched Off', 'Call Back Later'];

/** Logs a queued call; when nobody answered it is queued again (next working day unless a time is given) and, if asked, the customer gets an email. */
export async function logQueuedCall(
  appHref: string,
  followUpId: string,
  input: { outcome: string; notes?: string; nextAt?: string; emailTemplate?: string },
): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(followUpId)) return { ok: false, error: 'Invalid request' };
  if (!CALL_OUTCOMES.some((o) => o.value === input.outcome)) return { ok: false, error: 'Choose how the call went' };
  if (input.nextAt && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input.nextAt)) return { ok: false, error: 'Choose a valid time for the next call' };
  return run(async () => {
    const { record: f } = await getRecord(cu, 'FollowUp', followUpId);
    const notes = (input.notes || '').trim().slice(0, 5000);
    await saveRecord(cu, 'FollowUp', followUpId, {
      status: 'Completed',
      callOutcome: input.outcome,
      comments: [str(f.values.comments), notes].filter(Boolean).join('\n\n') || undefined,
    });
    const link = { relatedObject: f.values.relatedObject, relatedId: f.values.relatedId, contact: f.values.contact };
    let message = 'Call logged';
    const failed = NOT_REACHED.includes(input.outcome);
    if (input.nextAt || failed) {
      let due = input.nextAt?.slice(0, 10);
      let reminder = input.nextAt ? new Date(`${input.nextAt}:00+05:30`).toISOString() : undefined;
      if (!due) {
        // Next working day (India time), same time of day.
        const IST = 330 * 60_000;
        const d = new Date(Date.now() + IST);
        do d.setUTCDate(d.getUTCDate() + 1);
        while (d.getUTCDay() === 0);
        due = d.toISOString().slice(0, 10);
        reminder = new Date(d.getTime() - IST).toISOString();
      }
      const name = str(f.values.name).replace(/^(Call back|Follow up|Call):\s*/i, '');
      await saveRecord(cu, 'FollowUp', null, { ...link, name: `${failed ? 'Call back' : 'Call'}: ${name}`.slice(0, 255), type: 'Call', status: 'Open', priority: f.values.priority, dueDate: due, reminderAt: reminder });
      message = `Call logged · next call on ${due}`;
    }
    // Email the customer when the call didn't go through.
    if (failed && isId(input.emailTemplate) && typeof f.values.relatedObject === 'string' && isId(f.values.relatedId)) {
      const obj = await describeObject(cu.org.id, f.values.relatedObject);
      const t = await recordFor(cu, 'EmailTemplate', input.emailTemplate);
      if (obj && t) {
        const { record: rel } = await getRecord(cu, obj.apiName, f.values.relatedId);
        const to = await documentEmail(cu.org.id, rel.values);
        if (to) {
          const { renderTemplate } = await import('@/lib/automation/engine');
          const { sendEmail } = await import('@/lib/automation/senders');
          const subject = await renderTemplate(cu, obj, rel.id, rel.values, str(t.data.subject));
          const text = await renderTemplate(cu, obj, rel.id, rel.values, str(t.data.body));
          await saveRecord(cu, 'FollowUp', null, { ...link, name: `Emailed: ${subject}`.slice(0, 255), type: 'Email', status: 'Completed', dueDate: isoDay(), comments: `To ${to}\n\n${text}`.slice(0, 5000) });
          after(() => sendEmail({ org: cu.org.id, fromName: cu.user.name || cu.org.name, replyTo: cu.user.email, to: [to], subject, text }).then((r) => {
            if (r.status === 'failed') reportError('call email', r.message);
          }));
          message += ` · emailed ${to}`;
        } else message += ' · no email address to write to';
      }
    }
    revalidatePath(`${appHref}/calls`);
    return { ok: true, message };
  });
}
