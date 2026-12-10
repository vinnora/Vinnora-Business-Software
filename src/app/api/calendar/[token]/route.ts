/**
 * A user's calendar feed (iCalendar): their meetings from 30 days back to a year ahead, open calls
 * with a time, bookings with them, their shifts, and their open tasks on their due date (all day).
 * Subscribe from Google Calendar → Other calendars → From URL (Outlook: Add calendar → From the
 * web); the address is on the Call Queue page. Calendars refresh subscribed feeds every few hours.
 */
import { and, eq, sql } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { userContext } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { rawRecords, str } from '@/lib/finance/system';
import { records } from '@/lib/db/schema';
import { icsFeed, openCalendarToken, type CalendarEvent } from '@/lib/sales/calendar';

export async function GET(req: NextRequest, ctx: RouteContext<'/api/calendar/[token]'>) {
  const userId = openCalendarToken((await ctx.params).token);
  const db = await getDb();
  const [u] = userId ? await db.select({ orgId: users.orgId, isActive: users.isActive }).from(users).where(and(eq(users.id, userId))).limit(1) : [];
  const cu = u?.isActive && userId ? await userContext(userId, u.orgId) : null;
  if (!cu) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const from = new Date(Date.now() - 30 * 86400000).toISOString();
  const to = new Date(Date.now() + 365 * 86400000).toISOString();
  const origin = process.env.APP_URL?.replace(/\/+$/, '') || req.nextUrl.origin;
  const meetings = await rawRecords(cu.org.id, 'Meeting', sql`${records.ownerId} = ${cu.user.id} and ${records.data}->>'startAt' between ${from} and ${to}`, 2000);
  const calls = await rawRecords(cu.org.id, 'FollowUp', sql`${records.ownerId} = ${cu.user.id} and coalesce(${records.data}->>'status', 'Open') in ('Open', 'In Progress') and coalesce(${records.data}->>'reminderAt', '') <> ''`, 2000);
  const [appts, emp, tasks] = await Promise.all([
    rawRecords(cu.org.id, 'Appointment', sql`${records.data}->>'assignedTo' = ${cu.user.id} and ${records.data}->>'startAt' between ${from} and ${to} and coalesce(${records.data}->>'status', '') not in ('Cancelled', 'Rescheduled')`, 2000),
    rawRecords(cu.org.id, 'Employee', sql`${records.data}->>'user' = ${cu.user.id}`, 1),
    rawRecords(cu.org.id, 'ProjectTask', sql`${records.data}->>'assignedTo' = ${cu.user.id} and coalesce(${records.data}->>'status', '') <> 'Done' and coalesce(${records.data}->>'dueDate', '') <> ''`, 2000),
  ]);
  const shifts = emp[0] ? await rawRecords(cu.org.id, 'Shift', sql`${records.data}->>'employee' = ${emp[0].id} and ${records.data}->>'startAt' between ${from} and ${to} and coalesce(${records.data}->>'status', '') <> 'Cancelled'`, 2000) : [];
  const events: CalendarEvent[] = [
    ...meetings.map((m) => ({
      uid: `${m.id}@vinnora`,
      title: m.name,
      start: str(m.data.startAt),
      end: str(m.data.endAt) || undefined,
      allDay: m.data.allDay === true,
      description: [str(m.data.agenda), `${origin}/app/crm/Meeting/${m.id}`].filter(Boolean).join('\n\n'),
      location: str(m.data.location) || undefined,
    })),
    ...calls.map((f) => ({ uid: `${f.id}@vinnora`, title: `${str(f.data.type) || 'To-do'}: ${f.name}`, start: str(f.data.reminderAt), description: `${origin}/app/crm/FollowUp/${f.id}` })),
    ...appts.map((a) => ({ uid: `${a.id}@vinnora`, title: `Booking: ${str(a.data.bookedBy)}`, start: str(a.data.startAt), end: str(a.data.endAt) || undefined, description: [str(a.data.answers), str(a.data.meetingLink), `${origin}/app/crm/Appointment/${a.id}`].filter(Boolean).join('\n\n'), location: str(a.data.meetingLink) || undefined })),
    ...shifts.map((s) => ({ uid: `${s.id}@vinnora`, title: `Shift${str(s.data.role) ? `: ${str(s.data.role)}` : ''}`, start: str(s.data.startAt), end: str(s.data.endAt) || undefined, description: `${origin}/app/crm/Shift/${s.id}`, location: str(s.data.location) || undefined })),
    ...tasks.map((t) => ({ uid: `${t.id}@vinnora`, title: `Task due: ${t.name}`, start: `${str(t.data.dueDate)}T00:00:00+05:30`, allDay: true, description: `${origin}/app/crm/ProjectTask/${t.id}` })),
  ].filter((e) => !Number.isNaN(new Date(e.start).getTime()));
  return new NextResponse(icsFeed(`${cu.org.name}: ${cu.user.name}`, events), {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=900' },
  });
}
