/**
 * Online booking: free slots of an appointment type (its hours, length, gaps, a day's limit, the
 * hosts' other bookings and meetings, or a resource's), booking without double booking, the host
 * chosen on a team, video call links, emails to the customer and the team, cancelling and moving
 * with a cut-off, reminders and what the bookings say. Server-only.
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { normalizeMobile } from '@/lib/automation/senders';
import { records } from '@/lib/db/schema';
import { saveRecord } from '@/lib/data/records';
import { adminContext, isId, num, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { EMAIL_RE } from '@/lib/marketing/common';
import { withRecord } from '@/lib/ops/tasks';
import { addDays, appOrigin, bookingToken, emailUsers, isDay, usersById, type Result, type Values } from './common';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
type Windows = [number, number][][]; // per weekday: [from, to) minutes

/**
 * "Mon–Fri 10:00–13:00, 14:00–18:00; Sat 10:00–14:00" → minutes per weekday. Anything unreadable:
 * Monday to Saturday, 10:00–18:00.
 */
export function parseAvailability(text: string): Windows {
  const out: Windows = Array.from({ length: 7 }, () => []);
  for (const part of str(text).toLowerCase().replace(/[–—]/g, '-').split(/[;\n]+/)) {
    const days = new Set<number>();
    const range = /(sun|mon|tue|wed|thu|fri|sat)[a-z]*\s*-\s*(sun|mon|tue|wed|thu|fri|sat)/.exec(part);
    if (range) {
      for (let i = DAYS.indexOf(range[1]); ; i = (i + 1) % 7) {
        days.add(i);
        if (i === DAYS.indexOf(range[2])) break;
      }
    } else for (const d of part.matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)/g)) days.add(DAYS.indexOf(d[1]));
    if (/daily|every ?day/.test(part)) for (let i = 0; i < 7; i++) days.add(i);
    const times = [...part.matchAll(/(\d{1,2})[:.](\d{2})\s*(am|pm)?\s*-\s*(\d{1,2})[:.](\d{2})\s*(am|pm)?/g)];
    if (!days.size || !times.length) continue;
    const m = (h: string, mm: string, ap?: string) => {
      let x = Number(h);
      if (ap === 'pm' && x < 12) x += 12;
      if (ap === 'am' && x === 12) x = 0;
      return x * 60 + Number(mm);
    };
    for (const d of days) for (const t of times) {
      const a = m(t[1], t[2], t[3]);
      const b = m(t[4], t[5], t[6]);
      if (b > a) out[d].push([a, b]);
    }
  }
  if (out.every((d) => !d.length)) for (let i = 1; i <= 6; i++) out[i].push([600, 1080]);
  return out;
}

/** Offset of a time zone from UTC, in minutes, at an instant (India: 330). */
export function tzOffset(tz: string, at = new Date()): number {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz || 'Asia/Kolkata', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((p) => [p.type, p.value]));
    const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
    return Math.round((local - Math.floor(at.getTime() / 60000) * 60000) / 60000);
  } catch {
    return 330;
  }
}

export interface Slot {
  start: string; // ISO
  end: string;
  hosts: string[];
  resources: string[];
}

interface Busy {
  who: string;
  a: number;
  b: number;
}

