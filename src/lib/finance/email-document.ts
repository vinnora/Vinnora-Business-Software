'use server';

/**
 * Email a quotation, sales order or invoice to the customer: a link to view and download it and, for an
 * invoice with money due, links to pay with any UPI app (Google Pay, PhonePe, Paytm…) or a provider's
 * hosted payment page (Authorize.Net, Razorpay…).
 */
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth/current';
import { sendEmail } from '@/lib/automation/senders';
import { isPrintable, PRINTABLE } from '@/lib/crm/documents';
import { sharePath, siteOrigin } from '@/lib/crm/share-link';
import { getRecord, RecordError } from '@/lib/data/records';
import { formatDateIN, formatINR } from '@/lib/india';
import { hostedPayLinks, upiFor } from './pay-links';
import { isId, num, patchData, rawRecord, str } from './system';

export type EmailResult = { ok: true; message: string } | { ok: false; error: string };

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** Who the document goes to: its contact's email, else the customer's. */
export async function documentRecipient(object: string, id: string): Promise<string> {
  const cu = await requireUser();
  if (!isPrintable(object)) return '';
  try {
    const { record } = await getRecord(cu, object, id);
    const contact = isId(record.values.contact) ? await rawRecord(cu.org.id, 'Contact', record.values.contact) : null;
    const customer = isId(record.values.customer) ? await rawRecord(cu.org.id, 'Customer', record.values.customer) : null;
    const vendor = isId(record.values.vendor) ? await rawRecord(cu.org.id, 'Vendor', record.values.vendor) : null;
    return str(contact?.data.email) || str(customer?.data.email) || str(vendor?.data.email);
  } catch {
    return '';
  }
}

export async function emailDocument(object: string, id: string, to: string, appHref: string, message = ''): Promise<EmailResult> {
  const cu = await requireUser();
  if (!isPrintable(object)) return { ok: false, error: 'This record can’t be emailed.' };
  const recipients = to
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!recipients.length) return { ok: false, error: 'Enter an email address.' };
  const bad = recipients.find((r) => !EMAIL_RE.test(r));
  if (bad) return { ok: false, error: `“${bad}” is not an email address.` };
  if (recipients.length > 5) return { ok: false, error: 'Send to at most 5 addresses at once.' };
  let found;
  try {
    found = await getRecord(cu, object, id);
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: e.message };
    throw e;
  }
  const v = found.record.values;
  if (object === 'Invoice' && (v.status === 'Draft' || v.status === 'Cancelled')) return { ok: false, error: v.status === 'Draft' ? 'Issue the invoice before emailing it.' : 'This invoice is cancelled.' };

  const org = cu.org;
  const origin = await siteOrigin();
  const title = PRINTABLE[object].title(v);
  const number = str(v.name);
  const total = num(v.grandTotal);
  const due = object === 'Invoice' ? Math.max(0, num(v.balanceDue)) : 0;
  const isPo = object === 'PurchaseOrder';
  const customer = str(found.record.refNames[isPo ? 'vendor' : 'customer']) || 'there';
  const note = message.trim().slice(0, 4000) || (isPo ? str(v.vendorMessage) : '');
  const lines = [
    `Dear ${customer},`,
    '',
    isPo && title === 'Request for Quotation'
      ? `Please send us your best prices and delivery dates for request for quotation ${number} from ${org.legalName || org.name}.`
      : `Please find ${title.toLowerCase()} ${number} from ${org.legalName || org.name}${total ? ` for ${formatINR(total)}` : ''}.`,
    ...(note ? ['', note] : []),
    '',
    `View or download it: ${origin}${sharePath(object, id)}`,
  ];
  if (due > 0) {
    lines.push('', `Amount due: ${formatINR(due)}${v.dueDate ? `, by ${formatDateIN(v.dueDate)}` : ''}.`, `Pay online: ${origin}${sharePath('Invoice', id)}/pay`);
    const upi = upiFor(cu, number, due);
    if (upi) lines.push(`Pay with Google Pay, PhonePe, Paytm or any UPI app to ${upi.upiId}. On your phone, this link opens your UPI app: ${upi.link}`);
    for (const h of await hostedPayLinks(org.id, number, due)) lines.push(`Pay by card or net banking with ${h.provider}: ${h.url}`);
    const term = isId(v.paymentTerm) ? await rawRecord(org.id, 'PaymentTerm', v.paymentTerm) : null;
    if (str(term?.data.printNote)) lines.push('', str(term?.data.printNote));
  }
  lines.push('', isPo ? 'Regards,' : 'Thank you for your business.', '', org.legalName || org.name);

  const r = await sendEmail({ fromName: org.name, replyTo: cu.user.email, to: recipients, subject: `${title} ${number} from ${org.legalName || org.name}`, text: lines.join('\n') });
  if (r.status === 'failed') return { ok: false, error: r.message ?? 'The email could not be sent.' };
  if (object === 'Invoice') await patchData(org.id, id, { emailedAt: new Date().toISOString() });
  if (isPo && r.status !== 'skipped') await patchData(org.id, id, { rfqSentOn: new Date().toISOString(), status: v.status === 'Draft' || !v.status ? 'Sent' : undefined, vendorMessage: message.trim() ? message.trim().slice(0, 4000) : undefined });
  revalidatePath(`${appHref}/${object}/${id}`);
  return { ok: true, message: r.status === 'skipped' ? 'Email is not set up on this server (RESEND_API_KEY and EMAIL_FROM), so nothing was sent.' : `Sent to ${recipients.join(', ')}.` };
}
