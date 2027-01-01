'use client';

/**
 * A dashboard component drawn the way it is set to show: a number, a meter against its target, a bar,
 * line or donut chart, a summary table or a matrix.
 */
import Link from 'next/link';
import { Pencil } from 'lucide-react';
import { ReportChartView } from '@/components/reports/charts';
import type { ChartData } from '@/components/reports/chart-data';
import type { ComponentResult } from '@/lib/dashboard/engine';
import { PERIODS, type DashboardComponent } from '@/lib/dashboard/types';
import { formatAgg, formatCompact } from '@/lib/reports/types';

/** `periodName`: the dashboard's period filter, shown in place of the component's own period. */
export function ComponentCard({ component: c, result: r, href, editHref, periodName }: { component: DashboardComponent; result: ComponentResult; href?: string; editHref?: string; periodName?: string }) {
  const tile = c.view === 'number' || c.view === 'meter';
  const period = c.period ? (periodName ?? PERIODS.find((p) => p.v === c.period!.range)?.label) : undefined;
  const sub = [r.objectLabel, period, c.scope === 'mine' ? 'mine only' : undefined].filter(Boolean).join(' · ');

  return (
    <section className={`card flex flex-col ${tile ? 'border-t-4 border-t-sky-500 p-4' : ''}`}>
      <header className={`flex items-start gap-2 ${tile ? '' : 'border-b border-line px-4 py-2.5'}`}>
        <div className="min-w-0 flex-1">
          <h2 className={tile ? 'truncate text-xs font-medium text-muted' : 'truncate text-sm font-semibold'} title={c.title}>
            {c.title}
          </h2>
          {!tile && <p className="truncate text-xs text-muted" title={r.periodLabel}>{sub}</p>}
        </div>
        {editHref && (
          <Link href={editHref} className="btn-ghost -m-1 !p-1 text-muted" title="Edit this component" aria-label={`Edit ${c.title}`}>
            <Pencil className="h-3.5 w-3.5" />
          </Link>
        )}
      </header>
      <div className={tile ? 'mt-2 flex-1' : 'flex-1 p-4'}>
        <Body c={c} r={r} period={period} />
      </div>
      {(r.truncated || (!tile && href)) && (
        <footer className={`flex items-center justify-between gap-2 text-xs text-muted ${tile ? 'mt-1' : 'border-t border-line px-4 py-2'}`}>
          <span>{r.truncated ? 'Worked out from the latest 20,000 records.' : `${r.count.toLocaleString('en-IN')} record${r.count === 1 ? '' : 's'}`}</span>
          {href && !tile && (
            <Link href={href} className="text-el hover:underline">
              View records
            </Link>
          )}
        </footer>
      )}
    </section>
  );
}

