import Link from 'next/link';
import { Suspense } from 'react';
import { FileDown, MessageCircle } from 'lucide-react';
import { requireUser } from '@/lib/auth/current';
import { sharePath, siteOrigin } from '@/lib/crm/share-link';
import { whatsappFor } from '@/lib/crm/whatsapp-templates';
import { objectAccess } from '@/lib/data/access';
import { listRecords } from '@/lib/data/records';
import { formatDateIN, formatINR } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Share a Quotation' };

export default function ShareQuotePage(props: PageProps<'/app/[app]/share'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Share {...props} />
    </Suspense>
  );
}

/** Recent quotations with one tap to send each on WhatsApp, with the customer link. */
async function Share({ params }: PageProps<'/app/[app]/share'>) {
  const { app } = await params;
  const base = `/app/${app}`;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Quotation').read) return <p className="text-sm text-muted">You don&apos;t have access to quotations.</p>;
  const { records } = await listRecords(cu, 'Quotation', { sortField: 'createdAt', sortDir: 'desc', pageSize: 20 });
  const origin = await siteOrigin();
  const rows = await Promise.all(
    records.map(async (q) => {
      const wa = await whatsappFor(cu, 'Quotation', q, `${origin}${sharePath('Quotation', q.id)}`);
      return { q, send: wa?.templates[0]?.href ?? null, to: wa?.to };
    }),
  );
  return (
    <div className="mx-auto max-w-md space-y-3">
      <h1 className="text-xl font-semibold">Share a Quotation</h1>
      {rows.length === 0 && <p className="card p-4 text-sm text-muted">No quotations yet.</p>}
      <ul className="space-y-2">
        {rows.map(({ q, send, to }) => (
          <li key={q.id} className="card p-3">
            <Link href={`${base}/Quotation/${q.id}`} className="flex items-baseline gap-2">
              <span className="font-medium">{String(q.values.name)}</span>
              <span className="ml-auto text-sm font-semibold tabular-nums">{formatINR(q.values.grandTotal, { decimals: 0 })}</span>
            </Link>
            <p className="text-xs text-muted">{[q.refNames.customer, String(q.values.status ?? ''), q.values.quoteDate ? formatDateIN(q.values.quoteDate) : ''].filter(Boolean).join(' · ')}</p>
            <div className="mt-2 flex gap-2">
              {send ? (
                <a href={send} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 text-sm font-medium text-white active:opacity-80">
                  <MessageCircle className="h-4 w-4" /> Send to {to?.split(/\s+/)[0] || 'customer'}
                </a>
              ) : (
                <span className="inline-flex h-10 flex-1 items-center justify-center rounded-lg bg-gray-100 text-xs text-muted">No mobile on the contact or customer</span>
              )}
              <Link href={`/print/Quotation/${q.id}?app=${app}`} className="inline-flex h-10 items-center gap-1 rounded-lg border border-line px-3 text-sm font-medium text-gray-700">
                <FileDown className="h-4 w-4" /> PDF
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
