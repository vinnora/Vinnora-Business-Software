/**
 * Filter conditions evaluated in memory (roll-up filters, automations, conditional formatting,
 * reports). Client-safe: no server imports.
 *
 * Values may use date tokens: TODAY, TODAY+7, TODAY-30 (Indian Standard Time).
 */
import type { FilterCondition, FormatRule } from '@/lib/db/schema';

const DATE_TOKEN = /^TODAY\s*(?:([+-])\s*(\d{1,4}))?$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/** Today's date in India as YYYY-MM-DD, optionally shifted by whole days. */
export function todayIST(shiftDays = 0, now = new Date()): string {
  const d = new Date(now.getTime() + 5.5 * 3600 * 1000 + shiftDays * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

/** Replace a TODAY / TODAY±n token with a date; other values are returned unchanged. */
export function resolveToken(value: string | undefined): string {
  const v = (value ?? '').trim();
  const m = DATE_TOKEN.exec(v);
  if (!m) return value ?? '';
  const n = m[2] ? Number(m[2]) * (m[1] === '-' ? -1 : 1) : 0;
  return todayIST(n);
}

/** True when a value should compare as a date (ISO date or date-time). */
const isDateLike = (s: string) => ISO_DATE.test(s);

/** Compare a stored value against a condition. Text matching ignores case. */
export function matchCondition(v: unknown, c: FilterCondition): boolean {
  const s = v === null || v === undefined ? '' : Array.isArray(v) ? v.join(';') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  const val = resolveToken(c.value);
  // Dates (and date-times, compared by their date part when the condition is a plain date) sort as text.
  const dates = isDateLike(val) && isDateLike(s);
  const left = dates && val.length === 10 ? s.slice(0, 10) : s;
  const cmp = (): number => (dates ? (left < val ? -1 : left > val ? 1 : 0) : Number(s) - Number(val));
  const ordered = (test: (n: number) => boolean) => {
    if (s === '') return false;
    const n = cmp();
    return Number.isFinite(n) && test(n);
  };
  switch (c.operator) {
    case 'equals':
      return dates ? left === val : s.toLowerCase() === val.toLowerCase();
    case 'notEquals':
      return dates ? left !== val : s.toLowerCase() !== val.toLowerCase();
    case 'contains':
      return s.toLowerCase().includes(val.toLowerCase());
    case 'notContains':
      return !s.toLowerCase().includes(val.toLowerCase());
    case 'startsWith':
      return s.toLowerCase().startsWith(val.toLowerCase());
    case 'lessThan':
      return ordered((n) => n < 0);
    case 'greaterThan':
      return ordered((n) => n > 0);
    case 'lessOrEqual':
      return ordered((n) => n <= 0);
    case 'greaterOrEqual':
      return ordered((n) => n >= 0);
    case 'isBlank':
      return s === '';
    case 'isNotBlank':
      return s !== '';
    case 'in': {
      const list = val.split(',').map((x) => x.trim().toLowerCase());
      // Multi-select values match when any chosen value is in the list.
      return Array.isArray(v) ? v.some((x) => list.includes(String(x).toLowerCase())) : list.includes(s.toLowerCase());
    }
  }
}

export const OPERATOR_LABELS: { v: FilterCondition['operator']; l: string }[] = [
  { v: 'equals', l: 'equals' },
  { v: 'notEquals', l: 'not equal to' },
  { v: 'contains', l: 'contains' },
  { v: 'notContains', l: 'does not contain' },
  { v: 'startsWith', l: 'starts with' },
  { v: 'greaterThan', l: 'greater than' },
  { v: 'lessThan', l: 'less than' },
  { v: 'greaterOrEqual', l: 'greater or equal' },
  { v: 'lessOrEqual', l: 'less or equal' },
  { v: 'in', l: 'is one of (comma separated)' },
  { v: 'isBlank', l: 'is blank' },
  { v: 'isNotBlank', l: 'is not blank' },
];

/** Colours for conditional formatting: a light background and a readable text colour. */
export const FORMAT_COLORS: Record<string, { label: string; bg: string; fg: string }> = {
  red: { label: 'Red', bg: '#fee2e2', fg: '#991b1b' },
  amber: { label: 'Amber', bg: '#fef3c7', fg: '#92400e' },
  green: { label: 'Green', bg: '#dcfce7', fg: '#166534' },
  blue: { label: 'Blue', bg: '#dbeafe', fg: '#1e40af' },
  violet: { label: 'Violet', bg: '#ede9fe', fg: '#5b21b6' },
  gray: { label: 'Grey', bg: '#f3f4f6', fg: '#374151' },
};

export interface CellStyle {
  backgroundColor: string;
  color: string;
  fontWeight?: number;
}

/**
 * Styles from conditional formatting rules for one record: a row style (first matching row rule)
 * and cell styles by column (first matching rule per column wins; cell rules beat row rules).
 */
export function formatFor(rules: FormatRule[], values: Record<string, unknown>): { row?: CellStyle; cells: Record<string, CellStyle> } {
  const out: { row?: CellStyle; cells: Record<string, CellStyle> } = { cells: {} };
  for (const r of rules) {
    const c = FORMAT_COLORS[r.color] ?? FORMAT_COLORS.gray;
    if (!matchCondition(values[r.when.field], r.when)) continue;
    const style: CellStyle = { backgroundColor: c.bg, color: c.fg, ...(r.bold ? { fontWeight: 600 } : {}) };
    if (r.target && r.target !== '*') out.cells[r.target] ??= style;
    else out.row ??= style;
  }
  return out;
}
