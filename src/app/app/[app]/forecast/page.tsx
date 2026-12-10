import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ForecastChart } from '@/components/reports/forecast-chart';
import { requireUser } from '@/lib/auth/current';
import { buildForecast, FORECAST_SERIES } from '@/lib/crm/forecast';
import { objectAccess } from '@/lib/data/access';
import { formatINR } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Forecast' };

export default function ForecastPage(props: PageProps<'/app/[app]/forecast'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <ForecastView {...props} />
    </Suspense>
  );
}

const inr = (n: number) => formatINR(n, { decimals: 0 });

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}

async function ForecastView({ params, searchParams }: PageProps<'/app/[app]/forecast'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Deal').read) notFound();
  const scope = sp.scope === 'mine' ? 'mine' : 'all';
  const f = await buildForecast(cu, scope);
  const appHref = `/app/${app}`;
  const k = f.kpis;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Forecast</h1>
          <p className="text-sm text-muted">Expected revenue by closing month, from open deals and their forecast category. Won and lost figures cover the last 12 months.</p>
        </div>
        <div className="ml-auto inline-flex rounded-lg bg-gray-100 p-1 text-sm" role="group" aria-label="Whose deals">
          {(
            [
              ['all', 'All deals'],
              ['mine', 'My deals'],
            ] as const
          ).map(([val, label]) => (
            <Link key={val} href={val === 'all' ? `${appHref}/forecast` : `${appHref}/forecast?scope=mine`} aria-current={scope === val ? 'page' : undefined} className={`rounded-md px-3 py-1 ${scope === val ? 'bg-white font-medium shadow' : 'text-gray-600 hover:text-ink'}`}>
              {label}
            </Link>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Open pipeline" value={inr(k.pipeline)} hint="All open deals" />
        <Kpi label="Weighted pipeline" value={inr(k.weighted)} hint="Amount × probability" />
        <Kpi label={`Won in ${k.quarterLabel}`} value={inr(k.wonThisQuarter)} hint="This financial quarter" />
        <Kpi label="Win rate" value={k.winRate === null ? '—' : `${k.winRate}%`} hint="Won of won + lost" />
        <Kpi label="Sales cycle" value={k.avgCycleDays === null ? '—' : `${k.avgCycleDays} days`} hint="Created to won, on average" />
        <Kpi label="Enquiry conversion" value={k.conversionRate === null ? '—' : `${k.conversionRate}%`} hint={`${k.enquiries} enquiries`} />
      </div>

      <section className="card p-5">
        <div className="mb-3 flex flex-wrap items-baseline gap-2">
          <h2 className="font-semibold">Next 6 months</h2>
          {f.overdue.deals > 0 && (
            <Link href={`${appHref}/Deal`} className="text-sm text-red-700 hover:underline">
              {f.overdue.deals} open deal{f.overdue.deals > 1 ? 's' : ''} ({inr(f.overdue.amount)}) past their closing date: update them
            </Link>
          )}
        </div>
        <ForecastChart months={f.months} />
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="py-2 pr-3 font-medium">Month</th>
                {FORECAST_SERIES.map((s) => (
                  <th key={s} className="py-2 pr-3 text-right font-medium">
                    {s}
                  </th>
                ))}
                <th className="py-2 pr-3 text-right font-medium">Weighted</th>
                <th className="py-2 text-right font-medium">Deals</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {f.months.map((m) => (
                <tr key={m.key}>
                  <td className="py-2 pr-3">{m.label}</td>
                  {FORECAST_SERIES.map((s) => (
                    <td key={s} className="py-2 pr-3 text-right">
                      {m.values[s] ? inr(m.values[s]) : '—'}
                    </td>
                  ))}
                  <td className="py-2 pr-3 text-right font-medium">{m.weighted ? inr(m.weighted) : '—'}</td>
                  <td className="py-2 text-right">{m.deals || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {scope === 'all' && f.reps.length > 0 && (
        <section className="card overflow-hidden">
          <h2 className="border-b border-line px-5 py-3 font-semibold">By salesperson</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-5 py-2 font-medium">Owner</th>
                  <th className="px-3 py-2 text-right font-medium">Open deals</th>
                  <th className="px-3 py-2 text-right font-medium">Pipeline</th>
                  <th className="px-3 py-2 text-right font-medium">Won (12 months)</th>
                  <th className="px-3 py-2 text-right font-medium">Win rate</th>
                  <th className="px-5 py-2 text-right font-medium">Sales cycle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line tabular-nums">
                {f.reps.map((r) => (
                  <tr key={r.ownerId}>
                    <td className="px-5 py-2 font-medium">{r.name}</td>
                    <td className="px-3 py-2 text-right">{r.openDeals}</td>
                    <td className="px-3 py-2 text-right">{inr(r.pipeline)}</td>
                    <td className="px-3 py-2 text-right">{inr(r.won)}</td>
                    <td className="px-3 py-2 text-right">{r.wonDeals + r.lostDeals ? `${Math.round((r.wonDeals / (r.wonDeals + r.lostDeals)) * 100)}%` : '—'}</td>
                    <td className="px-5 py-2 text-right">{r.avgCycleDays === null ? '—' : `${r.avgCycleDays} days`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {f.truncated && <p className="text-xs text-muted">Showing the first 20,000 records; figures may be incomplete.</p>}
    </div>
  );
}
