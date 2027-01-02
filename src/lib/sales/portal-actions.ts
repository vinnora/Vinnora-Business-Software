'use server';

/**
 * What a customer can do on a quotation link without signing in: add optional extras, enter a coupon,
 * change quantities (when allowed in Settings → Sales), and accept it with their name and a drawn
 * signature. The link's signature (see crm/share-link) is the permission. With "pay when they accept"
 * the order is confirmed and the invoice issued at once and the customer goes on to pay; otherwise
 * the salesperson gets a follow-up to confirm the order.
 */
import { revalidatePath } from 'next/cache';
import { openShareToken, sharePath } from '@/lib/crm/share-link';
import { getRecord, RecordError, saveRecord } from '@/lib/data/records';
import { isId, isoDay, patchData, rawRecord, str, type CU } from '@/lib/finance/system';
import { reportError } from '@/lib/ops/report';

export type PortalResult = { ok: true; message: string; payUrl?: string } | { ok: false; error: string };

const MAX_SIGNATURE = 150_000;

async function openQuote(token: string) {
  const doc = await openShareToken(token);
  if (!doc || doc.object !== 'Quotation') return null;
  const { record } = await getRecord(doc.cu, 'Quotation', doc.id);
  return { ...doc, record };
}

const acceptable = (v: Record<string, unknown>) => v.status === 'Sent' && (!str(v.validUntil) || str(v.validUntil) >= isoDay());

export async function addOptionalExtra(token: string, lineId: string, add: boolean): Promise<PortalResult> {
  if (!isId(lineId)) return { ok: false, error: 'Invalid request' };
  try {
    const q = await openQuote(token);
    if (!q) return { ok: false, error: 'This link is no longer valid' };
    if (!acceptable(q.record.values)) return { ok: false, error: 'This quotation can no longer be changed' };
    // eslint-disable-next-line no-restricted-syntax -- The customer’s own link: the line must belong to its quotation.
    const line = await rawRecord(q.cu.org.id, 'QuotationLine', lineId);
    if (!line || line.data.quotation !== q.id) return { ok: false, error: 'Invalid request' };
    // Only lines offered as extras can be added or taken off again.
    if (line.data.offeredOptional !== true && line.data.isOptional !== true) return { ok: false, error: 'This line is not optional' };
    await patchData(q.cu.org.id, lineId, { isOptional: !add, offeredOptional: true });
    // Freight and warnings follow the lines.
    const { refreshDocument } = await import('./rules');
    await refreshDocument(q.cu, 'Quotation', q.id);
    revalidatePath(`/d/${token}`);
    return { ok: true, message: add ? 'Added to your quotation' : 'Removed' };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: e.message };
    throw e;
  }
}

const portalOf = (cu: CU) => {
  const p = cu.org.settings?.sales?.portal;
  return { coupons: p?.coupons !== false, editQuantities: Boolean(p?.editQuantities), payOnAccept: Boolean(p?.payOnAccept) };
};

/** A coupon code entered by the customer: checked like one typed in by staff, then its discount goes on the lines. */
export async function applyQuoteCoupon(token: string, code: string): Promise<PortalResult> {
  const c = String(code ?? '').trim().slice(0, 50);
  if (!/^[A-Za-z0-9_-]{2,50}$/.test(c)) return { ok: false, error: 'Enter the coupon code' };
  try {
    const q = await openQuote(token);
    if (!q) return { ok: false, error: 'This link is no longer valid' };
    if (!portalOf(q.cu).coupons) return { ok: false, error: 'Coupons can’t be entered here' };
    if (!acceptable(q.record.values)) return { ok: false, error: 'This quotation can no longer be changed' };
    if (str(q.record.values.couponCode)) return { ok: false, error: `Coupon ${str(q.record.values.couponCode)} is already applied` };
    await saveRecord(q.cu, 'Quotation', q.id, { couponCode: c });
    revalidatePath(`/d/${token}`);
    return { ok: true, message: 'Coupon applied' };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors ?? {})[0] ?? e.message };
    throw e;
  }
}

