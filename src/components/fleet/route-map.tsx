import { ExternalLink, MapPin } from 'lucide-react';
import { directionsUrl, routeStops } from '@/lib/fleet/route-stops';

const km = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} km`;

/**
 * A route drawn like a transit map: the start, each stop in between and the end on one line, with
 * the distance from the start and between stops where they are known.
 */
export function RouteMap({ values, editHref }: { values: Record<string, unknown>; editHref?: string }) {
  const stops = routeStops(values);
  const between = stops.length - 2;
  const total = stops[stops.length - 1].km;

  return (
    <section className="card overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <h2 className="text-sm font-semibold">Route map</h2>
        <span className="text-xs text-muted">
          {between ? `${between} stop${between === 1 ? '' : 's'} in between` : 'Non-stop'}
          {total ? ` · ${km(total)}` : ''}
        </span>
      </div>

      {/* A light map-like ground: faint grid dots behind the line. */}
      <ol className="relative px-4 py-4 [background-image:radial-gradient(circle,rgba(100,116,139,0.18)_1px,transparent_1px)] [background-size:14px_14px]">
        {stops.map((s, i) => {
          const next = stops[i + 1];
          const leg = next && s.km !== null && next.km !== null && next.km >= s.km ? next.km - s.km : null;
          const last = i === stops.length - 1;
          return (
            <li key={`${i}-${s.name}`} className="relative flex gap-3">
              {/* The line and the marker */}
              <div className="relative flex w-6 shrink-0 justify-center">
                {!last && <span aria-hidden className="absolute left-1/2 top-3 h-full w-1 -translate-x-1/2 rounded-full bg-el/70" />}
                {s.kind === 'end' ? (
                  <MapPin aria-hidden className="relative z-10 mt-0.5 h-5 w-5 fill-red-500 text-white" />
                ) : (
                  <span aria-hidden className={`relative z-10 mt-1 block rounded-full border-[3px] ${s.kind === 'start' ? 'h-4 w-4 border-el bg-el' : 'h-3.5 w-3.5 border-el bg-white'}`} />
                )}
              </div>
              <div className={`min-w-0 flex-1 ${last ? '' : 'pb-4'}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`truncate text-sm ${s.kind === 'stop' ? '' : 'font-semibold'}`}>{s.name}</span>
                  {s.km !== null && <span className="shrink-0 rounded bg-white/80 px-1.5 text-xs tabular-nums text-muted">{s.kind === 'start' ? 'Start' : km(s.km)}</span>}
                </div>
                {leg !== null && leg > 0 && <p className="mt-1 text-[11px] text-muted">↓ {km(leg)}</p>}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-gray-50 px-4 py-2 text-xs">
        {between === 0 && editHref ? (
          <a href={editHref} className="text-el hover:underline">
            Add stops in between
          </a>
        ) : (
          <span className="text-muted">Stops come from Stops in Between.</span>
        )}
        <a href={directionsUrl(stops)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-el hover:underline">
          Open in Google Maps <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </section>
  );
}