/** Bookable slots of a type from `fromDay` for `days` days (in the type's time zone). */
export async function freeSlots(orgId: string, type: RawRecord, fromDay: string, days = 7, party = 1): Promise<Slot[]> {
  const tz = str(type.data.timezone) || 'Asia/Kolkata';
  const len = Math.max(5, num(type.data.durationMinutes) || 30);
  const every = Math.max(5, num(type.data.slotMinutes) || len);
  const gap = Math.max(0, num(type.data.bufferMinutes));
  const perDay = num(type.data.maxPerDay);
  const windows = parseAvailability(str(type.data.availability));
  const now = Date.now();
  const earliest = now + Math.max(0, num(type.data.minNoticeHours)) * 3600000;
  const latest = now + (num(type.data.maxDaysAhead) || 30) * 86400000;
  const off = tzOffset(tz) * 60000;

  // Who or what can take it.
  const mode = str(type.data.bookWith) || 'Me';
  let hosts: string[] = [];
  let resources: RawRecord[] = [];
  if (mode === 'A Resource') resources = (await rawRecords(orgId, 'AppointmentResource', sql`${records.data}->>'appointmentType' = ${type.id}`, 200)).filter((r) => r.data.isActive !== false && (num(r.data.capacity) || 1) >= party);
  else if (mode === 'Whoever on the Team Is Free') hosts = (await rawRecords(orgId, 'AppointmentHost', sql`${records.data}->>'appointmentType' = ${type.id}`, 200)).filter((h) => h.data.isActive !== false && isId(h.data.user)).map((h) => str(h.data.user));
  else if (type.ownerId) hosts = [type.ownerId];
  if (!hosts.length && !resources.length) return [];

  // What is already taken, from a day before to a day after the period.
  const lo = new Date(Date.parse(`${fromDay}T00:00:00Z`) - off - 86400000).toISOString();
  const hi = new Date(Date.parse(`${addDays(fromDay, days)}T00:00:00Z`) - off + 86400000).toISOString();
  const booked = (await rawRecords(orgId, 'Appointment', sql`${records.data}->>'startAt' < ${hi} and coalesce(${records.data}->>'endAt', ${records.data}->>'startAt') > ${lo}`, 20000)).filter((b) => !['Cancelled', 'Rescheduled', 'No-show'].includes(str(b.data.status)));
  const busy: Busy[] = [];
  for (const b of booked) {
    const a = Date.parse(str(b.data.startAt));
    const e = Date.parse(str(b.data.endAt)) || a + len * 60000;
    if (isId(b.data.resource)) busy.push({ who: `r:${str(b.data.resource)}`, a, b: e });
    if (isId(b.data.assignedTo)) busy.push({ who: `u:${str(b.data.assignedTo)}`, a, b: e });
  }
  if (hosts.length) {
    const meetings = await rawRecords(orgId, 'Meeting', sql`${records.ownerId}::text = any(${`{${hosts.join(',')}}`}::text[]) and ${records.data}->>'startAt' < ${hi} and coalesce(${records.data}->>'endAt', ${records.data}->>'startAt') > ${lo}`, 5000);
    for (const m of meetings) {
      const a = Date.parse(str(m.data.startAt));
      busy.push({ who: `u:${m.ownerId}`, a, b: Date.parse(str(m.data.endAt)) || a + 3600000 });
    }
  }
  const bookedOnDay = (day: string, who: string) => booked.filter((b) => (who.startsWith('u:') ? `u:${str(b.data.assignedTo)}` : `r:${str(b.data.resource)}`) === who && new Date(Date.parse(str(b.data.startAt)) + off).toISOString().slice(0, 10) === day).length;
  const free = (who: string, a: number, b: number) => !busy.some((x) => x.who === who && x.a < b + gap * 60000 && x.b > a - gap * 60000);

  const out: Slot[] = [];
  for (let d = 0; d < days; d++) {
    const day = addDays(fromDay, d);
    if (isDay(type.data.availableFrom) && day < str(type.data.availableFrom)) continue;
    if (isDay(type.data.availableTo) && day > str(type.data.availableTo)) continue;
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    for (const [from, to] of windows[dow]) {
      for (let t = from; t + len <= to; t += every) {
        const a = Date.parse(`${day}T00:00:00Z`) - off + t * 60000;
        const b = a + len * 60000;
        if (a < earliest || a > latest) continue;
        const okHosts = hosts.filter((h) => free(`u:${h}`, a, b) && (!perDay || bookedOnDay(day, `u:${h}`) < perDay));
        const okRes = resources.filter((r) => free(`r:${r.id}`, a, b) && (!perDay || bookedOnDay(day, `r:${r.id}`) < perDay)).map((r) => r.id);
        if (okHosts.length || okRes.length) out.push({ start: new Date(a).toISOString(), end: new Date(b).toISOString(), hosts: okHosts, resources: okRes });
      }
    }
  }
  return out;
}

