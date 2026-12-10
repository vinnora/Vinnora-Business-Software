import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { SlotPicker } from '@/components/service/public-ui';
import { adminContext, isId, num, rawRecords, str } from '@/lib/finance/system';
import { bookableType, freeSlots, questionsOf, typeToday } from '@/lib/service/appointments';

export const metadata: Metadata = { title: 'Book an appointment' };

/** A booking page: free times in the visitor's time zone, then their details. */
export default function BookPage(props: PageProps<'/book/[org]/[slug]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-96 w-full max-w-2xl animate-pulse rounded-xl bg-gray-100" />}>
      <Book {...props} />
    </Suspense>
  );
}

async function Book({ params }: PageProps<'/book/[org]/[slug]'>) {
  const { org, slug } = await params;
  await connection();
  if (!isId(org)) notFound();
  const [admin, type] = await Promise.all([adminContext(org), bookableType(org, slug)]);
  if (!admin || !type) notFound();
  const slots = await freeSlots(org, type, typeToday(type), Math.min(60, Math.max(7, num(type.data.maxDaysAhead) || 30)));
  const resources = str(type.data.bookWith) === 'A Resource' ? await rawRecords(org, 'AppointmentResource', undefined, 100) : [];
  const maxParty = Math.max(1, ...resources.filter((r) => r.data.appointmentType === type.id && r.data.isActive !== false).map((r) => num(r.data.capacity) || 1));
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-10">
      <div className="mx-auto w-full max-w-2xl space-y-4">
        <header className="card space-y-1 p-5">
          <Link href={`/book/${org}`} className="text-sm text-muted hover:underline">
            {admin.org.name}
          </Link>
          <h1 className="text-2xl font-semibold">{type.name}</h1>
          <p className="text-sm text-muted">
            {num(type.data.durationMinutes) || 30} minutes · {str(type.data.location) || 'Video Call'}
            {num(type.data.fee) > 0 ? ` · fee ₹${num(type.data.fee)}${type.data.upfrontPayment ? ', to be paid before it is confirmed' : ''}` : ''}
          </p>
          {str(type.data.instructions) && <p className="whitespace-pre-wrap pt-2 text-sm">{str(type.data.instructions)}</p>}
        </header>
        <section className="card p-5">
          <SlotPicker orgId={org} slug={slug} slots={slots.slice(0, 600).map((s) => ({ start: s.start, end: s.end }))} typeTz={str(type.data.timezone) || 'Asia/Kolkata'} questions={questionsOf(type)} allowGuests={type.data.allowGuests === true} maxParty={maxParty} />
        </section>
      </div>
    </main>
  );
}