function Body({ c, r, period }: { c: DashboardComponent; r: ComponentResult; period?: string }) {
  if (r.error) return <p className="py-4 text-center text-sm text-muted">{r.error}</p>;
  const fmt = (v: number | null) => formatAgg(v, r.meta);

  if (c.view === 'number') {
    return (
      <>
        <p className="text-2xl font-semibold tabular-nums tracking-tight">{fmt(r.total)}</p>
        <p className="mt-0.5 text-xs text-muted">
          {r.meta.op === 'count' ? r.objectLabel.toLowerCase() : `${r.count.toLocaleString('en-IN')} ${r.objectLabel.toLowerCase()}`}
          {period ? ` · ${period.toLowerCase()}` : ''}
        </p>
      </>
    );
  }
  if (c.view === 'meter') return <Meter value={r.total ?? 0} target={c.target} label={fmt(r.total)} targetLabel={c.target ? formatAgg(c.target, r.meta) : ''} />;

  if (!r.groups.length) return <p className="py-8 text-center text-sm text-muted">No records to show yet.</p>;

  if (c.view === 'table') {
    const max = Math.max(...r.groups.map((g) => Math.abs(g.value ?? 0)), 0) || 1;
    return (
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted">
            <th className="pb-1 font-medium">{r.rowLabel}</th>
            <th className="pb-1 text-right font-medium">{r.meta.label}</th>
          </tr>
        </thead>
        <tbody>
          {r.groups.slice(0, 12).map((g) => (
            <tr key={g.key} className="border-t border-line">
              <td className="max-w-0 py-1.5 pr-2">
                <span className="block truncate" title={g.label}>{g.label}</span>
                <span className="mt-1 block h-1 rounded-full bg-el/70" style={{ width: `${(Math.abs(g.value ?? 0) / max) * 100}%` }} aria-hidden />
              </td>
              <td className="py-1.5 text-right tabular-nums">{fmt(g.value)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-line font-semibold">
            <td className="pt-1.5">Total{r.groups.length > 12 ? ` (${r.groups.length} groups)` : ''}</td>
            <td className="pt-1.5 text-right tabular-nums">{fmt(r.total)}</td>
          </tr>
        </tfoot>
      </table>
    );
  }

  if (c.view === 'matrix') {
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted">
              <th className="pb-1 pr-2 text-left font-medium">
                {r.rowLabel} ↓ · {r.colLabel} →
              </th>
              {r.colGroups.map((g) => (
                <th key={g.key} className="whitespace-nowrap px-2 pb-1 text-right font-medium">
                  {g.label}
                </th>
              ))}
              <th className="pb-1 pl-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {r.groups.slice(0, 15).map((g) => (
              <tr key={g.key} className="border-t border-line">
                <td className="max-w-[10rem] truncate py-1.5 pr-2" title={g.label}>{g.label}</td>
                {r.colGroups.map((cg) => {
                  const v = g.cells?.[cg.key] ?? null;
                  return (
                    <td key={cg.key} className={`px-2 py-1.5 text-right tabular-nums ${v ? '' : 'text-gray-300'}`}>
                      {v === null ? '–' : formatCompact(v, r.meta)}
                    </td>
                  );
                })}
                <td className="py-1.5 pl-2 text-right font-medium tabular-nums">{g.value === null ? '–' : formatCompact(g.value, r.meta)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-line font-semibold">
              <td className="pt-1.5">Total</td>
              {r.colGroups.map((cg) => (
                <td key={cg.key} className="px-2 pt-1.5 text-right tabular-nums">
                  {r.colTotals[cg.key] === null || r.colTotals[cg.key] === undefined ? '–' : formatCompact(r.colTotals[cg.key]!, r.meta)}
                </td>
              ))}
              <td className="pl-2 pt-1.5 text-right tabular-nums">{r.total === null ? '–' : formatCompact(r.total, r.meta)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    );
  }

  // Bar (columns when grouped by date), line and donut.
  const byDate = Boolean(c.groupBy?.dateBucket);
  const data: ChartData = {
    type: c.view === 'line' ? 'line' : c.view === 'donut' ? 'donut' : byDate ? 'column' : 'bar',
    categories: r.groups.map((g) => ({ key: g.key || '__blank', label: g.label })),
    series: [{ key: 'value', label: r.meta.label, values: r.groups.map((g) => g.value) }],
    meta: r.meta,
  };
  if (data.type === 'donut' && data.categories.length > 8) {
    const keep = 7;
    const rest = r.groups.slice(keep).reduce((s, g) => s + (g.value ?? 0), 0);
    data.categories = [...data.categories.slice(0, keep), { key: '__other', label: `Other (${r.groups.length - keep})` }];
    data.series = [{ ...data.series[0], values: [...data.series[0].values.slice(0, keep), r.meta.op === 'count' || r.meta.op === 'sum' ? rest : null] }];
  }
  return <ReportChartView data={data} height={220} />;
}

/** A half-circle meter: red under half the target, amber under 90%, green from 90%. */
function Meter({ value, target, label, targetLabel }: { value: number; target?: number; label: string; targetLabel: string }) {
  if (!target) {
    return (
      <>
        <p className="text-2xl font-semibold tabular-nums tracking-tight">{label}</p>
        <p className="mt-0.5 text-xs text-amber-700">Set a target to see the meter.</p>
      </>
    );
  }
  const pct = Math.max(0, value / target);
  const shown = Math.min(pct, 1);
  const tone = pct >= 0.9 ? '#10b981' : pct >= 0.5 ? '#f59e0b' : '#ef4444';
  const r = 42;
  const len = Math.PI * r;
  return (
    <div className="flex items-center gap-3">
      <svg viewBox="0 0 100 56" className="h-16 w-28 shrink-0" role="img" aria-label={`${label} of ${targetLabel}, ${Math.round(pct * 100)}%`}>
        <path d={`M 8 50 A ${r} ${r} 0 0 1 92 50`} fill="none" stroke="#e5e7eb" strokeWidth="10" strokeLinecap="round" />
        <path d={`M 8 50 A ${r} ${r} 0 0 1 92 50`} fill="none" stroke={tone} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${len * shown} ${len}`} />
        <text x="50" y="48" textAnchor="middle" fontSize="15" fontWeight="600" fill="#1f2937">
          {Math.round(pct * 100)}%
        </text>
      </svg>
      <div className="min-w-0">
        <p className="truncate text-xl font-semibold tabular-nums tracking-tight">{label}</p>
        <p className="truncate text-xs text-muted">of {targetLabel} target</p>
      </div>
    </div>
  );
}