/** An open-for-booking type by workspace and link name. */
export async function bookableType(orgId: string, slug: string): Promise<RawRecord | null> {
  if (!isId(orgId) || !/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const [t] = await rawRecords(orgId, 'AppointmentType', sql`${records.data}->>'slug' = ${slug}`, 1);
  if (!t || t.data.isActive === false) return null;
  return t;
}

/** Questions of a type: "What is it about? *" → required. */
export const questionsOf = (t: RawRecord) =>
  str(t.data.questions)
    .split('\n')
    .map((q) => q.trim())
    .filter(Boolean)
    .slice(0, 12)
    .map((q) => ({ text: q.replace(/\s*\*$/, ''), required: /\*$/.test(q) }));

export interface BookingInput {
  start: string;
  name: string;
  email: string;
  mobile?: string;
  answers?: Record<string, string>;
  guests?: string;
  party?: number;
  timezone?: string;
  language?: string;
}

const g = globalThis as unknown as { __vinnoraBooking?: Map<string, Promise<unknown>> };
const locks = (g.__vinnoraBooking ??= new Map());
/** One booking at a time per type, so two people can't take the same slot. */
async function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(key, next.catch(() => undefined));
  return next;
}

export async function book(orgId: string, slug: string, input: BookingInput): Promise<Result & { token?: string }> {
  const type = await bookableType(orgId, slug);
  if (!type) return { ok: false, error: 'This booking page is not available' };
  const admin = await adminContext(orgId);
  if (!admin) return { ok: false, error: 'This booking page is not available' };
  const name = str(input.name).slice(0, 120);
  const email = str(input.email).toLowerCase();
  if (!name) return { ok: false, error: 'Enter your name' };
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'Enter a valid email' };
  const qs = questionsOf(type);
  const answers = input.answers ?? {};
  const missing = qs.find((q, i) => q.required && !str(answers[String(i)]));
  if (missing) return { ok: false, error: `Please answer: ${missing.text}` };
  const guests = str(input.guests).split(/[,;\s]+/).filter(Boolean);
  if (guests.length && type.data.allowGuests !== true) return { ok: false, error: 'Guests can’t be added to this appointment' };
  if (guests.some((x) => !EMAIL_RE.test(x)) || guests.length > 10) return { ok: false, error: 'Check the guests’ emails' };
  const party = Math.max(1, Math.min(100, Math.round(num(input.party) || 1)));

  return serial(`${orgId}:${type.id}`, async () => {
    const start = new Date(str(input.start));
    if (Number.isNaN(start.getTime())) return { ok: false, error: 'Choose a time' };
    const tz = str(type.data.timezone) || 'Asia/Kolkata';
    const day = new Date(start.getTime() + tzOffset(tz, start) * 60000).toISOString().slice(0, 10);
    const slot = (await freeSlots(orgId, type, day, 1, party)).find((s) => s.start === start.toISOString());
    if (!slot) return { ok: false, error: 'Sorry, that time was just taken: please choose another' };

    // On a team: someone who speaks their language, else whoever has the fewest bookings that day.
    let host: string | undefined;
    if (slot.hosts.length) {
      let pool = slot.hosts;
      if (str(input.language) && slot.hosts.length > 1) {
        const hostRecs = await rawRecords(orgId, 'AppointmentHost', sql`${records.data}->>'appointmentType' = ${type.id}`, 200);
        const speaks = pool.filter((u) => hostRecs.some((h) => h.data.user === u && str(h.data.languages).toLowerCase().includes(str(input.language).toLowerCase())));
        if (speaks.length) pool = speaks;
      }
      const sameDay = await rawRecords(orgId, 'Appointment', sql`substr(${records.data}->>'startAt', 1, 10) = ${slot.start.slice(0, 10)}`, 5000);
      host = [...pool].sort((a, b) => sameDay.filter((x) => x.data.assignedTo === a).length - sameDay.filter((x) => x.data.assignedTo === b).length)[0];
    }
    const resource = slot.resources[0];

    const { findPerson, receiveLead } = await import('@/lib/sales/inbound');
    const match = await findPerson(orgId, email, str(input.mobile));
    const links: Values = {};
    if (match?.object === 'Contact') {
      links.contact = match.record.id;
      links.customer = match.record.data.customer;
    } else if (match?.object === 'Customer') links.customer = match.record.id;
    else if (match?.object === 'Enquiry') links.enquiry = match.record.id;
    if (type.data.createEnquiry === true && !match) {
      const r = await receiveLead(admin, { lastName: name, email, mobile: str(input.mobile) || undefined, source: 'Website', requirement: `Booked: ${type.name}`.slice(0, 255), message: qs.map((q, i) => `${q.text}: ${str(answers[String(i)])}`).join('\n') || undefined });
      if (r.object === 'Enquiry') links.enquiry = r.id;
    }
    const fee = num(type.data.fee);
    const status = type.data.upfrontPayment === true && fee > 0 ? 'Waiting for Payment' : type.data.needsConfirmation === true ? 'Booked' : 'Confirmed';
    const video = str(type.data.videoCall);
    const meetingLink = video.startsWith('Jitsi') ? `https://meet.jit.si/${(admin.org.name || 'meet').replace(/[^A-Za-z0-9]+/g, '')}-${randomBytes(6).toString('hex')}` : video.startsWith('Fixed') ? str(type.data.fixedMeetingLink) || undefined : undefined;
    const answersText = qs.map((q, i) => `${q.text}: ${str(answers[String(i)]) || '—'}`).join('\n');
    const { id } = await saveRecord(
      admin,
      'Appointment',
      null,
      {
        name: `${type.name}: ${name}`.slice(0, 255),
        appointmentType: type.id,
        bookedBy: name,
        email,
        mobile: str(input.mobile) || undefined,
        startAt: slot.start,
        endAt: slot.end,
        status,
        bookedVia: 'Booking Page',
        assignedTo: host,
        resource,
        partySize: party > 1 ? party : undefined,
        guests: guests.join(', ') || undefined,
        answers: answersText || undefined,
        timezone: str(input.timezone).slice(0, 60) || undefined,
        language: str(input.language).slice(0, 40) || undefined,
        meetingLink,
        ownerId: host ?? type.ownerId ?? admin.user.id,
        ...links,
      },
      { quiet: true, skipDuplicateCheck: true },
    );
    const appt = (await rawRecord(orgId, 'Appointment', id))!;
    await bookingEmails(admin, type, appt, 'booked');
    return { ok: true, message: status === 'Confirmed' ? 'You’re booked' : status === 'Waiting for Payment' ? 'Booked: it is confirmed once the fee is paid' : 'Booked: we will confirm it shortly', id, token: bookingToken(id) };
  });
}

