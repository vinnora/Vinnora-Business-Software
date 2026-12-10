import { ReportChartView } from '@/components/reports/charts';
import type { ChartData } from '@/components/reports/chart-data';
import type { HomeTrend } from '@/lib/home/app-home';

/** A home trend as a stacked column chart: actual values, then the forecast in the second colour. */
export function HomeTrendCard({ trend }: { trend: HomeTrend }) {
  const empty = trend.points.every((p) => !p.actual && !p.forecast);
  const data: ChartData = {
    type: 'stackedColumn',
    categories: trend.points.map((p, i) => ({ key: String(i), label: p.label })),
    series: [
      { key: 'actual', label: 'Actual', values: trend.points.map((p) => p.actual) },
      { key: 'forecast', label: 'Forecast', values: trend.points.map((p) => p.forecast) },
    ],
    meta: { label: trend.title, op: 'sum', kind: trend.kind },
  };
  return (
    <section className="card p-4">
      <h2 className="text-sm font-semibold">{trend.title}</h2>
      <p className="text-xs text-muted">{trend.note}</p>
      <div className="mt-3">{empty ? <p className="py-10 text-center text-sm text-muted">No data yet. This fills in as records are added.</p> : <ReportChartView data={data} height={220} />}</div>
    </section>
  );
}
