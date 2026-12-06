/** Turn a report result into chart categories and series. Client-safe. */
import type { AggregateMeta, ChartType, GroupNode, ReportResult } from '@/lib/reports/types';

export interface ChartSeries {
  key: string;
  label: string;
  values: (number | null)[];
  /** Folded remainder ("Other"): drawn in grey. */
  other?: boolean;
}

export interface ChartData {
  type: Exclude<ChartType, 'none'>;
  categories: { key: string; label: string }[];
  series: ChartSeries[];
  meta: AggregateMeta;
  /** Something was left out (too many categories or series). */
  note?: string;
}

/** Categorical hues in fixed order (light surface); never cycled. */
export const SERIES_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const OTHER_COLOR = '#a3a3a3';
/** Ordinal ramp for funnel stages, dark → light (all clear 2:1 on white). */
export const FUNNEL_RAMP = ['#0f4a96', '#1757ac', '#1b64be', '#2370cd', '#257de0', '#338ced', '#519ced', '#6aabf1', '#84b9f3'];

const MAX_SERIES = 8;
const MAX_CATEGORIES = 30;
const MAX_SLICES = 8;

/** Sums and counts can be folded into "Other"; averages and extremes can't. */
const foldable = (m: AggregateMeta) => m.op === 'count' || m.op === 'sum';

export function chartTypeFor(result: ReportResult, override?: ChartType): Exclude<ChartType, 'none'> | null {
  const t = override && override !== 'none' ? override : result.chart.type;
  if (!t || t === 'none' || !result.groups.length) return null;
  return t;
}

export function toChartData(result: ReportResult, override?: ChartType): ChartData | null {
  const type = chartTypeFor(result, override);
  if (!type) return null;
  const ai = Math.min(result.chart.aggregate ?? 0, result.aggregates.length - 1);
  const meta = result.aggregates[ai];
  let categories = result.groups.map((g) => ({ key: g.key, label: g.label }));
  let nodes: GroupNode[] = result.groups;
  let note: string | undefined;

  // Series: matrix column groups, or the second row grouping of a summary, or a single series.
  let seriesKeys: { key: string; label: string }[] = [];
  let valueOf: (n: GroupNode, sk: string) => number | null = (n) => n.values[ai];
  const multi = type === 'stackedColumn' || type === 'line' || type === 'column' || type === 'bar';
  if (multi && result.format === 'matrix' && result.colGroups.length) {
    seriesKeys = result.colGroups;
    valueOf = (n, sk) => n.cells?.[sk]?.[ai] ?? null;
  } else if (multi && result.groupLabels.length > 1 && (type === 'stackedColumn' || type === 'line')) {
    const seen = new Map<string, string>();
    for (const g of result.groups) for (const c of g.children || []) if (!seen.has(c.key)) seen.set(c.key, c.label);
    seriesKeys = [...seen].map(([key, label]) => ({ key, label }));
    valueOf = (n, sk) => n.children?.find((c) => c.key === sk)?.values[ai] ?? null;
  }

  // Pie, donut and funnel take one series; too many slices fold into "Other".
  if (type === 'pie' || type === 'donut' || type === 'funnel') {
    let vals = nodes.map((n) => n.values[ai]);
    if (type !== 'funnel' && categories.length > MAX_SLICES) {
      const keep = MAX_SLICES - 1;
      if (foldable(meta)) {
        const rest = vals.slice(keep).reduce<number>((s, v) => s + (v ?? 0), 0);
        categories = [...categories.slice(0, keep), { key: '__other', label: `Other (${categories.length - keep})` }];
        vals = [...vals.slice(0, keep), rest];
      } else {
        note = `Showing the first ${MAX_SLICES} of ${categories.length} groups.`;
        categories = categories.slice(0, MAX_SLICES);
        vals = vals.slice(0, MAX_SLICES);
      }
    } else if (type === 'funnel' && categories.length > FUNNEL_RAMP.length) {
      note = `Showing the first ${FUNNEL_RAMP.length} of ${categories.length} stages.`;
      categories = categories.slice(0, FUNNEL_RAMP.length);
      vals = vals.slice(0, FUNNEL_RAMP.length);
    }
    return { type, categories, series: [{ key: 'value', label: meta.label, values: vals }], meta, note };
  }

  if (categories.length > MAX_CATEGORIES) {
    note = `Showing the first ${MAX_CATEGORIES} of ${categories.length} groups. The table below has them all.`;
    categories = categories.slice(0, MAX_CATEGORIES);
    nodes = nodes.slice(0, MAX_CATEGORIES);
  }

  if (!seriesKeys.length) return { type: type === 'stackedColumn' ? 'column' : type, categories, series: [{ key: 'value', label: meta.label, values: nodes.map((n) => valueOf(n, '')) }], meta, note };

  let series: ChartSeries[] = seriesKeys.map((s) => ({ key: s.key, label: s.label, values: nodes.map((n) => valueOf(n, s.key)) }));
  if (series.length > MAX_SERIES) {
    const keep = MAX_SERIES - 1;
    if (foldable(meta)) {
      const rest = series.slice(keep);
      series = [
        ...series.slice(0, keep),
        { key: '__other', label: `Other (${rest.length})`, other: true, values: nodes.map((_, i) => rest.reduce<number>((s, r) => s + (r.values[i] ?? 0), 0)) },
      ];
    } else {
      note = `${note ? `${note} ` : ''}Showing ${MAX_SERIES} of ${series.length} series.`;
      series = series.slice(0, MAX_SERIES);
    }
  }
  // Grouped bars aren't drawn: several series always stack (columns) or run as lines.
  const t = type === 'column' || type === 'bar' ? 'stackedColumn' : type;
  return { type: t, categories, series, meta, note };
}

export function colorOf(s: ChartSeries, i: number) {
  return s.other ? OTHER_COLOR : SERIES_COLORS[i % SERIES_COLORS.length];
}
