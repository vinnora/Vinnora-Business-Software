import Link from 'next/link';
import { notFound } from 'next/navigation';
import { after } from 'next/server';
import { Suspense } from 'react';
import { BillCapture, DocumentActions, QueueWatcher } from '@/components/finance/bill-capture';
import { requireUser } from '@/lib/auth/current';
import { siteOrigin } from '@/lib/crm/share-link';
import { objectAccess } from '@/lib/data/access';
import { listRecords } from '@/lib/data/records';
import { aiConfigured } from '@/lib/finance/capture/ai';
import { inboundPath } from '@/lib/finance/capture/inbound';
import { kickBillQueue } from '@/lib/finance/capture/process';
import { formatDateIN } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Scan Bills' };

export default function ScanPage(props: PageProps<'/app/[app]/scan'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Scan {...props} />
    </Suspense>
  );
}

const STATUS_STYLE: Record<string, string> = {
  Queued: 'bg-gray-100 text-gray-700',
  Reading: 'bg-blue-100 text-blue-800',
  'Needs Review': 'bg-amber-100 text-amber-800',
  'Bill Created': 'bg-emerald-100 text-emerald-800',
  'Expense Created': 'bg-emerald-100 text-emerald-800',
  Duplicate: 'bg-violet-100 text-violet-800',
  'Not a Bill': 'bg-gray-100 text-gray-600',
  Failed: 'bg-red-100 text-red-700',
};

async function Scan({ params }: PageProps<'/app/[app]/scan'>) {
  const { app } = await params;
  const cu = await requireUser();
  if (!objectAccess(cu, 'VendorBill').create || !objectAccess(cu, 'CapturedDocument').read) notFound();
  const base = `/app/${app}`;
  const { records } = await listRecords(cu, 'CapturedDocument', { sortField: 'createdAt', sortDir: 'desc', pageSize: 50 });
  const waiting = records.filter((r) => r.values.status === 'Queued' || r.values.status === 'Reading').length;
  const origin = await siteOrigin();
  if (waiting) {
    const orgId = cu.org.id;
    after(() => kickBillQueue(orgId, origin));
  }
  const isAdmin = cu.profile?.name === 'Administrator';
  const counts = records.reduce<Record<string, number>>((m, r) => ((m[String(r.values.status)] = (m[String(r.values.status)] ?? 0) + 1), m), {});

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Scan Bills</h1>
          <p className="text-sm text-muted">
            Photograph, upload or email vendor bills. Each is read into a draft bill; correct anything that was read wrong and the vendor&apos;s template learns it for next time.
          </p>
        </div>
        <div className="flex gap-2 text-sm">
          <Link className="btn-secondary" href={`${base}/CapturedDocument`}>
            All documents
          </Link>
          <Link className="btn-secondary" href={`${base}/BillTemplate`}>
            Vendor templates
          </Link>
        </div>
      </div>

      {!aiConfigured() && (
        <div className="card border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-medium">AI reading is not set up on this server.</p>
          <p>
            Bills with an e-invoice QR code or invoice XML inside are still read exactly; others are kept for you to enter by hand. To read every bill, set ANTHROPIC_API_KEY on the
            server and restart it, then use “Read again” on waiting documents.
          </p>
        </div>
      )}

      <BillCapture />

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="font-semibold">Recent documents</h2>
          <p className="text-xs text-muted">
            {Object.entries(counts)
              .map(([k, v]) => `${v} ${k.toLowerCase()}`)
              .join(' · ') || 'None yet'}
          </p>
        </div>
        {waiting > 0 && <QueueWatcher waiting={waiting} />}
        {records.length === 0 ? (
          <p className="p-6 text-sm text-muted">Bills you add appear here while they are read.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-2">Document</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2">Vendor</th>
                  <th className="px-4 py-2">Bill</th>
                  <th className="px-4 py-2">Read from</th>
                  <th className="px-4 py-2">Notes</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {records.map((r) => {
                  const v = r.values;
                  const status = String(v.status ?? '');
                  return (
                    <tr key={r.id} className="border-t border-line align-top">
                      <td className="px-4 py-2">
                        <Link className="font-medium text-el hover:underline" href={`${base}/CapturedDocument/${r.id}`}>
                          {String(v.name ?? '')}
                        </Link>
                        <div className="max-w-56 truncate text-xs text-muted" title={String(v.fileName ?? '')}>
                          {String(v.fileName ?? '')}
                        </div>
                        <div className="text-xs text-muted">
                          {String(v.source ?? '')} · {formatDateIN(v.createdAt instanceof Date ? v.createdAt.toISOString() : v.createdAt)}
                        </div>
                      </td>
                      <td className="px-4 py-2">
                        <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[status] ?? ''}`}>{status}</span>
                        {v.confidence != null && <div className="mt-1 text-xs text-muted">{String(v.confidence)}% sure</div>}
                      </td>
                      <td className="px-4 py-2">
                        {v.vendor ? (
                          <Link className="hover:underline" href={`${base}/Vendor/${String(v.vendor)}`}>
                            {r.refNames.vendor}
                          </Link>
                        ) : (
                          '—'
                        )}
                        {v.usedTemplate === true && <div className="text-xs text-el">Read with vendor template</div>}
                      </td>
                      <td className="px-4 py-2">
                        {v.vendorBill ? (
                          <Link className="font-medium text-el hover:underline" href={`${base}/VendorBill/${String(v.vendorBill)}`}>
                            {r.refNames.vendorBill}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-2 text-xs">{String(v.readBy ?? '')}</td>
                      <td className="max-w-80 whitespace-pre-line px-4 py-2 text-xs text-muted">{String(v.message ?? '')}</td>
                      <td className="px-4 py-2 text-right">
                        {r.access.edit && ['Needs Review', 'Failed', 'Not a Bill', 'Duplicate'].includes(status) && <DocumentActions id={r.id} appHref={`${base}/scan`} />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card space-y-2 p-5 text-sm">
        <h2 className="font-semibold">Email bills in</h2>
        <p className="text-muted">
          Vendors or your team can email bills to an address of yours. Set up inbound email with a provider such as Postmark, SendGrid (Inbound Parse) or Mailgun, and have it post
          received emails to this address. Every PDF or photo attached is read like an upload.
        </p>
        {isAdmin ? (
          <code className="block break-all rounded-md bg-gray-50 p-2 text-xs">{`${origin}${inboundPath(cu.org.id)}`}</code>
        ) : (
          <p className="text-xs text-muted">Ask an administrator for the webhook address.</p>
        )}
        <p className="text-xs text-muted">Keep it private: anyone with the address can add documents. Emails from a vendor&apos;s saved email address are matched to that vendor.</p>
      </section>
    </div>
  );
}
