/**
 * A route's stops for the route map: the start, the stops in between (the Stops in Between field, one
 * per line, optionally "Place, km from the start") and the end. Client-safe.
 */

export interface RouteStop {
  name: string;
  /** Distance from the start, when known. */
  km: number | null;
  kind: 'start' | 'stop' | 'end';
}

/** "Katpadi, 8" → Katpadi at 8 km; "Koyambedu, Chennai" stays one name (the part after the comma isn't a number). */
export function parseStop(line: string): { name: string; km: number | null } {
  const text = line.replace(/\s+/g, ' ').trim();
  const m = /^(.*?)[,;–-]\s*(\d+(?:\.\d+)?)\s*(?:km)?$/i.exec(text);
  if (m && m[1].trim()) return { name: m[1].trim(), km: Number(m[2]) };
  return { name: text, km: null };
}

export function routeStops(values: Record<string, unknown>): RouteStop[] {
  const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
  const total = Number(values.distanceKm);
  const between = str(values.stops)
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:\d+[.)]|[-•*])\s+/, '')) // list numbering or bullets typed in
    .filter((l) => l.trim())
    .map((l) => ({ ...parseStop(l), kind: 'stop' as const }));
  return [
    { name: str(values.fromPlace) || 'Start', km: 0, kind: 'start' },
    ...between,
    { name: str(values.toPlace) || 'End', km: Number.isFinite(total) && total > 0 ? total : null, kind: 'end' },
  ];
}

/** Directions in Google Maps through every stop, opened only when the user clicks it. */
export function directionsUrl(stops: RouteStop[]): string {
  const q = new URLSearchParams({ api: '1', origin: stops[0].name, destination: stops[stops.length - 1].name, travelmode: 'driving' });
  const via = stops.slice(1, -1).map((s) => s.name);
  if (via.length) q.set('waypoints', via.slice(0, 9).join('|'));
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}
