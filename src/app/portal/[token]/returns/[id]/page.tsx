import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { ReturnLabel } from '@/components/inventory/return-label';
import { PrintButton } from '@/components/print/print-button';
import { openPortalToken } from '@/lib/crm/share-link';
import { financeOf } from '@/lib/finance/settings';
import { adminContext, isId, rawRecord, str } from '@/lib/finance/system';

export const metadata: Metadata = { title: 'Return label', robots: { index: false, follow: false } };

/** The customer's return label and where their return has got to. */
export default function PortalReturnLabelPage(props: PageProps<'/portal/[token]/returns/[id]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-96 w-full max-w-2xl animate-pulse rounded-xl bg-gray-100" />}>
      <Label {...props} />
    </Suspense>
  );
}

const STEPS = ['Requested', 'Approved', 'Received', 'Done'];

async function Label({ params }: PageProps<'/portal/[token]/returns/[id]'>) {
  const { token, id } = await params;
  await connection();
  const opened = await openPortalToken(token);
  if (!opened || !financeOf(opened.cu.org.settings).portal.enabled || !isId(id)) notFound();
  const ret = await rawRecord(opened.cu.org.id, 'ReturnOrder', id);
  if (!ret || ret.data.customer !== opened.customerId) notFound();
  const cu = (await adminContext(opened.cu.org.id)) ?? opened.cu;
  const status = str(ret.data.status);
  const at = STEPS.indexOf(status);
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8 print:bg-white print:p-0">
      <div className="mx-auto mb-4 flex max-w-[150mm] flex-wrap items-center justify-between gap-3 print:hidden">
        <a href={`/portal/${token}`} className="text-sm text-el hover:underline">
          Back to your account
        </a>
        <PrintButton label="Print label" />
      </div>
      <ol className="mx-auto mb-4 flex max-w-[150mm] gap-2 text-xs print:hidden" aria-label="Return progress">
        {at >= 0
          ? STEPS.map((s, i) => (
              <li key={s} className={`flex-1 rounded px-2 py-1 text-center ${i <= at ? 'bg-el text-white' : 'bg-gray-200 text-gray-600'}`}>
                {s === 'Done' ? 'Refunded / closed' : s}
              </li>
            ))
          : [<li key="s" className="rounded bg-gray-200 px-2 py-1">{status}</li>]}
      </ol>
      <ReturnLabel cu={cu} ret={ret} />
    </main>
  );
}
