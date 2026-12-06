'use client';

/**
 * Report charts drawn as SVG: columns, bars, stacked columns, line, pie, donut and funnel. Marks are
 * thin with 4px rounded data ends, a 2px surface gap between touching marks, recessive hairline
 * grids, a legend for two or more series, and a hover / focus tooltip on every mark.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatAgg, formatCompact, type AggregateMeta } from '@/lib/reports/types';
import { colorOf, FUNNEL_RAMP, SERIES_COLORS, type ChartData, type ChartSeries } from './chart-data';

const SURFACE = '#ffffff';
const GRID = '#ececec';
const AXIS_TEXT = '#6b7280';
const INK = '#1f2937';
const FONT = 11;

/* ------------------------------------------------------------------ */
/* Shared pieces                                                       */
/* ------------------------------------------------------------------ */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

interface Tip {
  x: number;
  y: number;
  title: string;
  lines: { color?: string; label: string; value: string }[];
}

function Tooltip({ tip, width }: { tip: Tip | null; width: number }) {
  if (!tip) return null;
  const left = Math.min(Math.max(tip.x + 12, 0), Math.max(width - 200, 0));
  return (
    <div className="pointer-events-none absolute z-10 min-w-36 max-w-60 rounded-md border border-line bg-white px-2.5 py-1.5 text-xs shadow-lg" style={{ left, top: Math.max(tip.y - 10, 0) }} role="status">
      <div className="mb-0.5 font-medium text-ink">{tip.title}</div>
      {tip.lines.map((l, i) => (
        <div key={i} className="flex items-center gap-1.5 text-gray-600">
          {l.color && <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: l.color }} />}
          <span className="truncate">{l.label}</span>
          <span className="ml-auto pl-2 font-medium tabular-nums text-ink">{l.value}</span>
        </div>
      ))}
    </div>
  );
}

