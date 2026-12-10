import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { PrintButton } from '@/components/print/print-button';
import { ReturnLabel } from '@/components/inventory/return-label';
import { requireUser } from '@/lib/auth/current';
import { getRecord, RecordError } from '@/lib/data/records';
import { isId, rawRecord } from '@/lib/finance/system';

export const metadata: Metadata = { title: 'Return label' };

/** The return label of a return, to print or send to the customer. */
export default function ReturnLabelPage(props: PageProps<'/print/return/[id]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-96 w-[150mm] animate-pulse rounded bg-gray-100" />}>
      <Label {...props} />
    </Suspense>
  );
}

async function Label({ params }: PageProps<'/print/return/[id]'>) {
  const { id } = await params;
  const cu = await requireUser();
  if (!isId(id)) notFound();
  try {
    await getRecord(cu, 'ReturnOrder', id);
  } catch (e) {
    if (e instanceof RecordError) notFound();
    throw e;
  }
  const ret = await rawRecord(cu.org.id, 'ReturnOrder', id);
  if (!ret) notFound();
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8 print:bg-white print:p-0">
      <div className="mx-auto mb-4 flex max-w-[150mm] justify-end print:hidden">
        <PrintButton label="Print" />
      </div>
      <ReturnLabel cu={cu} ret={ret} />
    </main>
  );
}
