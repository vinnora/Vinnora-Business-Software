/**
 * GST rates with the dates they were in force. Old rates stay choosable, marked as old: documents dated
 * before the change, and credit notes against them, still need them. Client-safe.
 *
 * 12% and 28% ended for almost everything on 21 September 2025 (GST Council, 56th meeting); 28% stayed
 * on tobacco until 31 January 2026. A few notified goods may keep a special rate, so an old rate is
 * pointed out, never refused.
 */
export interface GstRate {
  rate: number;
  from: string;
  to?: string;
}

export const GST_RATE_TABLE: GstRate[] = [
  { rate: 0, from: '2017-07-01' },
  { rate: 0.25, from: '2017-07-01' },
  { rate: 3, from: '2017-07-01' },
  { rate: 5, from: '2017-07-01' },
  { rate: 18, from: '2017-07-01' },
  { rate: 40, from: '2025-09-22' },
  { rate: 12, from: '2017-07-01', to: '2025-09-21' },
  { rate: 28, from: '2017-07-01', to: '2025-09-21' },
];

/** Rates in force on a day (YYYY-MM-DD). */
export const gstRatesOn = (day: string) => GST_RATE_TABLE.filter((r) => r.from <= day && (!r.to || day <= r.to)).map((r) => r.rate);

/** A rate that has ended by `day`. */
export const isOldGstRate = (rate: unknown, day: string) => {
  const r = rate === null || rate === undefined || rate === '' ? undefined : GST_RATE_TABLE.find((x) => x.rate === Number(rate));
  return Boolean(r?.to && day > r.to);
};

/** Choices for a GST rate field: current rates first, then the old ones with the date they ended. */
export const GST_RATE_CHOICES = GST_RATE_TABLE.map((r) => ({
  value: String(r.rate),
  ...(r.to ? { label: `${r.rate} (old rate, ended ${Number(r.to.slice(8))} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(r.to.slice(5, 7)) - 1]} ${r.to.slice(0, 4)})` } : {}),
  ...(r.rate === 18 ? { isDefault: true } : {}),
}));