const when = (iso: string, tz: string) => new Date(iso).toLocaleString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: tz || 'Asia/Kolkata' });

/** Emails about a booking: to the customer (and guests), the host and the "also tell" list. */
export async function bookingEmails(cu: CU, type: RawRecord, a: RawRecord, what: 'booked' | 'cancelled' | 'moved' | 'confirmed' | 'reminder') {
  const { sendOrQueue } = await import('@/lib/automation/outbox');
  const email = (to: string[], subject: string, text: string) => sendOrQueue(cu.org.id, { kind: 'email', payload: { fromName: cu.org.name, to, subject, text } });
  const { googleCalendarLink } = await import('@/lib/sales/calendar');
  const tz = str(a.data.timezone) || str(type.data.timezone) || 'Asia/Kolkata';
  const manage = `${appOrigin()}/book/manage/${bookingToken(a.id)}`;
  const host = isId(a.data.assignedTo) ? (await usersById(cu.org.id, [a.data.assignedTo])).get(str(a.data.assignedTo)) : undefined;
  const resource = isId(a.data.resource) ? await rawRecord(cu.org.id, 'AppointmentResource', a.data.resource) : null;
  const lines = [
    `${type.name}${host ? ` with ${host.name}` : ''}${resource ? ` (${resource.name})` : ''}`,
    when(str(a.data.startAt), tz) + (tz !== 'Asia/Kolkata' ? ` (${tz})` : ''),
    str(a.data.meetingLink) ? `Video call: ${str(a.data.meetingLink)}` : str(type.data.location) ? `Where: ${str(type.data.location)}` : '',
    str(type.data.instructions),
  ].filter(Boolean);
  const head = { booked: str(a.data.status) === 'Confirmed' ? 'Your appointment is confirmed' : 'We have your booking', confirmed: 'Your appointment is confirmed', cancelled: 'Your appointment is cancelled', moved: 'Your appointment has moved', reminder: 'A reminder of your appointment' }[what];
  const cal = what === 'cancelled' ? '' : `Add to Google Calendar: ${googleCalendarLink({ title: `${type.name} – ${cu.org.name}`, startAt: str(a.data.startAt), endAt: str(a.data.endAt) || str(a.data.startAt), details: str(a.data.meetingLink), location: str(a.data.meetingLink) || str(type.data.location) })}`;
  const toCustomer = [str(a.data.email), ...str(a.data.guests).split(/[,;\s]+/)].filter((x) => EMAIL_RE.test(x));
  if (toCustomer.length) {
    await email(
      toCustomer,
      `${head}: ${type.name}`,
      `Hello ${str(a.data.bookedBy)},\n\n${head}.\n\n${lines.join('\n')}\n\n${cal}${what === 'cancelled' ? '' : `\n\nTo cancel or move it: ${manage}`}\n\n${cu.org.name}`,
    );
  }
  if (what === 'reminder') return;
  const cc = str(type.data.ccEmails).split(/[,;\s]+/).filter((x) => EMAIL_RE.test(x));
  const staffText = `${str(a.data.bookedBy)} <${str(a.data.email)}>${str(a.data.mobile) ? ` ${str(a.data.mobile)}` : ''}\n${lines.join('\n')}${str(a.data.answers) ? `\n\n${str(a.data.answers)}` : ''}${appOrigin() ? `\n\n${appOrigin()}/app/crm/Appointment/${a.id}` : ''}`;
  const subject = `${what === 'booked' ? 'New booking' : what === 'cancelled' ? 'Booking cancelled' : what === 'moved' ? 'Booking moved' : 'Booking confirmed'}: ${type.name}, ${when(str(a.data.startAt), str(type.data.timezone))}`;
  await emailUsers(cu, [a.data.assignedTo ?? type.ownerId], subject, staffText, { includeSelf: true });
  if (cc.length) await email(cc, subject, staffText);
}

