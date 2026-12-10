import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { PortalReturnForm } from '@/components/inventory/portal-return-form';
import { openPortalToken } from '@/lib/crm/share-link';
import { financeOf } from '@/lib/finance/settings';
import { isId, rawRecord } from '@/lib/finance/system';
import { requestPortalReturn } from '@/lib/inventory/portal-actions';
import { RETURN_REASONS, RETURNABLE_STATUSES, returnableLines } from '@/lib/inventory/portal-returns';

export const metadata: Metadata = { title: 'Return items', robots: { index: false, follow: false } };

/** A customer starts a return of shipped items from their portal. */
export default function PortalReturnPage(props: PageProps<'/portal/[token]/return/[order]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-96 w-full max-w-2xl animate-pulse rounded-xl bg-gray-100" />}>
      <ReturnRequest {...props} />
    </Suspense>
  );
}

async function ReturnRequest({ params }: PageProps<'/portal/[token]/return/[order]'>) {
  const { token, order: orderId } = await params;
  await connection();
  const opened = await openPortalToken(token);
  if (!opened || !financeOf(opened.cu.org.settings).portal.enabled || !isId(orderId)) notFound();
  const order = await rawRecord(opened.cu.org.id, 'SalesOrder', orderId);
  if (!order || order.data.customer !== opened.customerId) notFound();
  const lines = RETURNABLE_STATUSES.includes(String(order.data.status)) ? await returnableLines(opened.cu.org.id, orderId) : [];
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="card mx-auto w-full max-w-2xl space-y-4 p-6">
        <div>
          <p className="text-sm text-muted">{opened.cu.org.legalName || opened.cu.org.name}</p>
          <h1 className="text-xl font-semibold">Return items from {order.name}</h1>
          <p className="text-sm text-muted">Tell us what you are sending back. You get a return label to print straight away.</p>
        </div>
        {lines.length ? (
          <PortalReturnForm lines={lines.map((l) => ({ id: l.id, name: l.name, unit: l.unit, left: l.left }))} reasons={RETURN_REASONS} action={requestPortalReturn.bind(null, token, orderId)} />
        ) : (
          <p className="text-sm text-muted">Nothing on this order can be returned right now.</p>
        )}
        <a href={`/portal/${token}`} className="text-sm text-el hover:underline">
          Back to your account
        </a>
      </div>
    </main>
  );
}