/** The customer changes how many they want of a line (not below one). */
export async function changeQuoteQuantity(token: string, lineId: string, quantity: number): Promise<PortalResult> {
  if (!isId(lineId) || !Number.isFinite(quantity) || quantity < 1 || quantity > 1_000_000) return { ok: false, error: 'Enter a quantity of at least 1' };
  try {
    const q = await openQuote(token);
    if (!q) return { ok: false, error: 'This link is no longer valid' };
    if (!portalOf(q.cu).editQuantities) return { ok: false, error: 'Quantities can’t be changed here; please contact us' };
    if (!acceptable(q.record.values)) return { ok: false, error: 'This quotation can no longer be changed' };
    // eslint-disable-next-line no-restricted-syntax -- The customer’s own link: the line must belong to its quotation.
    const line = await rawRecord(q.cu.org.id, 'QuotationLine', lineId);
    if (!line || line.data.quotation !== q.id || line.data.isOptional === true) return { ok: false, error: 'Invalid request' };
    await saveRecord(q.cu, 'QuotationLine', lineId, { quantity: Math.round(quantity * 1000) / 1000 });
    revalidatePath(`/d/${token}`);
    return { ok: true, message: 'Quantity updated' };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors ?? {})[0] ?? e.message };
    throw e;
  }
}

/** Confirms the accepted quotation's order and issues its invoice, for the customer to pay now. Null when it can't. */
async function orderAndInvoice(cu: CU, quotationId: string): Promise<{ orderId: string; invoiceId: string } | null> {
  const { convertQuotation } = await import('./orders');
  const conv = await convertQuotation(cu, quotationId);
  if (!conv.ok) return null;
  await saveRecord(cu, 'SalesOrder', conv.id, { status: 'Confirmed' });
  const { record: so } = await getRecord(cu, 'SalesOrder', conv.id);
  const { draftInvoiceFrom } = await import('@/lib/finance/draft-invoice');
  const inv = await draftInvoiceFrom(cu, 'SalesOrder', conv.id, { ...so.values, invoicePolicy: 'Ordered Quantity' });
  if (!inv.ok) return null;
  await saveRecord(cu, 'Invoice', inv.id, { status: 'Issued' });
  return { orderId: conv.id, invoiceId: inv.id };
}

export async function acceptQuotation(token: string, input: { name: string; signature: string; agree: boolean }): Promise<PortalResult> {
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) return { ok: false, error: 'Type your full name' };
  if (!input.agree) return { ok: false, error: 'Tick the box to accept the quotation and its terms' };
  const signature = input.signature && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(input.signature) && input.signature.length <= MAX_SIGNATURE ? input.signature : '';
  if (!signature) return { ok: false, error: 'Sign in the box, or type your name.' };
  try {
    const q = await openQuote(token);
    if (!q) return { ok: false, error: 'This link is no longer valid' };
    if (q.record.values.status === 'Accepted') return { ok: true, message: 'Already accepted. Thank you!' };
    if (!acceptable(q.record.values)) return { ok: false, error: 'This quotation has expired or is no longer open. Please contact us for a fresh one.' };
    await saveRecord(q.cu, 'Quotation', q.id, { status: 'Accepted' });
    await patchData(q.cu.org.id, q.id, { signedBy: name, signedAt: new Date().toISOString(), signature });
    if (portalOf(q.cu).payOnAccept) {
      let done: Awaited<ReturnType<typeof orderAndInvoice>> = null;
      try {
        done = await orderAndInvoice(q.cu, q.id);
      } catch (e) {
        if (!(e instanceof RecordError)) throw e;
        reportError('quote accept', e, 'order and invoice');
      }
      if (done) {
        await saveRecord(
          q.cu,
          'FollowUp',
          null,
          { name: `Accepted online by ${name}: order confirmed, invoice issued and awaiting payment`.slice(0, 255), type: 'To-do', status: 'Open', priority: 'Normal', dueDate: isoDay(), relatedObject: 'SalesOrder', relatedId: done.orderId, ownerId: q.record.values.ownerId },
          { quiet: true, skipDuplicateCheck: true },
        );
        revalidatePath(`/d/${token}`);
        return { ok: true, message: 'Thank you! Your order is confirmed. You can pay for it now.', payUrl: `${sharePath('Invoice', done.invoiceId)}/pay` };
      }
    }
    await saveRecord(
      q.cu,
      'FollowUp',
      null,
      {
        name: `Confirm the order: ${str(q.record.values.name)} accepted online by ${name}`.slice(0, 255),
        type: 'To-do',
        status: 'Open',
        priority: 'High',
        dueDate: isoDay(),
        relatedObject: 'Quotation',
        relatedId: q.id,
        ownerId: q.record.values.ownerId,
      },
      { quiet: true, skipDuplicateCheck: true },
    );
    revalidatePath(`/d/${token}`);
    return { ok: true, message: 'Thank you! Your acceptance has been recorded and we will confirm your order shortly.' };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: e.message };
    throw e;
  }
}
