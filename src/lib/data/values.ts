/** Turn submitted values into stored values, per field type, with friendly errors. Server-only. */
import { isValidGSTIN, isValidPAN, isValidPIN, istDay } from '@/lib/india';
import type { FieldDef } from '@/lib/metadata/describe';
import { encryptValue } from './crypto';

export class FieldValueError extends Error {
  constructor(
    public field: string,
    message: string,
  ) {
    super(message);
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isBlank = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

const MAX_LEN: Record<string, number> = { text: 255, textarea: 255, longtext: 131072, richtext: 131072, encrypted: 175, url: 1000, email: 254, phone: 40 };

function activeValues(f: FieldDef) {
  return (f.settings.values || []).filter((v) => v.isActive !== false).map((v) => v.value);
}

/**
 * Coerce one submitted value. Returns `undefined` for blank. Computed fields (formula, total,
 * auto number) must be filtered out before calling.
 */
export function coerceValue(f: FieldDef, raw: unknown): unknown {
  if (f.type === 'checkbox') return raw === true || raw === 'true' || raw === 'on' || raw === '1';
  if (isBlank(raw)) return undefined;
  const s = typeof raw === 'string' ? raw.trim() : raw;
  const fail = (msg: string) => {
    throw new FieldValueError(f.apiName, `${f.label}: ${msg}`);
  };

  switch (f.type) {
    case 'text':
    case 'textarea':
    case 'longtext':
    case 'richtext':
    case 'phone': {
      // Indian mobiles get the +91 country code and a readable split: "+91 98765 43210".
      const digits = String(s).replace(/[\s()-]/g, '');
      const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(digits);
      const v = m ? `+91 ${m[1].slice(0, 5)} ${m[1].slice(5)}` : String(s);
      const max = f.settings.length || MAX_LEN[f.type] || 255;
      if (v.length > max) fail(`must be ${max.toLocaleString('en-IN')} characters or fewer`);
      return v;
    }
    case 'email': {
      const v = String(s).toLowerCase();
      if (!EMAIL_RE.test(v)) fail('enter a valid email address');
      return v;
    }
    case 'url': {
      let v = String(s);
      if (!/^https?:\/\//i.test(v)) v = `https://${v}`;
      try {
        const u = new URL(v);
        if (!['http:', 'https:'].includes(u.protocol)) throw new Error();
      } catch {
        fail('enter a valid web address');
      }
      return v;
    }
    case 'encrypted': {
      const v = String(s);
      if (v.length > MAX_LEN.encrypted) fail('is too long');
      return encryptValue(v);
    }
    case 'number':
    case 'currency':
    case 'percent': {
      const n = typeof s === 'number' ? s : Number(String(s).replace(/[,₹%\s]/g, ''));
      if (!Number.isFinite(n)) fail('enter a number');
      const scale = f.settings.scale ?? (f.type === 'currency' ? 2 : 0);
      const p = 10 ** scale;
      return Math.round(n * p) / p;
    }
    case 'date': {
      const v = String(s).slice(0, 10);
      if (!DATE_RE.test(v) || Number.isNaN(new Date(`${v}T00:00:00Z`).getTime())) fail('enter a valid date');
      return v;
    }
    case 'datetime': {
      // Values from the form have no zone ("2026-12-01T10:30"): they are Indian Standard Time.
      const v = String(s);
      const d = new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v) ? `${v}+05:30` : v);
      if (Number.isNaN(d.getTime())) fail('enter a valid date and time');
      return d.toISOString();
    }
    case 'time': {
      const v = String(s).slice(0, 5);
      if (!TIME_RE.test(v)) fail('enter a time as HH:MM');
      return v;
    }
    case 'picklist': {
      const v = String(s);
      if (!activeValues(f).includes(v)) fail(`"${v}" is not one of the allowed values`);
      return v;
    }
    case 'multipicklist': {
      const list = (Array.isArray(s) ? s : String(s).split(';')).map((x) => String(x).trim()).filter(Boolean);
      const allowed = activeValues(f);
      // Lists without defined values (e.g. service areas) accept free entries.
      const bad = allowed.length ? list.filter((x) => !allowed.includes(x)) : [];
      if (bad.length) fail(`${bad.join(', ')} ${bad.length > 1 ? 'are' : 'is'} not allowed`);
      return [...new Set(list)];
    }
    case 'lookup':
    case 'masterdetail': {
      const v = String(s);
      if (!UUID_RE.test(v)) fail('choose a record from the list');
      return v;
    }
    case 'geolocation': {
      const o = (typeof s === 'string' ? JSON.parse(s || '{}') : s) as { lat?: unknown; lng?: unknown };
      const lat = Number(o?.lat);
      const lng = Number(o?.lng);
      if (isBlank(o?.lat) && isBlank(o?.lng)) return undefined;
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) fail('enter a valid latitude and longitude');
      return { lat, lng };
    }
    case 'gstin': {
      const v = String(s).toUpperCase().replace(/\s/g, '');
      if (!isValidGSTIN(v)) fail('enter a valid 15-character GSTIN');
      return v;
    }
    case 'pan': {
      const v = String(s).toUpperCase().replace(/\s/g, '');
      if (!isValidPAN(v)) fail('enter a valid PAN (e.g. ABCDE1234F)');
      return v;
    }
    case 'pincode': {
      const v = String(s).replace(/\s/g, '');
      if (!isValidPIN(v)) fail('enter a valid 6-digit PIN code');
      return v;
    }
    default:
      return s;
  }
}

/** The financial year (April to March) a day falls in: 2027-03-31 → "26-27". */
export function financialYear(day: string): string {
  const [y, m] = day.split('-').map(Number);
  const from = m >= 4 ? y : y - 1;
  const two = (n: number) => String(n % 100).padStart(2, '0');
  return `${two(from)}-${two(from + 1)}`;
}

/**
 * The series a document dated `day` is numbered in, when the format has the financial year in it
 * ({FY} = 26-27, {FY2} = 2627): numbers start again at 1 in each one. Null for any other format.
 */
export function numberSeries(format: string, day: string): string | null {
  if (!/\{FY2?\}/.test(format)) return null;
  const fy = financialYear(day);
  return format.replace(/\{FY\}/g, fy).replace(/\{FY2\}/g, fy.replace('-', ''));
}

/** Apply an auto-number display format: "INV-{00000}" + 42 → "INV-00042". Supports {FY}, {FY2} (of `day`), {YYYY}, {YY}, {MM}. */
export function formatAutoNumber(format: string, n: number, now = new Date(), day = istDay(now)): string {
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000);
  return (numberSeries(format, day) ?? format)
    .replace(/\{YYYY\}/g, String(ist.getUTCFullYear()))
    .replace(/\{YY\}/g, String(ist.getUTCFullYear()).slice(2))
    .replace(/\{MM\}/g, String(ist.getUTCMonth() + 1).padStart(2, '0'))
    .replace(/\{(0+)\}/, (_m, zeros: string) => String(n).padStart(zeros.length, '0'));
}
