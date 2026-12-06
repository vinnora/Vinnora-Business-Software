/** Ready WhatsApp messages for a record: who to send to and a few pre-filled texts. Server-only. */
import type { CurrentUser } from '@/lib/auth/current';
import { getRecord, type RecordView } from '@/lib/data/records';
import { formatDateIN, formatINR } from '@/lib/india';
import { waLink, waNumber, whatsappOf } from './whatsapp';

type CU = NonNullable<CurrentUser>;

export interface WhatsAppTemplate {
  label: string;
  href: string;
}

export interface WhatsAppTarget {
  to: string;
  number: string;
  templates: WhatsAppTemplate[];
}

const OBJECTS = ['Contact', 'Customer', 'Enquiry', 'Deal', 'Quotation', 'SalesOrder', 'Invoice'];
export const hasWhatsApp = (objectApi: string) => OBJECTS.includes(objectApi);

async function tryGet(cu: CU, api: string, id: unknown): Promise<RecordView | null> {
  if (typeof id !== 'string' || !id) return null;
  try {
    return (await getRecord(cu, api, id)).record;
  } catch {
    return null;
  }
}

const s = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const first = (name: string) => name.split(/\s+/)[0] || name;

export interface Person {
  /** First name of a person, or the company name. */
  to: string;
  /** Digits for wa.me, e.g. 919876543210. */
  number: string;
  /** Digits for a phone call (the mobile, which may differ from the WhatsApp number). */
  call: string | null;
  person: boolean;
}

/** Who to call or message about a record: its contact, else its customer. Null without a usable number. */
export async function personFor(cu: CU, objectApi: string, v: Record<string, unknown>): Promise<Person | null> {
  if (!hasWhatsApp(objectApi)) return null;
  const callOf = (x: Record<string, unknown>) => waNumber(x.mobile) ?? waNumber(x.phone);
  let number: string | null = null;
  let to = '';
  let person = true;
  let call: string | null = null;

  if (objectApi === 'Contact' || objectApi === 'Enquiry') {
    number = whatsappOf(v);
    call = callOf(v);
    to = s(v.firstName) || s(v.name);
  } else if (objectApi === 'Customer') {
    number = waNumber(v.phone) ?? waNumber(v.mobile);
    call = callOf(v);
    to = s(v.name);
    person = false;
  } else {
    const contact = await tryGet(cu, 'Contact', objectApi === 'Deal' ? v.primaryContact : v.contact);
    if (contact) {
      number = whatsappOf(contact.values);
      call = callOf(contact.values);
      to = s(contact.values.firstName) || s(contact.values.name);
    }
    if (!number) {
      const customer = await tryGet(cu, 'Customer', v.customer);
      if (customer) {
        number = waNumber(customer.values.phone) ?? waNumber(customer.values.mobile);
        call = callOf(customer.values);
        to = s(customer.values.name);
        person = false;
      }
    }
  }
  return number ? { to, number, call, person } : null;
}

/**
 * The person to message and the templates for this record, or null if there is no usable number.
 * `docUrl`: the customer link to the quotation, order or invoice, put into its messages.
 */
export async function whatsappFor(cu: CU, objectApi: string, r: RecordView, docUrl?: string): Promise<WhatsAppTarget | null> {
  const p = await personFor(cu, objectApi, r.values);
  if (!p) return null;
  const { to, number, person } = p;
  const v = r.values;
  const view = (what: string) => (docUrl ? ` View or download the ${what} here:\n${docUrl}` : '');
  const hi = person && to ? `Hello ${first(to)},` : "Hello,";
  const me = `${first(cu.user.name)}, ${cu.org.name}`;
  const t: [string, string][] = [];
  const total = formatINR(v.grandTotal, { decimals: 0 });

  switch (objectApi) {
    case 'Enquiry':
      t.push(['Thank you for the enquiry', `${hi} thank you for your enquiry with ${cu.org.name}${s(v.requirement) ? ` regarding ${s(v.requirement).slice(0, 80)}` : ''}. I will share the details and pricing shortly. When is a good time to talk?\n\n– ${me}`]);
      t.push(['Follow-up', `${hi} following up on your enquiry. Do you have any questions I can help with? Happy to share a quotation.\n\n– ${me}`]);
      break;
    case 'Deal':
      t.push(['Follow-up', `${hi} following up on ${s(v.name) || 'our discussion'}. Please let me know if you need anything else from our side to move ahead.\n\n– ${me}`]);
      t.push(['Meeting request', `${hi} could we schedule a short call this week to discuss ${s(v.name) || 'the requirement'}? Please share a convenient time.\n\n– ${me}`]);
      break;
    case 'Quotation':
      t.push([
        'Send quotation',
        `${hi} please find our quotation ${s(v.name)} for ${total} (including GST)${s(v.validUntil) ? `, valid until ${formatDateIN(v.validUntil)}` : ''}.${view('quotation')}\n\nPlease let me know if you have any questions.\n\n– ${me}`,
      ]);
      t.push(['Quotation follow-up', `${hi} did you get a chance to review our quotation ${s(v.name)} for ${total}? Happy to discuss any changes.\n\n– ${me}`]);
      break;
    case 'SalesOrder':
      t.push(['Order confirmation', `${hi} thank you for your order. Order ${s(v.name)} for ${total} is confirmed${s(v.expectedDelivery) ? `, with delivery expected by ${formatDateIN(v.expectedDelivery)}` : ''}.${view('order')}\n\n– ${me}`]);
      break;
    case 'Invoice': {
      const balance = Number(v.balanceDue);
      const due = Number.isFinite(balance) && balance > 0 ? balance : Number(v.grandTotal) || 0;
      t.push(['Send invoice', `${hi} please find invoice ${s(v.name)} for ${total}${s(v.dueDate) ? `, due on ${formatDateIN(v.dueDate)}` : ''}.${view('invoice')}\n\n– ${me}`]);
      t.push([
        'Payment reminder',
        `${hi} a gentle reminder that ${formatINR(due, { decimals: 0 })} is pending on invoice ${s(v.name)}${s(v.dueDate) ? ` (due ${formatDateIN(v.dueDate)})` : ''}. You can pay by UPI or bank transfer (NEFT/RTGS/IMPS).${view('invoice')}\nPlease ignore this if already paid.\n\nThank you,\n${me}`,
      ]);
      break;
    }
    default:
      break;
  }
  t.push(['Blank message', `${hi} `]);
  return { to, number, templates: t.map(([label, text]) => ({ label, href: waLink(number, text) })) };
}
