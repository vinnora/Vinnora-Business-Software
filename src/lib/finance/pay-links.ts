/**
 * Ways a customer can pay an invoice online: the UPI link any UPI app opens (Google Pay, PhonePe, Paytm,
 * BHIM…) and hosted payment pages of payment providers (Authorize.Net, Paytm, Razorpay…). Server-only.
 */
import { sql } from 'drizzle-orm';
import type { CU } from './system';
import { records } from '@/lib/db/schema';
import { financeOf, upiLink } from './settings';
import { rawRecords, str } from './system';

export interface HostedLink {
  provider: string;
  url: string;
}

/** Hosted payment pages, with {amount} and {invoice} filled in. Only https links are offered. */
export async function hostedPayLinks(orgId: string, invoiceNo: string, amount: number): Promise<HostedLink[]> {
  const rows = await rawRecords(orgId, 'PaymentAcquirer', sql`coalesce(${records.data}->>'isActive', 'true') = 'true' and coalesce(${records.data}->>'payLink', '') <> ''`);
  return rows
    .map((r) => ({
      provider: str(r.data.provider) || r.name,
      url: str(r.data.payLink)
        .replaceAll('{amount}', encodeURIComponent(amount.toFixed(2)))
        .replaceAll('{invoice}', encodeURIComponent(invoiceNo)),
    }))
    .filter((l) => /^https:\/\/\S+$/.test(l.url));
}

/** The UPI link for an amount due on an invoice, or null without a UPI ID. */
export function upiFor(cu: CU, invoiceNo: string, amount: number) {
  const org = cu.org;
  const pay = org.settings?.payment ?? {};
  const q = financeOf(org.settings).paymentQr;
  const upiId = q.upiId || pay.upiId;
  if (!upiId || amount <= 0) return null;
  const payee = q.payeeName || pay.payeeName || org.legalName || org.name;
  return { upiId, link: upiLink({ upiId, payee, amount, note: (q.note || '{number}').replace('{number}', invoiceNo), reference: invoiceNo }) };
}
