/**
 * Calendar sync: each user has a private feed of their meetings and queued calls that Google
 * Calendar, Outlook or a phone's calendar subscribes to ("From URL"), plus one-off "Add to Google
 * Calendar" links. The feed address is signed, so it needs no sign-in. Server-only.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getSecret } from '@/lib/auth/session';

const sig = (userId: string) => createHmac('sha256', getSecret()).update(`vinnora-calendar:${userId}`).digest('base64url').slice(0, 24);

export const calendarPath = (userId: string) => `/api/calendar/${userId}.${sig(userId)}.ics`;

export function openCalendarToken(token: string): string | null {
  const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{24})(?:\.ics)?$/.exec(token);
  if (!m) return null;
  const a = Buffer.from(sig(m[1]));
  const b = Buffer.from(m[2]);
  return a.length === b.length && timingSafeEqual(a, b) ? m[1] : null;
}

const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Google Calendar "add event" link for a meeting. */
export function googleCalendarLink(e: { title: string; startAt: string; endAt: string; details?: string; location?: string }) {
  const p = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates: `${stamp(e.startAt)}/${stamp(e.endAt)}` });
  if (e.details) p.set('details', e.details.slice(0, 1500));
  if (e.location) p.set('location', e.location);
  return `https://calendar.google.com/calendar/render?${p}`;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Lines longer than 75 octets are folded, as the format requires. */
const fold = (line: string) => line.replace(/(.{74})(?=.)/g, '$1\r\n ');

export interface CalendarEvent {
  uid: string;
  title: string;
  start: string;
  end?: string;
  allDay?: boolean;
  description?: string;
  location?: string;
  url?: string;
}

export function icsFeed(name: string, events: CalendarEvent[]) {
  const now = stamp(new Date().toISOString());
  const day = (d: string) => d.slice(0, 10).replace(/-/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vinnora//CRM//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(name)}`];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${now}`);
    if (e.allDay) {
      const next = new Date(`${e.start.slice(0, 10)}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${day(e.start)}`, `DTEND;VALUE=DATE:${day(next.toISOString())}`);
    } else {
      lines.push(`DTSTART:${stamp(e.start)}`, `DTEND:${stamp(e.end ?? new Date(new Date(e.start).getTime() + 30 * 60_000).toISOString())}`);
    }
    lines.push(`SUMMARY:${esc(e.title)}`);
    if (e.description) lines.push(`DESCRIPTION:${esc(e.description)}`);
    if (e.location) lines.push(`LOCATION:${esc(e.location)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
