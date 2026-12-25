'use client';

/**
 * The period of a home dashboard: buttons where they fit, a dropdown where they don't, and From and
 * To dates (with the browser's calendar) when Custom is chosen. With Custom on, the other buttons
 * step aside for the dates; pressing Custom again brings them back. The choice is kept in the address,
 * so the dashboard can be bookmarked or shared as it is.
 */
import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { X } from 'lucide-react';
import { DASHBOARD_PERIODS as PERIODS, type PeriodKey } from '@/lib/fleet/period';

/** `period` empty: none chosen, so each chart keeps the period it was set up with. */
export function PeriodFilter({ period, from, to }: { period: PeriodKey | ''; from: string; to: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();
  const [custom, setCustom] = useState(period === 'custom');
  const [dates, setDates] = useState({ from, to });
  // Custom closed again while custom dates are still showing: no button is lit until one is picked.
  const current: PeriodKey | '' = custom ? 'custom' : period === 'custom' ? '' : period;
  const go = (query: string) => start(() => router.push(`${pathname}?${query}`, { scroll: false }));
  const pick = (k: PeriodKey) => {
    if (k === 'custom') return setCustom(!custom);
    setCustom(false);
    go(`period=${k}`);
  };
  const valid = Boolean(dates.from && dates.to && dates.from <= dates.to);

  return (
    <div className={`ml-auto flex flex-wrap items-center justify-end gap-2 ${pending ? 'opacity-60' : ''}`}>
      <div className="hidden rounded-lg bg-gray-100 p-1 lg:flex" role="group" aria-label="Period">
        {PERIODS.filter(([k]) => !custom || k === 'custom').map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={current === k}
            title={custom ? 'Show the other periods' : undefined}
            onClick={() => pick(k)}
            className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-sm ${current === k ? 'bg-white font-medium text-el shadow-sm' : 'text-muted hover:text-gray-900'}`}
          >
            {label}
            {custom && <X className="h-3.5 w-3.5" aria-hidden />}
          </button>
        ))}
      </div>
      <select className="field-input !w-auto lg:hidden" value={custom || period === 'custom' ? 'custom' : period} onChange={(e) => (e.target.value === 'custom' ? setCustom(true) : e.target.value ? pick(e.target.value as PeriodKey) : undefined)} aria-label="Period">
        {!period && <option value="">Period…</option>}
        {PERIODS.map(([k, label]) => (
          <option key={k} value={k}>
            {label}
          </option>
        ))}
      </select>
      {custom && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) go(`period=custom&from=${dates.from}&to=${dates.to}`);
          }}
        >
          <label className="flex items-center gap-1 text-sm text-muted">
            From
            <input type="date" className="field-input !w-auto" value={dates.from} max={dates.to || undefined} onChange={(e) => setDates({ ...dates, from: e.target.value })} required />
          </label>
          <label className="flex items-center gap-1 text-sm text-muted">
            To
            <input type="date" className="field-input !w-auto" value={dates.to} min={dates.from || undefined} onChange={(e) => setDates({ ...dates, to: e.target.value })} required />
          </label>
          <button className="btn-primary !py-1.5" disabled={!valid || pending}>
            Apply
          </button>
        </form>
      )}
    </div>
  );
}
