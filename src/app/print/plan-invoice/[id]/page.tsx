import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { PrintButton } from '@/components/print/print-button';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { getInvoice } from '@/lib/billing/invoices';
import type { BillingParty } from '@/lib/db/schema';
import { amountInWords, formatDateIN, formatINR, STATES } from '@/lib/india';
import { isPlatformAdmin } from '@/lib/platform/access';
import { GST_RATE } from '@/lib/pricing';

export const metadata: Metadata = { title: 'Vinnora invoice' };

/** Vinnora's GST invoice (or credit note) to a subscriber, for its administrators and Vinnora's own staff. */
export default function PlanInvoicePage(props: PageProps<'/print/plan-invoice/[id]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-[297mm] w-[210mm] max-w-full animate-pulse rounded bg-gray-100" />}>
      <PlanInvoice {...props} />
    </Suspense>
  );
}

const stateLabel = (code?: string) => {
  const s = STATES.find((x) => x.code === code);
  return s ? `${s.name} (${s.code})` : '';
};
const rs = (paise: number) => formatINR(paise / 100);

function Party({ label, p }: { label: string; p: BillingParty }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</div>
      <div className="mt-1 font-semibold">{p.name}</div>
      {p.address && <div className="whitespace-pre-line">{p.address}</div>}
      <div>{[p.city, p.pincode].filter(Boolean).join(' - ')}</div>
      <div>{stateLabel(p.stateCode)}</div>
      <div>{p.gstin ? `GSTIN: ${p.gstin}` : 'GSTIN: not given'}</div>
    </div>
  );
}

async function PlanInvoice({ params }: PageProps<'/print/plan-invoice/[id]'>) {
  const { id } = await params;
  const cu = await requireUser();
  const inv = await getInvoice(id);
  if (!inv || !(isPlatformAdmin(cu) || (inv.orgId === cu.org.id && hasSystemPermission(cu, 'customizeApplication')))) notFound();
  const credit = inv.kind === 'credit_note';
  const pct = GST_RATE * 100;
  const taxes: [string, number, number][] = inv.igst ? [['IGST', pct, inv.igst]] : [['CGST', pct / 2, inv.cgst], ['SGST / UTGST', pct / 2, inv.sgst]];
  const facts: [string, string][] = [
    [credit ? 'Credit note no.' : 'Invoice no.', inv.number],
    ['Date', formatDateIN(inv.issuedOn)],
    ...(inv.against ? ([['Against invoice', inv.against]] as [string, string][]) : []),
    ['Place of supply', stateLabel(inv.placeOfSupply)],
    ['Reverse charge', 'No'],
    [credit ? 'Refund' : 'Payment', inv.razorpayRefundId ?? inv.razorpayPaymentId],
  ];
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8 text-sm text-gray-900 print:bg-white print:p-0">
      <div className="mx-auto mb-4 flex max-w-[210mm] justify-end print:hidden">
        <PrintButton />
      </div>
      <article className="mx-auto max-w-[210mm] bg-white p-8 shadow-sm sm:p-12 print:max-w-none print:p-0 print:shadow-none">
        <h1 className="text-2xl font-semibold">{credit ? 'Credit note' : 'Tax invoice'}</h1>
        <div className="mt-6 grid gap-8 sm:grid-cols-3">
          <Party label="From" p={inv.seller} />
          <Party label={credit ? 'To' : 'Bill to'} p={inv.buyer} />
          <dl className="space-y-1">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt className="inline text-gray-500">{k}: </dt>
                <dd className="inline-block max-w-full break-words font-medium">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="mt-8 overflow-x-auto">
          <table className="w-full">
            <thead className="border-y border-gray-300 text-left text-xs text-gray-500">
              <tr>
                <th className="py-2 pr-4 font-medium">Service</th>
                <th className="px-4 py-2 font-medium">SAC</th>
                <th className="py-2 pl-4 text-right font-medium">Taxable value</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-gray-200 align-top">
                <td className="py-3 pr-4">{inv.description}</td>
                <td className="px-4 py-3">{inv.sac}</td>
                <td className="py-3 pl-4 text-right tabular-nums">{rs(inv.taxable)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <dl className="ml-auto mt-4 max-w-xs space-y-1">
          {taxes.map(([k, rate, v]) => (
            <div key={k} className="flex justify-between gap-6">
              <dt>
                {k} @ {rate}%
              </dt>
              <dd className="tabular-nums">{rs(v)}</dd>
            </div>
          ))}
          {inv.roundOff !== 0 && (
            <div className="flex justify-between gap-6">
              <dt>Round off</dt>
              <dd className="tabular-nums">{rs(inv.roundOff)}</dd>
            </div>
          )}
          <div className="flex justify-between gap-6 border-t border-gray-300 pt-2 text-base font-semibold">
            <dt>{credit ? 'Refunded' : 'Total paid'}</dt>
            <dd className="tabular-nums">{rs(inv.total)}</dd>
          </div>
        </dl>
        <p className="mt-6">{amountInWords(inv.total / 100)}</p>
        <p className="mt-10 text-xs text-gray-500">This is a computer-generated document and needs no signature.</p>
      </article>
    </main>
  );
}
