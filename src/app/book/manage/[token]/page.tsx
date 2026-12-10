import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { MiniForm } from '@/components/manufacturing/mfg-controls';
import { SlotPicker } from '@/components/service/public-ui';
import { adminContext, num, rawRecord, str } from '@/lib/finance/system';
import { canChange, freeSlots, typeToday } from '@/lib/service/appointments';
import { openBookingToken, recordAnyOrg } from '@/lib/service/common';
import { cancelMyBooking } from '@/lib/service/public-actions';

export const metadata: Metadata = { title: 'Your appointment', robots: { index: false, follow: false } };

/** A customer's booking: when, where, the video link, and cancel or move it. */
export default function ManageBooking(props: PageProps<'/book/manage/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-96 w-full max-w-2xl animate-pulse rounded-xl bg-gray-100" />}>
      <Manage {...props} />
    </Suspense>
  );
}

async function Manage({ params, searchParams }: PageProps<'/book/manage/[token]'>) {
  const { token } = await params;
  const sp = await searchParams;
  await connection();
  const id = openBookingToken(token);
  const hit = id ? await recordAnyOrg('Appointment', id) : null;
  if (!hit) notFound();
  const a = hit.rec;
  const [admin, type] = await Promise.all([adminContext(hit.orgId), rawRecord(hit.orgId, 'AppointmentType', a.data.appointmentType)]);
  if (!admin || !type) notFound();
  const tz = str(a.data.timezone) || str(type.data.timezone) || 'Asia/Kolkata';
  const when = new Date(str(a.data.startAt)).toLocaleString('en-IN', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
  const change = canChange(type, a);
  const status = str(a.data.status);
  const slots = change.ok && str(type.data.slug) && sp.move ? await freeSlots(hit.orgId, type, typeToday(type), Math.min(60, num(type.data.maxDaysAhead) || 30)) : [];
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-10">
      <div className="mx-auto w-full max-w-2xl space-y-4">
        {sp.done && <p className="card border-emerald-300 bg-emerald-50 p-4 text-sm">Booked. We’ve emailed you the details{status === 'Waiting for Payment' ? '; it is confirmed once the fee is paid' : ''}.</p>}
        {sp.moved && <p className="card border-emerald-300 bg-emerald-50 p-4 text-sm">Moved. We’ve emailed you the new time.</p>}
        <section className="card space-y-2 p-5">
          <p className="text-sm text-muted">
            {admin.org.name} · {a.name}
          </p>
          <h1 className="text-xl font-semibold">{type.name}</h1>
          <p className={status === 'Cancelled' || status === 'Rescheduled' ? 'line-through' : ''}>
            {when} <span className="text-xs text-muted">({tz})</span>
          </p>
          <p className="text-sm">
            Status: <b>{status}</b>
          </p>
          {str(a.data.meetingLink).startsWith('https://') && !['Cancelled', 'Rescheduled'].includes(status) && (
            <p className="text-sm">
              Video call:{' '}
              <a className="text-el underline" href={str(a.data.meetingLink)} rel="noreferrer" target="_blank">
                {str(a.data.meetingLink)}
              </a>
            </p>
          )}
          {str(type.data.instructions) && <p className="whitespace-pre-wrap text-sm text-muted">{str(type.data.instructions)}</p>}
          {change.ok ? (
            <div className="flex flex-wrap gap-2 pt-2">
              {!sp.move && (
                <a href="?move=1" className="btn-secondary">
                  Move to another time
                </a>
              )}
              <MiniForm action={cancelMyBooking.bind(null, token)} label="Cancel appointment" submit="Cancel it" busy="Cancelling…" danger fields={[{ name: 'reason', label: 'Reason (optional)', type: 'textarea' }]} />
            </div>
          ) : (
            <p className="text-sm text-muted">{change.why}</p>
          )}
        </section>
        {sp.move && change.ok && (
          <section className="card p-5">
            <h2 className="mb-3 font-semibold">Choose a new time</h2>
            <SlotPicker orgId={hit.orgId} slug={str(type.data.slug)} token={token} slots={slots.slice(0, 600).map((s) => ({ start: s.start, end: s.end }))} typeTz={tz} questions={[]} allowGuests={false} maxParty={1} />
          </section>
        )}
      </div>
    </main>
  );
}
