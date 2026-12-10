import { cache } from 'react';

/**
 * The signed-in company's time zone for the page being rendered, so the shared date helpers
 * show times in it without every caller passing it along. Set when the user is loaded
 * (auth/current); React's cache keeps one box per request on the server. In the browser and
 * outside a request the box is new each time, so times fall back to India time there.
 */
const box = cache((): { tz?: string } => ({}));

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

export function setRequestTimeZone(tz: string | null | undefined) {
  if (tz) box().tz = tz;
}

export function requestTimeZone(): string {
  return box().tz || DEFAULT_TIME_ZONE;
}
