/**
 * Read spreadsheet text as typed values (dates in Indian formats, ₹ amounts, yes/no). Pure
 * functions, client-safe. Each returns null when the text can't be read.
 */
import { serialToIso } from './serial';

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

const pad = (n: number) => String(n).padStart(2, '0');

function validDate(y: number, m: number, d: number): string | null {
  if (y < 100) y += y < 70 ? 2000 : 1900;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * A date as YYYY-MM-DD. Accepts 2026-12-05, 05/12/2026, 05-12-2026, 05.12.2026 (day first, as in
 * India), "5 Dec 2026", "Dec 5, 2026", "05-Dec-26" and Excel date serials.
 */
export function parseDate(text: string): string | null {
  const s = text.trim();
  if (!s) return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return validDate(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:\s.*)?$/.exec(s);
  if (m) return validDate(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[\s\-/.]+([A-Za-z]{3,9})[\s\-/.,]+(\d{2}|\d{4})(?:\s.*)?$/.exec(s);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return validDate(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
  m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return validDate(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
  // Excel serial (only plausible dates: 1950–2150).
  if (/^\d{4,5}(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n > 18264 && n < 91311) return serialToIso(Math.floor(n));
  }
  return null;
}

/** Time of day "HH:MM" from "14:30", "2:30 PM", "14:30:15". */
export function parseTime(text: string): string | null {
  const m = /^(\d{1,2})[:.](\d{2})(?::\d{2}(?:\.\d+)?)?\s*([ap]\.?m\.?)?$/i.exec(text.trim());
  if (!m) return null;
  let h = +m[1];
  const min = +m[2];
  if (m[3]) {
    const pm = m[3][0].toLowerCase() === 'p';
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (pm ? 12 : 0);
  }
  if (h > 23 || min > 59) return null;
  return `${pad(h)}:${pad(min)}`;
}

/** A date and time as "YYYY-MM-DDTHH:MM" (Indian time). Accepts a date followed by a time, or an Excel serial. */
export function parseDateTime(text: string): string | null {
  const s = text.trim();
  if (!s) return null;
  if (/^\d{4,5}\.\d+$/.test(s)) {
    const n = Number(s);
    if (n > 18264 && n < 91311) {
      const iso = serialToIso(n);
      return iso.length === 10 ? `${iso}T00:00` : iso;
    }
  }
  // ISO with a zone: keep the instant, as Indian time.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return null;
    return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 16);
  }
  const m = /^(.*?)[T\s,]+(\d{1,2}[:.]\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[ap]\.?m\.?)?)$/i.exec(s);
  if (m) {
    const d = parseDate(m[1]);
    const t = parseTime(m[2]);
    if (d && t) return `${d}T${t}`;
  }
  const d = parseDate(s);
  return d ? `${d}T00:00` : null;
}

/** A number from "₹1,25,000.50", "12 %", "(500)" (negative), "-3.2", "1.5e3". */
export function parseNumber(text: string): number | null {
  let s = text.trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/₹|rs\.?|inr|%|,|\s| /gi, '');
  if (s.endsWith('-')) {
    neg = !neg;
    s = s.slice(0, -1);
  }
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

/** Yes / no: yes, y, true, 1, ticked, ✓ → true; no, n, false, 0 → false. */
export function parseBoolean(text: string): boolean | null {
  const s = text.trim().toLowerCase();
  if (['yes', 'y', 'true', '1', 'ticked', 'checked', 'x', '✓', '✔', 'on', 'haan', 'ha'].includes(s)) return true;
  if (['no', 'n', 'false', '0', 'unticked', 'unchecked', 'off', '', 'nahi'].includes(s)) return false;
  return null;
}

/** Split a multi-select cell on ; or , (or new lines). */
export function splitList(text: string): string[] {
  return text
    .split(/[;,\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}
