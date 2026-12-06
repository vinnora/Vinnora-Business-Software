'use client';

/**
 * Stacked columns: expected revenue per closing month, split by forecast category. The table under
 * the chart is its text view; a hover tooltip gives each month's numbers.
 */
import { useState } from 'react';
import type { ForecastSeries, MonthRow } from '@/lib/crm/forecast';
import { formatINR } from '@/lib/india';

const SERIES: { key: ForecastSeries; color: string }[] = [
  { key: 'Won', color: '#257de0' },
  { key: 'Commit', color: '#f47230' },
  { key: 'Best Case', color: '#00b894' },
  { key: 'Pipeline', color: '#f2a600' },
];
const HEIGHT = 200;

/** Short rupee label for the axis: ₹4.5L, ₹1.2Cr. */
function short(n: number) {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(n >= 1e8 ? 0 : 1)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(n >= 1e6 ? 0 : 1)}L`;
  if (n >= 1e3) return `₹${Math.round(n / 1e3)}K`;
  return `₹${Math.round(n)}`;
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= v) ?? v;
}

export function ForecastChart({ months }: { months: MonthRow[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = months.map((m) => SERIES.reduce((a, s) => a + m.values[s.key], 0));
  const max = niceMax(Math.max(...totals, 0));
  const ticks = [0, 0.5, 1].map((t) => t * max);

  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-700" aria-label="Legend">
        {SERIES.map((s) => (
          <li key={s.key} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
            {s.key}
          </li>
        ))}
      </ul>
      <div className="relative flex gap-2" style={{ height: HEIGHT + 24 }}>
        {/* Y axis */}
        <div className="relative w-12 shrink-0 text-right text-[11px] text-muted" style={{ height: HEIGHT }}>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2 tabular-nums" style={{ top: HEIGHT - (t / max) * HEIGHT }}>
              {short(t)}
            </span>
          ))}
        </div>
        <div className="relative flex-1">
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0 border-t border-gray-100" style={{ top: HEIGHT - (t / max) * HEIGHT }} aria-hidden />
          ))}
          <div className="absolute inset-x-0 top-0 grid h-full" style={{ gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` }}>
            {months.map((m, i) => (
              <div
                key={m.key}
                className="relative flex flex-col items-center"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                tabIndex={0}
                aria-label={`${m.label}: ${SERIES.filter((s) => m.values[s.key]).map((s) => `${s.key} ${formatINR(m.values[s.key], { decimals: 0 })}`).join(', ') || 'nothing expected'}`}
              >
                <div className={`flex w-full max-w-12 flex-col-reverse gap-[2px] rounded-t-[4px] ${hover === i ? 'opacity-90' : ''}`} style={{ height: HEIGHT, justifyContent: 'flex-start' }}>
                  {SERIES.map((s, si) => {
                    const h = (m.values[s.key] / max) * HEIGHT;
                    if (h <= 0) return null;
                    const top = SERIES.slice(si + 1).every((x) => !m.values[x.key]);
                    return <div key={s.key} style={{ height: Math.max(h - 2, 1), background: s.color }} className={top ? 'rounded-t-[4px]' : ''} />;
                  })}
                </div>
                <span className="mt-1.5 text-[11px] text-muted">{m.label}</span>
                {hover === i && (
                  <div role="tooltip" className="pointer-events-none absolute bottom-full z-10 mb-1 w-44 rounded-lg border border-line bg-white p-2.5 text-xs shadow-lg">
                    <div className="mb-1 font-semibold">{m.label}</div>
                    {SERIES.map((s) => (
                      <div key={s.key} className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} aria-hidden />
                          {s.key}
                        </span>
                        <span className="tabular-nums">{formatINR(m.values[s.key], { decimals: 0 })}</span>
                      </div>
                    ))}
                    <div className="mt-1 flex justify-between border-t border-line pt-1 font-medium">
                      <span>Weighted</span>
                      <span className="tabular-nums">{formatINR(m.weighted, { decimals: 0 })}</span>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
