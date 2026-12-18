/**
 * Coloured pieces of a home dashboard, in the colours everyone reads the same way: red for expired
 * or overdue, amber for due soon, green for in order, blue for plain information and grey for
 * inactive. Server components.
 */
import Link from 'next/link';
import { Fuel, Gauge, IndianRupee, Milestone, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import type { HomeHealth, HomeMetric, HomeTone } from '@/lib/home/app-home';

export const TONES: Record<HomeTone, { edge: string; tint: string; text: string; solid: string; pill: string }> = {
  red: { edge: 'border-t-red-500', tint: 'bg-red-50', text: 'text-red-700', solid: 'bg-red-500', pill: 'bg-red-100 text-red-800' },
  amber: { edge: 'border-t-amber-500', tint: 'bg-amber-50', text: 'text-amber-700', solid: 'bg-amber-500', pill: 'bg-amber-100 text-amber-800' },
  green: { edge: 'border-t-emerald-500', tint: 'bg-emerald-50', text: 'text-emerald-700', solid: 'bg-emerald-500', pill: 'bg-emerald-100 text-emerald-800' },
  blue: { edge: 'border-t-sky-500', tint: 'bg-sky-50', text: 'text-sky-700', solid: 'bg-sky-500', pill: 'bg-sky-100 text-sky-800' },
  grey: { edge: 'border-t-gray-300', tint: 'bg-gray-100', text: 'text-gray-600', solid: 'bg-gray-300', pill: 'bg-gray-100 text-gray-700' },
};

const ICONS = { gauge: Gauge, fuel: Fuel, rupee: IndianRupee, wallet: Wallet, up: TrendingUp, down: TrendingDown, road: Milestone } as const;
export type MetricIcon = keyof typeof ICONS;

/** A number tile with a coloured edge and icon; the value itself turns red or amber when it is a warning. */
export function ToneMetric({ m }: { m: HomeMetric }) {
  const t = TONES[m.tone ?? 'blue'];
  const Icon = m.icon ? ICONS[m.icon] : null;
  const warn = m.tone === 'red' || m.tone === 'amber';
  return (
    <Link href={m.href} className={`card group flex flex-col border-t-4 p-4 transition hover:shadow-md ${t.edge}`}>
      <span className="flex items-center gap-2">
        {Icon && (
          <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${t.tint} ${t.text}`}>
            <Icon className="h-4 w-4" />
          </span>
        )}
        <span className="text-xs font-medium text-muted">{m.label}</span>
      </span>
      <span className={`mt-2 text-2xl font-semibold tabular-nums tracking-tight ${warn ? t.text : ''}`}>{m.value}</span>
      {m.sub && <span className={`mt-0.5 text-xs ${m.alert ? `font-medium ${t.text}` : 'text-muted'}`}>{m.sub}</span>}
    </Link>
  );
}

/** How things stand at a glance: one bar per subject, split by colour, with the counts under it. */
export function HealthCards({ health }: { health: HomeHealth[] }) {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {health.map((h) => {
        const total = h.segments.reduce((s, x) => s + x.value, 0);
        const worst = h.segments.find((x) => x.value > 0 && (x.tone === 'red' || x.tone === 'amber'));
        return (
          <Link key={h.key} href={h.href} className={`card block border-t-4 p-4 transition hover:shadow-md ${TONES[worst?.tone ?? 'green'].edge}`}>
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">{h.title}</h2>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONES[worst?.tone ?? 'green'].pill}`}>{worst ? `${worst.value} ${worst.label.toLowerCase()}` : total ? 'All in order' : 'Nothing yet'}</span>
            </div>
            <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-gray-100" role="img" aria-label={h.segments.map((x) => `${x.value} ${x.label}`).join(', ')}>
              {h.segments.map((x) => (x.value > 0 ? <span key={x.label} className={TONES[x.tone].solid} style={{ width: `${(x.value / total) * 100}%` }} /> : null))}
            </div>
            <dl className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {h.segments.map((x) => (
                <div key={x.label} className="flex items-center gap-1.5">
                  <span className={`h-2.5 w-2.5 rounded-full ${TONES[x.tone].solid}`} aria-hidden />
                  <dt className="text-muted">{x.label}</dt>
                  <dd className={`font-semibold tabular-nums ${x.value > 0 && x.tone !== 'grey' && x.tone !== 'green' ? TONES[x.tone].text : ''}`}>{x.value}</dd>
                </div>
              ))}
            </dl>
          </Link>
        );
      })}
    </div>
  );
}
