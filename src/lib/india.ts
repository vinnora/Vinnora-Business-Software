/** Indian standards: states with GST codes, number formatting, GSTIN / PAN / PIN checks, GST split. */

import { requestTimeZone } from './time-zone';

export const STATES: { code: string; name: string }[] = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
  { code: '97', name: 'Other Territory' },
];

export const STATE_NAMES = STATES.map((s) => s.name);

export function stateCodeOf(nameOrCode: string | null | undefined): string | null {
  if (!nameOrCode) return null;
  const s = STATES.find((x) => x.code === nameOrCode || x.name.toLowerCase() === nameOrCode.toLowerCase());
  return s?.code ?? null;
}

/** ₹ in Indian grouping: 12,34,56,789.00 */
/** Today (or the day of `d`) in India, as YYYY-MM-DD. */
export const istDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/** The date and time in India, as YYYY-MM-DD HH:mm. */
export const istMinute = (d = new Date()) => `${istDay(d)} ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)}`;

export function formatINR(value: unknown, opts: { decimals?: number; symbol?: boolean } = {}): string {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || Number.isNaN(n)) return '';
  // Costs kept to more than two decimals show them only where there are any (₹0.004, but ₹120.00).
  const s = n.toLocaleString('en-IN', { minimumFractionDigits: Math.min(2, opts.decimals ?? 2), maximumFractionDigits: opts.decimals ?? 2 });
  return opts.symbol === false ? s : `₹${s}`;
}

/** An amount of a document in its own currency: ₹1,20,000.00, or USD 120,000.00. */
export function formatMoney(value: unknown, code = 'INR', opts: { symbol?: boolean } = {}): string {
  if (code === 'INR') return formatINR(value, opts);
  const n = Number(value);
  if (value === null || value === undefined || value === '' || Number.isNaN(n)) return '';
  const s = n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return opts.symbol === false ? s : `${code} ${s}`;
}

/** Short form for headline numbers: ₹4.5 L, ₹1.2 Cr. */
export function formatINRShort(value: unknown): string {
  const n = Number(value);
  if (Number.isNaN(n)) return '';
  const abs = Math.abs(n);
  if (abs >= 1e7) return `₹${(n / 1e7).toFixed(abs >= 1e9 ? 0 : 2).replace(/\.?0+$/, '')} Cr`;
  if (abs >= 1e5) return `₹${(n / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`;
  return formatINR(n, { decimals: 0 });
}

export function formatNumberIN(value: unknown, decimals = 0): string {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || Number.isNaN(n)) return '';
  return n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/**
 * DD/MM/YYYY, the Indian date order. A moment in time shows in the company's time zone
 * (Company Details), or in timeZone when given; a plain date (YYYY-MM-DD) shows as it is.
 */
export function formatDateIN(value: unknown, timeZone?: string): string {
  if (!value) return '';
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (plain) return `${plain[3]}/${plain[2]}/${plain[1]}`;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: timeZone || requestTimeZone() });
}

/** DD/MM/YYYY, h:mm am/pm in the company's time zone, or in timeZone when given. */
export function formatDateTimeIN(value: unknown, timeZone?: string): string {
  if (!value) return '';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: timeZone || requestTimeZone() });
}

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const PIN_RE = /^[1-9][0-9]{5}$/;
const MOBILE_RE = /^(?:\+?91[\s-]?)?[6-9]\d{9}$/;

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Validates format, state code and the GSTIN check digit. */
export function isValidGSTIN(v: string): boolean {
  const g = v.trim().toUpperCase();
  if (!GSTIN_RE.test(g)) return false;
  if (!STATES.some((s) => s.code === g.slice(0, 2))) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const val = GSTIN_CHARS.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(val / 36) + (val % 36);
  }
  const check = GSTIN_CHARS[(36 - (sum % 36)) % 36];
  return check === g[14];
}

export const isValidPAN = (v: string) => PAN_RE.test(v.trim().toUpperCase());
export const isValidPIN = (v: string) => PIN_RE.test(v.trim());
export const isValidIndianMobile = (v: string) => MOBILE_RE.test(v.replace(/\s+/g, ''));

/** PAN embedded in a GSTIN (characters 3–12). */
export const panFromGSTIN = (gstin: string) => gstin.trim().toUpperCase().slice(2, 12);

/**
 * Split GST for a line: same state as the seller → CGST + SGST (half each); different state → IGST.
 * Amounts are rounded to paise.
 */
export function splitGST(taxable: number, rate: number, sellerState: string | null, placeOfSupply: string | null) {
  const tax = Math.round(taxable * rate) / 100;
  const intra = Boolean(sellerState && placeOfSupply && sellerState === placeOfSupply);
  if (intra) {
    const half = Math.round((tax / 2) * 100) / 100;
    return { cgst: half, sgst: Math.round((tax - half) * 100) / 100, igst: 0, total: tax, intra };
  }
  return { cgst: 0, sgst: 0, igst: tax, total: tax, intra };
}

/**
 * Amount in words, Indian system (lakh / crore): "Rupees Twelve Lakh Thirty Four Thousand Only". Another
 * currency is in thousands and millions: "USD One Million Two Hundred Thousand and 50/100 Only".
 */
export function amountInWords(amount: number, code = 'INR'): string {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n: number) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`);
  const three = (n: number) => (n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${two(n % 100)}` : ''}` : two(n));
  const words = (n: number): string => {
    if (n === 0) return 'Zero';
    const parts: string[] = [];
    const crore = Math.floor(n / 1e7);
    const lakh = Math.floor((n % 1e7) / 1e5);
    const thousand = Math.floor((n % 1e5) / 1e3);
    const rest = n % 1e3;
    if (crore) parts.push(`${crore >= 100 ? words(crore) : two(crore)} Crore`);
    if (lakh) parts.push(`${two(lakh)} Lakh`);
    if (thousand) parts.push(`${two(thousand)} Thousand`);
    if (rest) parts.push(three(rest));
    return parts.join(' ');
  };
  const all = Math.round(Math.abs(amount) * 100);
  const rupees = Math.floor(all / 100);
  const paise = all % 100;
  if (code !== 'INR') {
    const western = [[1e9, 'Billion'], [1e6, 'Million'], [1e3, 'Thousand'], [1, '']] as const;
    let left = rupees;
    const parts: string[] = [];
    for (const [size, name] of western) {
      const n = size === 1e9 ? Math.floor(left / size) : Math.floor(left / size) % 1000;
      if (n) parts.push(`${n >= 1000 ? words(n) : three(n)}${name ? ` ${name}` : ''}`);
      left -= n * size;
    }
    return `${code} ${parts.join(' ') || 'Zero'}${paise ? ` and ${String(paise).padStart(2, '0')}/100` : ''} Only`;
  }
  return `Rupees ${words(rupees)}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}

/** Today (+ days) as YYYY-MM-DD in the given time zone (India by default). */
export function dateFromToday(timeZone: string | null | undefined, days = 0) {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
