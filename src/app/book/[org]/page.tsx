import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { adminContext, isId, num, rawRecords, str } from '@/lib/finance/system';

export const metadata: Metadata = { title: 'Book an appointment' };

/** Everything a workspace lets customers book. */
export default function BookIndex(props: PageProps<'/book/[org]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-96 w-full max-w-2xl animate-pulse rounded-xl bg-gray-100" />}>
      <Types {...props} />
    </Suspense>
  );
}

async function Types({ params }: PageProps<'/book/[org]'>) {
  const { org } = await params;
  await connection();
  if (!isId(org)) notFound();
  const admin = await adminContext(org);
  if (!admin) notFound();
  const types = (await rawRecords(org, 'AppointmentType', undefined, 200)).filter((t) => str(t.data.slug) && t.data.isActive !== false);
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-10">
      <div className="mx-auto w-full max-w-2xl space-y-4">
        <header>
          <p className="text-sm text-muted">{admin.org.name}</p>
          <h1 className="text-2xl font-semibold">Book an appointment</h1>
        </header>
        {types.length ? (
          <ul className="space-y-3">
            {types.map((t) => (
              <li key={t.id}>
                <Link href={`/book/${org}/${str(t.data.slug)}`} className="card block p-4 hover:ring-1 hover:ring-el">
                  <div className="font-semibold">{t.name}</div>
                  <div className="text-sm text-muted">
                    {num(t.data.durationMinutes) || 30} minutes · {str(t.data.location) || 'Video Call'}
                    {num(t.data.fee) > 0 ? ` · ₹${num(t.data.fee)}` : ''}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="card p-5 text-sm text-muted">Nothing can be booked online right now.</p>
        )}
      </div>
    </main>
  );
}
