/**
 * Razorpay: orders, payments and signature checks. Server-only.
 *
 * RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET (Dashboard → Account & Settings → API keys; test keys start
 * rzp_test_). RAZORPAY_WEBHOOK_SECRET is the secret given to the webhook at /api/billing/razorpay
 * (events: payment.captured, order.paid, refund.processed, payment.failed), which activates a plan even if the browser closed after paying.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const API = 'https://api.razorpay.com/v1';

export const razorpayConfigured = () => Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
export const razorpayKeyId = () => process.env.RAZORPAY_KEY_ID ?? '';

async function call<T>(path: string, body?: unknown): Promise<T> {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
  const res = await fetch(API + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Razorpay ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text) as T;
}

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
}
export interface RazorpayPayment {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  /** Paise given back so far. */
  amount_refunded?: number;
}
export interface RazorpayRefund {
  id: string;
  payment_id: string;
  amount: number;
  status?: string;
}

/** `amount` in paise. */
export function createOrder(amount: number, receipt: string, notes: Record<string, string>) {
  return call<RazorpayOrder>('/orders', { amount, currency: 'INR', receipt: receipt.slice(0, 40), notes });
}

export const fetchPayment = (id: string) => call<RazorpayPayment>(`/payments/${encodeURIComponent(id)}`);

/** Everything since `from`, newest first, page by page. */
async function listSince<T>(what: 'payments' | 'refunds', from: Date): Promise<T[]> {
  const out: T[] = [];
  for (let skip = 0; skip < 5000; skip += 100) {
    const page = await call<{ items: T[] }>(`/${what}?from=${Math.floor(from.getTime() / 1000)}&count=100&skip=${skip}`);
    out.push(...page.items);
    if (page.items.length < 100) break;
  }
  return out;
}
export const listPayments = (from: Date) => listSince<RazorpayPayment>('payments', from);
export const listRefunds = (from: Date) => listSince<RazorpayRefund>('refunds', from);

export const capturePayment = (id: string, amount: number) => call<RazorpayPayment>(`/payments/${encodeURIComponent(id)}/capture`, { amount, currency: 'INR' });

/** Gives back `amount` paise of a captured payment, to the account it came from. */
export const createRefund = (paymentId: string, amount: number, notes: Record<string, string>) => call<RazorpayRefund>(`/payments/${encodeURIComponent(paymentId)}/refund`, { amount, speed: 'normal', notes });

function sameHex(expected: string, given: string) {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(given, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The signature Checkout returns: HMAC-SHA256 of "order_id|payment_id" with the key secret. */
export function validCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) return false;
  return sameHex(createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex'), signature);
}

/** X-Razorpay-Signature on webhooks: HMAC-SHA256 of the raw body with the webhook secret. */
export function validWebhookSignature(rawBody: string, signature: string): boolean {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return false;
  return sameHex(createHmac('sha256', secret).update(rawBody).digest('hex'), signature);
}