function Legend({ series }: { series: ChartSeries[] }) {
  if (series.length < 2) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600" aria-label="Legend">
      {series.map((s, i) => (
        <li key={s.key} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: colorOf(s, i) }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

/** Round tick values covering [min, max]. */
function niceTicks(min: number, max: number, count = 5): number[] {
  if (min === max) max = min + 1;
  const span = max - min;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/** Path for a bar from the baseline with 4px rounded corners at the data end only. */
function barPath(x: number, y: number, w: number, h: number, dir: 'up' | 'down' | 'right' | 'left', r = 4): string {
  if (w <= 0 || h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  switch (dir) {
    case 'up':
      return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
    case 'down':
      return `M${x},${y}V${y + h - rr}Q${x},${y + h} ${x + rr},${y + h}H${x + w - rr}Q${x + w},${y + h} ${x + w},${y + h - rr}V${y}Z`;
    case 'right': {
      const rh = Math.min(r, h / 2, w);
      return `M${x},${y}H${x + w - rh}Q${x + w},${y} ${x + w},${y + rh}V${y + h - rh}Q${x + w},${y + h} ${x + w - rh},${y + h}H${x}Z`;
    }
    case 'left': {
      const rh = Math.min(r, h / 2, w);
      return `M${x + w},${y}H${x + rh}Q${x},${y} ${x},${y + rh}V${y + h - rh}Q${x},${y + h} ${x + rh},${y + h}H${x + w}Z`;
    }
  }
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const fmt = (v: number | null, m: AggregateMeta) => formatAgg(v, m);

function Frame({ children, height, label, tip, width, refEl, series }: { children: ReactNode; height: number; label: string; tip: Tip | null; width: number; refEl: React.RefObject<HTMLDivElement | null>; series: ChartSeries[] }) {
  return (
    <div>
      <Legend series={series} />
      <div ref={refEl} className="relative w-full" style={{ height }}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={label} className="block overflow-visible">
            {children}
          </svg>
        )}
        <Tooltip tip={tip} width={width} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Columns, stacked columns and lines (categories along the bottom)    */
/* ------------------------------------------------------------------ */

function CartesianChart({ data, height }: { data: ChartData; height: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const { categories, series, meta, type } = data;
  const stacked = type === 'stackedColumn';
  const isLine = type === 'line';

  // Domain: stacked sums positive and negative parts separately.
  let lo = 0;
  let hi = 0;
  categories.forEach((_, i) => {
    if (stacked) {
      let pos = 0;
      let neg = 0;
      series.forEach((s) => {
        const v = s.values[i] ?? 0;
        if (v >= 0) pos += v;
        else neg += v;
      });
      hi = Math.max(hi, pos);
      lo = Math.min(lo, neg);
    } else
      series.forEach((s) => {
        const v = s.values[i] ?? 0;
        hi = Math.max(hi, v);
        lo = Math.min(lo, v);
      });
  });
  const ticks = niceTicks(lo, hi);
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];
  const tickText = ticks.map((t) => formatCompact(t, meta));
  const left = Math.max(...tickText.map((t) => t.length)) * 6.5 + 14;
  const n = categories.length;
  const plotW = Math.max(width - left - 8, 10);
  const band = plotW / Math.max(n, 1);
  const longest = Math.max(...categories.map((c) => c.label.length));
  const rotate = longest * 6.2 > band - 4;
  const labelMax = rotate ? 16 : Math.max(4, Math.floor(band / 6.2));
  const bottom = rotate ? Math.min(16, longest) * 5 + 22 : 26;
  const top = 12;
  const plotH = Math.max(height - top - bottom, 20);
  const y = (v: number) => top + ((yMax - v) / (yMax - yMin || 1)) * plotH;
  const barW = Math.min(24, band * 0.7);
  const cx = (i: number) => left + band * i + band / 2;

  const tipFor = (i: number, evX: number, evY: number): Tip => ({
    x: evX,
    y: evY,
    title: categories[i].label,
    lines:
      series.length === 1
        ? [{ label: series[0].label, value: fmt(series[0].values[i], meta) }]
        : [
            ...series.map((s, si) => ({ color: colorOf(s, si), label: s.label, value: fmt(s.values[i], meta) })),
            ...(stacked && meta.op !== 'avg' && meta.op !== 'min' && meta.op !== 'max' ? [{ label: 'Total', value: fmt(series.reduce((t, s) => t + (s.values[i] ?? 0), 0), meta) }] : []),
          ],
  });

  const linePath = (s: ChartSeries) => {
    let d = '';
    let pen = false;
    s.values.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${cx(i)},${y(v)}`;
      pen = true;
    });
    return d;
  };

  return (
    <Frame height={height} label={`${meta.label} by ${categories.length} groups`} tip={tip} width={width} refEl={ref} series={series}>
      {/* grid + axis labels */}
      {ticks.map((t, i) => (
        <g key={t}>
          <line x1={left} x2={left + plotW} y1={y(t)} y2={y(t)} stroke={t === 0 ? '#d4d4d4' : GRID} strokeWidth={1} />
          <text x={left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={FONT} fill={AXIS_TEXT}>
            {tickText[i]}
          </text>
        </g>
      ))}
      {categories.map((c, i) =>
        rotate ? (
          <text key={c.key} transform={`translate(${cx(i)},${top + plotH + 10}) rotate(-35)`} textAnchor="end" fontSize={FONT} fill={AXIS_TEXT}>
            <title>{c.label}</title>
            {clip(c.label, labelMax)}
          </text>
        ) : (
          <text key={c.key} x={cx(i)} y={top + plotH + 16} textAnchor="middle" fontSize={FONT} fill={AXIS_TEXT}>
            <title>{c.label}</title>
            {clip(c.label, labelMax)}
          </text>
        ),
      )}

      {isLine && hover !== null && <line x1={cx(hover)} x2={cx(hover)} y1={top} y2={top + plotH} stroke="#9ca3af" strokeWidth={1} />}

      {/* marks */}
      {!isLine &&
        categories.map((c, i) => {
          let pos = 0;
          let neg = 0;
          const segs = series.map((s, si) => {
            const v = s.values[i] ?? 0;
            if (!v) return null;
            const from = v >= 0 ? pos : neg;
            const to = from + v;
            if (v >= 0) pos = to;
            else neg = to;
            return { si, s, from, to, v };
          });
          const live = segs.filter((x): x is NonNullable<typeof x> => Boolean(x));
          const lastPos = [...live].reverse().find((x) => x.v > 0);
          const lastNeg = [...live].reverse().find((x) => x.v < 0);
          const x0 = cx(i) - barW / 2;
          return (
            <g key={c.key}>
              {live.map((seg) => {
                const up = seg.v > 0;
                const yTop = y(Math.max(seg.from, seg.to));
                const yBot = y(Math.min(seg.from, seg.to));
                const isEnd = up ? seg === lastPos : seg === lastNeg;
                // 2px surface gap between stacked segments.
                const gap = stacked && !isEnd ? 2 : 0;
                const h = Math.max(yBot - yTop - gap, 0.5);
                const yy = up ? yTop + gap : yTop;
                const d = isEnd ? barPath(x0, yy, barW, h, up ? 'up' : 'down') : `M${x0},${yy}h${barW}v${h}h${-barW}Z`;
                return <path key={seg.s.key} d={d} fill={colorOf(seg.s, seg.si)} opacity={hover === null || hover === i ? 1 : 0.55} />;
              })}
              {/* value on the cap for a single series, where it fits */}
              {series.length === 1 && live[0] && band > 34 && (
                <text x={cx(i)} y={live[0].v >= 0 ? y(live[0].to) - 5 : y(live[0].to) + 12} textAnchor="middle" fontSize={FONT - 1} fill={INK}>
                  {formatCompact(live[0].v, meta)}
                </text>
              )}
              {/* hit target: the whole band */}
              <rect
                x={left + band * i}
                y={top}
                width={band}
                height={plotH}
                fill="transparent"
                tabIndex={0}
                aria-label={`${c.label}: ${series.map((s) => `${series.length > 1 ? `${s.label} ` : ''}${fmt(s.values[i], meta)}`).join(', ')}`}
                onMouseMove={(e) => {
                  const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                  setHover(i);
                  setTip(tipFor(i, e.clientX - r.left, e.clientY - r.top));
                }}
                onFocus={() => {
                  setHover(i);
                  setTip(tipFor(i, cx(i), top));
                }}
                onMouseLeave={() => {
                  setHover(null);
                  setTip(null);
                }}
                onBlur={() => {
                  setHover(null);
                  setTip(null);
                }}
              />
            </g>
          );
        })}

      {isLine && (
        <>
          {series.map((s, si) => (
            <path key={s.key} d={linePath(s)} fill="none" stroke={colorOf(s, si)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {series.map((s, si) =>
            s.values.map((v, i) =>
              v === null || (n > 24 && hover !== i && i !== n - 1) ? null : (
                <circle key={`${s.key}-${i}`} cx={cx(i)} cy={y(v)} r={4} fill={colorOf(s, si)} stroke={SURFACE} strokeWidth={2} />
              ),
            ),
          )}
          {/* end label for a single series */}
          {series.length === 1 && series[0].values[n - 1] !== null && (
            <text x={cx(n - 1)} y={y(series[0].values[n - 1]!) - 9} textAnchor="middle" fontSize={FONT - 1} fill={INK}>
              {formatCompact(series[0].values[n - 1]!, meta)}
            </text>
          )}
          <rect
            x={left}
            y={top}
            width={plotW}
            height={plotH}
            fill="transparent"
            tabIndex={0}
            aria-label={`${meta.label}, ${n} points. Use the table below for every value.`}
            onMouseMove={(e) => {
              const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
              const i = Math.min(n - 1, Math.max(0, Math.floor((e.clientX - r.left - left) / band)));
              setHover(i);
              setTip(tipFor(i, cx(i), e.clientY - r.top));
            }}
            onMouseLeave={() => {
              setHover(null);
              setTip(null);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              const i = Math.min(n - 1, Math.max(0, (hover ?? -1) + (e.key === 'ArrowRight' ? 1 : -1)));
              setHover(i);
              setTip(tipFor(i, cx(i), top));
            }}
            onBlur={() => {
              setHover(null);
              setTip(null);
            }}
          />
        </>
      )}
    </Frame>
  );
}

/* ------------------------------------------------------------------ */
/* Horizontal bars                                                     */
/* ------------------------------------------------------------------ */

function BarChart({ data }: { data: ChartData }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const { categories, series, meta } = data;
  const s = series[0];
  const rowH = 28;
  const height = categories.length * rowH + 8;
  const labelW = Math.min(160, Math.max(...categories.map((c) => c.label.length)) * 6.4 + 8, width * 0.35);
  const valueW = 64;
  const vals = s.values.map((v) => v ?? 0);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const plotW = Math.max(width - labelW - valueW - 8, 10);
  const x = (v: number) => labelW + 8 + ((v - lo) / (hi - lo || 1)) * plotW;
  const barH = Math.min(18, rowH - 8);

  return (
    <Frame height={height} label={`${meta.label} by ${categories.length} groups`} tip={tip} width={width} refEl={ref} series={series}>
      <line x1={x(0)} x2={x(0)} y1={0} y2={height - 4} stroke="#d4d4d4" strokeWidth={1} />
      {categories.map((c, i) => {
        const v = vals[i];
        const yy = i * rowH + (rowH - barH) / 2;
        const x0 = Math.min(x(0), x(v));
        const w = Math.abs(x(v) - x(0));
        const show = (ev: { clientX: number; clientY: number; currentTarget: SVGElement }) => {
          const r = (ev.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
          setTip({ x: ev.clientX - r.left, y: ev.clientY - r.top, title: c.label, lines: [{ label: s.label, value: fmt(s.values[i], meta) }] });
        };
        return (
          <g key={c.key}>
            <text x={labelW} y={yy + barH / 2} dy="0.32em" textAnchor="end" fontSize={FONT} fill={AXIS_TEXT}>
              <title>{c.label}</title>
              {clip(c.label, Math.floor(labelW / 6.4))}
            </text>
            <path d={barPath(x0, yy, Math.max(w, 0.5), barH, v >= 0 ? 'right' : 'left')} fill={SERIES_COLORS[0]} />
            <text x={(v >= 0 ? x(v) : x(0)) + 6} y={yy + barH / 2} dy="0.32em" fontSize={FONT - 1} fill={INK}>
              {formatCompact(v, meta)}
            </text>
            <rect
              x={0}
              y={i * rowH}
              width={width}
              height={rowH}
              fill="transparent"
              tabIndex={0}
              aria-label={`${c.label}: ${fmt(s.values[i], meta)}`}
              onMouseMove={show}
              onFocus={() => setTip({ x: x(v), y: yy, title: c.label, lines: [{ label: s.label, value: fmt(s.values[i], meta) }] })}
              onMouseLeave={() => setTip(null)}
              onBlur={() => setTip(null)}
            />
          </g>
        );
      })}
    </Frame>
  );
}

/* ------------------------------------------------------------------ */
/* Pie and donut                                                       */
/* ------------------------------------------------------------------ */

function PieChart({ data, height, donut }: { data: ChartData; height: number; donut: boolean }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const { categories, series, meta } = data;
  const vals = series[0].values.map((v) => Math.max(v ?? 0, 0));
  const total = vals.reduce((a, b) => a + b, 0);
  const sideLegend = width >= 420;
  const size = Math.min(height - 8, sideLegend ? width * 0.5 : width);
  const r = size / 2;
  const inner = donut ? r * 0.6 : 0;
  const cxp = sideLegend ? r + 4 : width / 2;
  const cyp = r + 4;
  const colors = categories.map((c, i) => (c.key === '__other' ? '#a3a3a3' : SERIES_COLORS[i]));

  const starts = vals.map((_, i) => vals.slice(0, i).reduce((a, b) => a + b, 0));
  const turn = (x: number) => -Math.PI / 2 + (total ? (x / total) * Math.PI * 2 : 0);
  const arcs = vals.map((v, i) => ({ i, a0: turn(starts[i]), a1: turn(starts[i] + v), v }));
  const pt = (rad: number, a: number) => [cxp + rad * Math.cos(a), cyp + rad * Math.sin(a)];
  const arcPath = (a0: number, a1: number) => {
    if (a1 - a0 >= Math.PI * 2 - 1e-6) a1 = a0 + Math.PI * 2 - 1e-4;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const [x0, y0] = pt(r, a0);
    const [x1, y1] = pt(r, a1);
    if (!inner) return `M${cxp},${cyp}L${x0},${y0}A${r},${r} 0 ${large} 1 ${x1},${y1}Z`;
    const [x2, y2] = pt(inner, a1);
    const [x3, y3] = pt(inner, a0);
    return `M${x0},${y0}A${r},${r} 0 ${large} 1 ${x1},${y1}L${x2},${y2}A${inner},${inner} 0 ${large} 0 ${x3},${y3}Z`;
  };
  const pct = (v: number) => (total ? `${((v / total) * 100).toFixed(1)}%` : '0%');

  const legend = (
    <ul className={`space-y-1 text-xs ${sideLegend ? 'absolute top-1 overflow-auto' : 'mt-2'}`} style={sideLegend ? { left: size + 24, right: 0, maxHeight: height - 8 } : undefined} aria-label="Legend">
      {categories.map((c, i) => (
        <li key={c.key} className={`flex items-center gap-1.5 rounded px-1 ${hover === i ? 'bg-gray-100' : ''}`}>
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colors[i] }} />
          <span className="min-w-0 truncate text-gray-600" title={c.label}>
            {c.label}
          </span>
          <span className="ml-auto pl-2 tabular-nums text-ink">{formatCompact(vals[i], meta)}</span>
          <span className="w-12 text-right tabular-nums text-muted">{pct(vals[i])}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <div>
      <div ref={ref} className="relative w-full" style={{ height: sideLegend ? height : size + 8 }}>
        {width > 0 && total > 0 && (
          <svg width={sideLegend ? size + 8 : width} height={size + 8} role="img" aria-label={`${meta.label}: ${categories.length} slices`}>
            {arcs.map((a) => (
              <path
                key={categories[a.i].key}
                d={arcPath(a.a0, a.a1)}
                fill={colors[a.i]}
                stroke={SURFACE}
                strokeWidth={2}
                strokeLinejoin="round"
                opacity={hover === null || hover === a.i ? 1 : 0.55}
                tabIndex={0}
                aria-label={`${categories[a.i].label}: ${fmt(a.v, meta)} (${pct(a.v)})`}
                onMouseMove={(e) => {
                  const rc = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                  setHover(a.i);
                  setTip({ x: e.clientX - rc.left, y: e.clientY - rc.top, title: categories[a.i].label, lines: [{ label: meta.label, value: fmt(a.v, meta) }, { label: 'Share', value: pct(a.v) }] });
                }}
                onFocus={() => {
                  setHover(a.i);
                  const [tx, ty] = pt(r * 0.7, (a.a0 + a.a1) / 2);
                  setTip({ x: tx, y: ty, title: categories[a.i].label, lines: [{ label: meta.label, value: fmt(a.v, meta) }, { label: 'Share', value: pct(a.v) }] });
                }}
                onMouseLeave={() => {
                  setHover(null);
                  setTip(null);
                }}
                onBlur={() => {
                  setHover(null);
                  setTip(null);
                }}
              />
            ))}
            {donut && (
              <>
                <text x={cxp} y={cyp - 4} textAnchor="middle" fontSize={Math.max(14, r / 5)} fontWeight={600} fill={INK}>
                  {formatCompact(total, meta)}
                </text>
                <text x={cxp} y={cyp + 14} textAnchor="middle" fontSize={FONT} fill={AXIS_TEXT}>
                  Total
                </text>
              </>
            )}
          </svg>
        )}
        {total <= 0 && <p className="py-10 text-center text-sm text-muted">Nothing to show: every value is zero.</p>}
        {sideLegend && legend}
        <Tooltip tip={tip} width={width} />
      </div>
      {!sideLegend && legend}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Funnel                                                              */
/* ------------------------------------------------------------------ */

function FunnelChart({ data }: { data: ChartData }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const { categories, series, meta } = data;
  const vals = series[0].values.map((v) => Math.max(v ?? 0, 0));
  const max = Math.max(...vals, 0);
  const rowH = 34;
  const gap = 2;
  const height = categories.length * rowH + 4;
  const labelW = Math.min(150, Math.max(...categories.map((c) => c.label.length)) * 6.4 + 8, width * 0.3);
  const valueW = 110;
  const plotW = Math.max(width - labelW - valueW - 16, 10);
  const mid = labelW + 8 + plotW / 2;
  // Each stage's ramp step, spread over the ramp's length.
  const step = (i: number) => FUNNEL_RAMP[Math.round((i / Math.max(categories.length - 1, 1)) * (Math.min(categories.length, FUNNEL_RAMP.length) - 1))];

  return (
    <Frame height={height} label={`Funnel of ${meta.label}, ${categories.length} stages`} tip={tip} width={width} refEl={ref} series={series}>
      {categories.map((c, i) => {
        const v = vals[i];
        const w = max ? Math.max((v / max) * plotW, 2) : 2;
        const yy = i * rowH + gap / 2;
        const conv = i > 0 && vals[i - 1] ? `${Math.round((v / vals[i - 1]) * 100)}% of previous` : null;
        const lines = [{ label: meta.label, value: fmt(series[0].values[i], meta) }, ...(conv ? [{ label: 'Conversion', value: conv.replace(' of previous', '') }] : [])];
        return (
          <g key={c.key}>
            <text x={labelW} y={yy + (rowH - gap) / 2} dy="0.32em" textAnchor="end" fontSize={FONT} fill={AXIS_TEXT}>
              <title>{c.label}</title>
              {clip(c.label, Math.floor(labelW / 6.4))}
            </text>
            <rect x={mid - w / 2} y={yy} width={w} height={rowH - gap} rx={4} fill={step(i)} />
            <text x={labelW + 16 + plotW} y={yy + (rowH - gap) / 2} dy="0.32em" fontSize={FONT} fill={INK}>
              {formatCompact(v, meta)}
              {conv && (
                <tspan fill={AXIS_TEXT} dx={6}>
                  {conv.replace(' of previous', '')}
                </tspan>
              )}
            </text>
            <rect
              x={0}
              y={i * rowH}
              width={width}
              height={rowH}
              fill="transparent"
              tabIndex={0}
              aria-label={`${c.label}: ${fmt(series[0].values[i], meta)}${conv ? `, ${conv}` : ''}`}
              onMouseMove={(e) => {
                const rc = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                setTip({ x: e.clientX - rc.left, y: e.clientY - rc.top, title: c.label, lines });
              }}
              onFocus={() => setTip({ x: mid, y: yy, title: c.label, lines })}
              onMouseLeave={() => setTip(null)}
              onBlur={() => setTip(null)}
            />
          </g>
        );
      })}
    </Frame>
  );
}

/* ------------------------------------------------------------------ */

export function ReportChartView({ data, height = 300 }: { data: ChartData; height?: number }) {
  return (
    <figure>
      {data.type === 'bar' && data.series.length === 1 ? (
        <BarChart data={data} />
      ) : data.type === 'pie' || data.type === 'donut' ? (
        <PieChart data={data} height={height} donut={data.type === 'donut'} />
      ) : data.type === 'funnel' ? (
        <FunnelChart data={data} />
      ) : (
        <CartesianChart data={data} height={height} />
      )}
      {data.note && <figcaption className="mt-1 text-xs text-muted">{data.note}</figcaption>}
    </figure>
  );
}
