/** A report's chart (if any), notes and table. */
import type { ReportResult } from '@/lib/reports/types';
import { toChartData } from './chart-data';
import { ReportChartView } from './charts';
import { ReportTable, ResultNotes } from './report-table';

export function ReportResultView({ result, appHref }: { result: ReportResult; appHref?: string }) {
  const chart = toChartData(result);
  return (
    <div className="space-y-4">
      <ResultNotes result={result} />
      {chart && (
        <section className="card p-4">
          <h2 className="mb-2 text-sm font-semibold">{chart.meta.label}</h2>
          <ReportChartView data={chart} height={320} />
        </section>
      )}
      <section className="card overflow-hidden">
        <ReportTable result={result} appHref={appHref} />
      </section>
    </div>
  );
}