/** What the customer may still do with a booking (cancel or move before the type's cut-off). */
export function canChange(type: RawRecord, a: RawRecord): { ok: boolean; why?: string } {
  if (['Cancelled', 'Completed', 'No-show', 'Rescheduled'].includes(str(a.data.status))) return { ok: false, why: `This appointment is ${str(a.data.status).toLowerCase()}` };
  const cut = num(type.data.cancelHours ?? 24);
  if (Date.parse(str(a.data.startAt)) - Date.now() < cut * 3600000) return { ok: false, why: `Changes are possible up to ${cut} hours before: please call us` };
  return { ok: true };
}

export async function cancelBooking(orgId: string, id: string, reason: string): Promise<Result> {
  const admin = await adminContext(orgId);
  const a = await rawRecord(orgId, 'Appointment', id);
  const type = a ? await rawRecord(orgId, 'AppointmentType', a.data.appointmentType) : null;
  if (!admin || !a || !type) return { ok: false, error: 'Booking not found' };
  const c = canChange(type, a);
  if (!c.ok) return { ok: false, error: c.why! };
  await patchData(orgId, id, { status: 'Cancelled', notes: [str(a.data.notes), `Cancelled by the customer${str(reason) ? `: ${str(reason).slice(0, 300)}` : ''}`].filter(Boolean).join('\n') });
  await bookingEmails(admin, type, { ...a, data: { ...a.data, status: 'Cancelled' } }, 'cancelled');
  return { ok: true, message: 'Your appointment is cancelled' };
}

/** Moves a booking to another free time: the old one is marked Rescheduled, a new one made. */
export async function moveBooking(orgId: string, id: string, start: string): Promise<Result & { token?: string }> {
  const a = await rawRecord(orgId, 'Appointment', id);
  const type = a ? await rawRecord(orgId, 'AppointmentType', a.data.appointmentType) : null;
  if (!a || !type || !str(type.data.slug)) return { ok: false, error: 'Booking not found' };
  const c = canChange(type, a);
  if (!c.ok) return { ok: false, error: c.why! };
  // Free the old slot first, so the same host can keep it nearby.
  await patchData(orgId, id, { status: 'Rescheduled' });
  const r = await book(orgId, str(type.data.slug), { start, name: str(a.data.bookedBy), email: str(a.data.email), mobile: str(a.data.mobile), guests: str(a.data.guests), party: num(a.data.partySize) || 1, timezone: str(a.data.timezone), language: str(a.data.language), answers: Object.fromEntries(str(a.data.answers).split('\n').map((l, i) => [String(i), l.replace(/^[^:]*:\s*/, '').replace(/^—$/, '')])) });
  if (!r.ok) {
    await patchData(orgId, id, { status: a.data.status });
    return r;
  }
  return { ...r, message: 'Your appointment has moved' };
}

