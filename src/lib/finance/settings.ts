/**
 * Finance settings with their defaults, and the UPI payment link. Client-safe.
 */
import type { FinanceSettings, OrgSettings } from '@/lib/db/schema';

export type PaymentQr = NonNullable<FinanceSettings['paymentQr']>;
export type DocTemplate = NonNullable<FinanceSettings['template']>;

export const QR_DOCUMENTS = [
  { key: 'Invoice', label: 'Invoices' },
  { key: 'SalesOrder', label: 'Sales orders (advance)' },
  { key: 'Quotation', label: 'Quotations (advance)' },
];

export const DEFAULT_QR: PaymentQr = {
  enabled: true,
  on: ['Invoice', 'SalesOrder', 'Quotation'],
  includeAmount: true,
  size: 'medium',
  position: 'payment',
  caption: 'Scan to pay with any UPI app',
  note: '{number}',
  showApps: true,
  payLink: true,
};

export const DEFAULT_TEMPLATE: Required<Pick<DocTemplate, 'accent' | 'font' | 'style'>> & DocTemplate = {
  accent: '#111827',
  font: 'sans',
  style: 'classic',
};

export const ACCENTS = ['#111827', '#0A7BC2', '#073B66', '#0F9F8F', '#5B4FD6', '#8A6A2F', '#B91C1C', '#E4572E'];

export const FONT_STACKS: Record<NonNullable<DocTemplate['font']>, string> = {
  sans: 'ui-sans-serif, system-ui, "Segoe UI", Roboto, Arial, sans-serif',
  serif: 'Georgia, Cambria, "Times New Roman", serif',
  mono: 'ui-monospace, "Cascadia Mono", Menlo, Consolas, monospace',
};

export const QR_PIXELS: Record<PaymentQr['size'], number> = { small: 72, medium: 96, large: 132 };

/** The UPI apps a customer can pay with; any UPI app opens a upi:// link. */
export const UPI_APP_NAMES = ['Google Pay', 'PhonePe', 'Paytm', 'BHIM', 'Amazon Pay', 'WhatsApp Pay', 'CRED', 'your bank’s UPI app'];

export function financeOf(s: OrgSettings | null | undefined) {
  const f = s?.finance ?? {};
  return {
    template: { ...DEFAULT_TEMPLATE, ...(f.template ?? {}) },
    paymentQr: { ...DEFAULT_QR, ...(f.paymentQr ?? {}) },
    lockDates: f.lockDates ?? {},
    creditLimit: f.creditLimit ?? 'warn',
    taxBasis: f.taxBasis ?? 'accrual',
    reminders: { enabled: f.reminders?.enabled ?? false },
    autoRates: f.autoRates ?? false,
    rateFrequency: f.rateFrequency ?? 'daily',
    numberOnConfirm: f.numberOnConfirm ?? true,
    roundTotals: f.roundTotals ?? false,
    threeWay: { enabled: f.threeWay?.enabled ?? true, tolerancePct: f.threeWay?.tolerancePct ?? 2, block: f.threeWay?.block ?? false },
    portal: { enabled: f.portal?.enabled ?? true },
    lastDailyRun: f.lastDailyRun,
  };
}
export type Finance = ReturnType<typeof financeOf>;

/** UPI ID that looks valid: name@handle. */
export const isUpiId = (v: string) => /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/.test(v.trim());

/** A upi://pay link any UPI app opens (Google Pay, PhonePe, Paytm, BHIM, bank apps…). */
export function upiLink(o: { upiId: string; payee: string; amount?: number; note?: string; reference?: string }) {
  const p = new URLSearchParams({ pa: o.upiId.trim(), pn: o.payee.slice(0, 50), cu: 'INR' });
  if (o.amount && o.amount > 0) p.set('am', o.amount.toFixed(2));
  if (o.note) p.set('tn', o.note.slice(0, 50));
  if (o.reference) p.set('tr', o.reference.replace(/[^A-Za-z0-9-]/g, '').slice(0, 35));
  return `upi://pay?${p}`;
}
