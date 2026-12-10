import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { sql } from 'drizzle-orm';
import { requireUser } from '@/lib/auth/current';
import { siteOrigin } from '@/lib/crm/share-link';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { num, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { setAppointmentStatus } from '@/lib/service/actions';
import { addDays, usersById } from '@/lib/service/common';
import { istAt, istDay, istTime } from '@/lib/service/planning';
import { nowMs, today } from '@/lib/service/views';
import { ActionButton } from '@/components/sales/sales-buttons';
import { Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Booking' };

const VIEWS = [
  ['upcoming', 'Upcoming'],
  ['links', 'Booking pages'],
  ['analysis', 'Analysis'],
] as const;

export default function BookingPage(props: PageProps<'/app/[app]/booking'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Booking {...props} />
    </Suspense>
  );
}

type CUser = Awaited<ReturnType<typeof requireUser>>;

async function Booking({ params, searchParams }: PageProps<'/app/[app]/booking'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Appointment').read) notFound();
  const appHref = `/app/${app}`;
  const base = `${appHref}/booking`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'upcoming';
  return (
    <div className="space-y-5">
      <Head
        title="Booking"
        text="Appointments customers book on your booking pages, with whom, and how bookings turn into business."
        action={
          <div className="flex gap-2">
            {objectAccess(cu, 'AppointmentType').create && (
              <Link href={`${appHref}/AppointmentType/new`} className="btn-primary">
                New booking page
              </Link>
            )}
            {objectAccess(cu, 'Appointment').create && (
              <Link href={`${appHref}/Appointment/new`} className="btn-secondary">
                Book for a customer
              </Link>
            )}
          </div>
        }
      />
      <Tabs base={base} views={VIEWS} current={view} label="Booking views" />
      {view === 'upcoming' && <Upcoming cu={cu} appHref={appHref} days={Math.min(60, Math.max(1, num(one(sp.days)) || 14))} base={base} />}
      {view === 'links' && <Links cu={cu} appHref={appHref} />}
      {view === 'analysis' && <Analysis cu={cu} />}
    </div>
  );
}

async function Upcoming({ cu, appHref, days, base }: { cu: CUser; appHref: string; days: number; base: string }) {
  const from = today();
  const list = (await rawRecords(cu.org.id, 'Appointment', sql`${records.data}->>'startAt' >= ${istAt(from, '00:00')} and ${records.data}->>'startAt' < ${istAt(addDays(from, days), '00:00')}`, 5000)).sort((a, b) => str(a.data.startAt).localeCompare(str(b.data.startAt)));
  const [types, resources, hosts] = await Promise.all([rawRecords(cu.org.id, 'AppointmentType', undefined, 500), rawRecords(cu.org.id, 'AppointmentResource', undefined, 500), usersById(cu.org.id, list.map((a) => a.data.assignedTo))]);
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const resName = new Map(resources.map((r) => [r.id, r.name]));
  const live = list.filter((a) => !['Cancelled', 'Rescheduled'].includes(str(a.data.status)));
  const byDay = new Map<string, RawRecord[]>();
  for (const a of list) byDay.set(istDay(str(a.data.startAt)), [...(byDay.get(istDay(str(a.data.startAt))) ?? []), a]);
  const can = objectAccess(cu, 'Appointment').edit;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Tile label="Today" value={live.filter((a) => istDay(str(a.data.startAt)) === from).length} />
        <Tile label={`Next ${days} days`} value={live.length} />
        <Tile label="To confirm" value={live.filter((a) => str(a.data.status) === 'Booked').length} warn={live.some((a) => str(a.data.status) === 'Booked')} />
        <Tile label="Waiting for payment" value={live.filter((a) => str(a.data.status) === 'Waiting for Payment').length} />
      </div>
      <div className="flex gap-1 text-xs">
        {[1, 7, 14, 30].map((d) => (
          <Link key={d} href={`${base}?view=upcoming&days=${d}`} className={`rounded-full border px-2 py-0.5 ${days === d ? 'border-el text-el' : 'border-line'}`}>
            {d === 1 ? 'Today' : `${d} days`}
          </Link>
        ))}
      </div>
      {byDay.size ? (
        [...byDay.entries()].map(([day, l]) => (
          <Section key={day} title={new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}>
            <table className="w-full text-sm">
              <tbody>
                {l.map((a) => {
                  const s = str(a.data.status);
                  const gone = ['Cancelled', 'Rescheduled'].includes(s);
                  return (
                    <tr key={a.id} className={`border-t border-line ${gone ? 'text-muted line-through' : ''}`}>
                      <td className={`${TD} w-28 tabular-nums`}>
                        {istTime(str(a.data.startAt))}–{istTime(str(a.data.endAt) || str(a.data.startAt))}
                      </td>
                      <td className={TD}>
                        <Link href={`${appHref}/Appointment/${a.id}`} className="font-medium text-el hover:underline">
                          {str(a.data.bookedBy)}
                        </Link>
                        {num(a.data.partySize) > 1 && <span className="text-xs text-muted"> ({num(a.data.partySize)} people)</span>}
                        <div className="text-xs text-muted">{typeName.get(str(a.data.appointmentType))}</div>
                      </td>
                      <td className={TD}>{hosts.get(str(a.data.assignedTo))?.name ?? resName.get(str(a.data.resource)) ?? ''}</td>
                      <td className={TD}>{s}</td>
                      <td className={`${TD} text-right`}>
                        {!gone && (
                          <span className="inline-flex flex-wrap justify-end gap-1">
                            {str(a.data.meetingLink).startsWith('https://') && (
                              <a href={str(a.data.meetingLink)} target="_blank" rel="noreferrer" className="btn-secondary !py-1">
                                Join
                              </a>
                            )}
                            {can && ['Booked', 'Waiting for Payment'].includes(s) && <ActionButton action={setAppointmentStatus.bind(null, a.id, 'Confirmed')} label="Confirm" busy="Confirming…" primary />}
                            {can && Date.parse(str(a.data.startAt)) < nowMs() && <ActionButton action={setAppointmentStatus.bind(null, a.id, 'Completed')} label="Done" busy="Saving…" />}
                            {can && Date.parse(str(a.data.startAt)) < nowMs() && <ActionButton action={setAppointmentStatus.bind(null, a.id, 'No-show')} label="No-show" busy="Saving…" />}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Section>
        ))
      ) : (
        <Empty text="No bookings in this period." />
      )}
    </div>
  );
}

async function Links({ cu, appHref }: { cu: CUser; appHref: string }) {
  const types = await rawRecords(cu.org.id, 'AppointmentType', undefined, 500);
  const origin = await siteOrigin();
  const counts = new Map<string, number>();
  for (const a of await rawRecords(cu.org.id, 'Appointment', undefined, 100000)) counts.set(str(a.data.appointmentType), (counts.get(str(a.data.appointmentType)) ?? 0) + 1);
  return (
    <Section title="Booking pages" hint={`Share a link, put it on your website or in your email signature. All pages: ${origin}/book/${cu.org.id}`}>
      {types.length ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Page</th>
              <th className={TH}>With</th>
              <th className={TH}>Link</th>
              <th className={THR}>Bookings</th>
              <th className={TH}>Open</th>
            </tr>
          </thead>
          <tbody>
            {types.map((t) => {
              const url = str(t.data.slug) ? `${origin}/book/${cu.org.id}/${str(t.data.slug)}` : '';
              return (
                <tr key={t.id} className="border-t border-line">
                  <td className={TD}>
                    <Link href={`${appHref}/AppointmentType/${t.id}`} className="text-el hover:underline">
                      {t.name}
                    </Link>
                    <div className="text-xs text-muted">
                      {num(t.data.durationMinutes) || 30} min · {str(t.data.location)}
                    </div>
                  </td>
                  <td className={TD}>{str(t.data.bookWith) || 'Me'}</td>
                  <td className={TD}>
                    {url ? (
                      <a href={url} target="_blank" rel="noreferrer" className="break-all text-xs text-el hover:underline">
                        {url}
                      </a>
                    ) : (
                      <span className="text-xs text-muted">Give it a booking link name</span>
                    )}
                  </td>
                  <td className={TDR}>{counts.get(t.id) ?? 0}</td>
                  <td className={TD}>{t.data.isActive === false ? 'Closed' : 'Open'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <Empty text="No booking pages yet." />
      )}
    </Section>
  );
}

async function Analysis({ cu }: { cu: CUser }) {
  const since = addDays(today(), -90);
  const list = await rawRecords(cu.org.id, 'Appointment', sql`${records.data}->>'startAt' >= ${istAt(since, '00:00')}`, 50000);
  const types = await rawRecords(cu.org.id, 'AppointmentType', undefined, 500);
  const hosts = await usersById(cu.org.id, list.map((a) => a.data.assignedTo));
  const count = (l: RawRecord[], s: string) => l.filter((a) => str(a.data.status) === s).length;
  const past = list.filter((a) => Date.parse(str(a.data.startAt)) < nowMs() && !['Cancelled', 'Rescheduled'].includes(str(a.data.status)));
  const byHost = new Map<string, RawRecord[]>();
  for (const a of list) byHost.set(str(a.data.assignedTo), [...(byHost.get(str(a.data.assignedTo)) ?? []), a]);
  const hours = new Map<number, number>();
  for (const a of list) {
    const h = Number(istTime(str(a.data.startAt)).slice(0, 2));
    hours.set(h, (hours.get(h) ?? 0) + 1);
  }
  const peak = Math.max(1, ...hours.values());
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-5">
        <Tile label="Bookings (90 days)" value={list.length} />
        <Tile label="Booked online" value={list.filter((a) => str(a.data.bookedVia) === 'Booking Page').length} />
        <Tile label="Cancelled" value={count(list, 'Cancelled')} hint={list.length ? `${Math.round((count(list, 'Cancelled') / list.length) * 100)}%` : undefined} />
        <Tile label="No-shows" value={count(past, 'No-show')} warn={count(past, 'No-show') > 0} hint={past.length ? `${Math.round((count(past, 'No-show') / past.length) * 100)}% of past` : undefined} />
        <Tile label="Became enquiries" value={list.filter((a) => a.data.enquiry).length} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="By booking page">
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Page</th>
                <th className={THR}>Booked</th>
                <th className={THR}>Cancelled</th>
                <th className={THR}>Completed</th>
              </tr>
            </thead>
            <tbody>
              {types.map((t) => {
                const l = list.filter((a) => a.data.appointmentType === t.id);
                return (
                  <tr key={t.id} className="border-t border-line">
                    <td className={TD}>{t.name}</td>
                    <td className={TDR}>{l.length}</td>
                    <td className={TDR}>{count(l, 'Cancelled')}</td>
                    <td className={TDR}>{count(l, 'Completed')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Section>
        <Section title="By host">
          {byHost.size ? (
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className={TH}>With</th>
                  <th className={THR}>Bookings</th>
                  <th className={THR}>Completed</th>
                  <th className={THR}>No-show</th>
                </tr>
              </thead>
              <tbody>
                {[...byHost.entries()].map(([k, l]) => (
                  <tr key={k || 'none'} className="border-t border-line">
                    <td className={TD}>{hosts.get(k)?.name ?? 'A resource / nobody'}</td>
                    <td className={TDR}>{l.length}</td>
                    <td className={TDR}>{count(l, 'Completed')}</td>
                    <td className={TDR}>{count(l, 'No-show')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No bookings in the last 90 days." />
          )}
        </Section>
      </div>
      <Section title="Busiest start times">
        <div className="flex h-36 items-end gap-1 p-4">
          {Array.from({ length: 15 }, (_, i) => i + 7).map((h) => (
            <div key={h} className="flex flex-1 flex-col items-center gap-1" title={`${h}:00 — ${hours.get(h) ?? 0}`}>
              <div className="w-full rounded-t bg-el" style={{ height: `${((hours.get(h) ?? 0) / peak) * 100}%` }} />
              <span className="text-[10px] text-muted">{h}</span>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