/** Reminders for bookings starting within each type's reminder time. */
export async function bookingReminders(admin: CU) {
  const orgId = admin.org.id;
  const soon = new Date(Date.now() + 7 * 86400000).toISOString();
  const now = new Date().toISOString();
  const list = await rawRecords(orgId, 'Appointment', sql`${records.data}->>'startAt' between ${now} and ${soon} and coalesce(${records.data}->>'reminderSentAt', '') = '' and ${records.data}->>'status' in ('Booked', 'Confirmed')`, 2000);
  const types = new Map((await rawRecords(orgId, 'AppointmentType', undefined, 500)).map((t) => [t.id, t]));
  const { sendOrQueue } = await import('@/lib/automation/outbox');
  let n = 0;
  for (const a of list) {
    const type = types.get(str(a.data.appointmentType));
    const hours = num(type?.data.reminderHours ?? 24);
    if (!type || hours <= 0 || Date.parse(str(a.data.startAt)) - Date.now() > hours * 3600000) continue;
    // Noted and queued together: a server that stops here neither forgets the reminder nor sends it twice.
    await withRecord(orgId, a.id, async (r) => {
      if (str(r.data.reminderSentAt) || str(r.data.startAt) !== str(a.data.startAt) || !['Booked', 'Confirmed'].includes(str(r.data.status))) return;
      await patchData(orgId, r.id, { reminderSentAt: now });
      await bookingEmails(admin, type, r, 'reminder');
      const mobile = normalizeMobile(str(r.data.mobile));
      if (type.data.reminderSms === true && mobile) await sendOrQueue(orgId, { kind: 'sms', payload: { to: mobile, text: `Reminder: ${type.name} on ${when(str(r.data.startAt), str(type.data.timezone))}. ${admin.org.name}` } });
      n++;
    });
  }
  return n;
}

/** Appointment type rules: a clean link name (unique) and the booking link. */
export async function appointmentTypeBeforeSave(cu: CU, id: string | null, next: Values, errors: Record<string, string>) {
  let slug = str(next.slug).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  if (!slug) slug = str(next.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'meeting';
  const [clash] = await rawRecords(cu.org.id, 'AppointmentType', sql`${records.data}->>'slug' = ${slug}`, 2);
  if (clash && clash.id !== id) {
    if (str(next.slug)) errors.slug ||= 'Another appointment type uses this link name';
    else slug = `${slug}-${randomBytes(2).toString('hex')}`;
  }
  next.slug = slug;
  const origin = appOrigin() || (await (await import('@/lib/marketing/common')).originFor(cu.org.id));
  next.bookingUrl = `${origin}/book/${cu.org.id}/${slug}`;
  if (str(next.videoCall).startsWith('Fixed') && !/^https:\/\//.test(str(next.fixedMeetingLink))) errors.fixedMeetingLink ||= 'Enter the meeting link (https://…)';
}

/** A booking confirmed, cancelled or moved by the team: the customer is told. */
export async function appointmentAfterSave(cu: CU, id: string, saved: Values, isNew: boolean, before: Values | null) {
  if (isNew || !before) return;
  const status = str(saved.status);
  const moved = str(before.startAt) !== str(saved.startAt) && ['Booked', 'Confirmed'].includes(status);
  const what = moved ? 'moved' : status !== str(before.status) ? (status === 'Confirmed' ? 'confirmed' : status === 'Cancelled' ? 'cancelled' : null) : null;
  if (!what) return;
  const type = await rawRecord(cu.org.id, 'AppointmentType', saved.appointmentType);
  if (type) await bookingEmails(cu, type, { id, name: str(saved.name), ownerId: str(saved.ownerId) || null, data: saved }, what);
}

/** A fee marked paid confirms a booking waiting for payment. */
export function appointmentBeforeSave(next: Values, before: Values | null) {
  if (next.feePaid === true && before?.feePaid !== true && str(next.status) === 'Waiting for Payment') next.status = 'Confirmed';
  if (str(next.startAt) && !str(next.endAt)) next.endAt = new Date(Date.parse(str(next.startAt)) + 30 * 60000).toISOString();
}

/** Database clock for the booking page's "today" in the type's zone. */
export const typeToday = (type: RawRecord) => new Date(Date.now() + tzOffset(str(type.data.timezone) || 'Asia/Kolkata') * 60000).toISOString().slice(0, 10);
