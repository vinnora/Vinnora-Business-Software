/** Excel date serial numbers. Client-safe. */

/** Excel's day 0 is 1899-12-30 (counting the 1900 leap-year bug). */
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** Excel date serial → "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM" when it has a time part. */
export function serialToIso(serial: number): string {
  const ms = Math.round(serial * 86400000);
  const d = new Date(EXCEL_EPOCH + ms);
  const iso = d.toISOString();
  return Math.abs(serial - Math.floor(serial)) < 1e-9 ? iso.slice(0, 10) : iso.slice(0, 16);
}

/** "YYYY-MM-DD" (or with a time) → Excel serial, treating the time as wall-clock time. */
export function isoToSerial(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(iso);
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return (ms - EXCEL_EPOCH) / 86400000;
}
