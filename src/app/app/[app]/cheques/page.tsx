import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { PrintButton } from '@/components/print/print-button';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { getRecord, listAllRecords, RecordError, type RecordView } from '@/lib/data/records';
import { num, str } from '@/lib/finance/system';
import { amountInWords, dateFromToday, formatDateIN, formatINR } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Print Cheques' };

export default function ChequesPage(props: PageProps<'/app/[app]/cheques'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Cheques {...props} />
    </Suspense>
  );
}

/** DD MM YYYY boxes, as printed on Indian (CTS-2010) cheques. */
const chequeDate = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}${d.slice(5, 7)}${d.slice(0, 4)}` : '');

async function Cheques({ params, searchParams }: PageProps<'/app/[app]/cheques'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'VendorPayment').read) notFound();
  const base = `/app/${app}`;
  let payments: RecordView[] = [];
  try {
    if (typeof sp.batch === 'string') {
      payments = (await listAllRecords(cu, 'VendorPayment', { parentField: 'batch', parentId: sp.batch, sortField: 'name', sortDir: 'asc' }, 200)).records;
    } else if (typeof sp.ids === 'string') {
      for (const id of sp.ids.split(',').slice(0, 50)) payments.push((await getRecord(cu, 'VendorPayment', id.trim())).record);
    }
  } catch (e) {
    if (!(e instanceof RecordError)) throw e;
  }
  const cheques = payments.filter((p) => p.values.mode === 'Cheque' && p.values.status !== 'Cancelled');

  // Suggestions: approved bills due within a week (or overdue) that still have money owed.
  const soon = dateFromToday(cu.org.timezone, 7);
  let due: RecordView[] = [];
  if (!cheques.length && objectAccess(cu, 'VendorBill').read) {
    due = (
      await listAllRecords(cu, 'VendorBill', {
        filters: [
          { field: 'status', operator: 'in', value: 'Approved,Partly Paid' },
          { field: 'dueDate', operator: 'lessOrEqual', value: soon },
        ],
        sortField: 'dueDate',
        sortDir: 'asc',
      })
    ).records.filter((b) => num(b.values.balanceDue) > 0.5);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Link href={`${base}/VendorPayment`} className="btn-ghost !px-2">
          <ChevronLeft className="h-4 w-4" /> Vendor payments
        </Link>
        <h1 className="text-xl font-semibold">Cheques</h1>
        {cheques.length > 0 && (
          <div className="ml-auto">
            <PrintButton />
          </div>
        )}
      </div>

      {cheques.length > 0 ? (
        <>
          <style>{`@page { size: 203mm 92mm; margin: 0; } @media print { html, body { background: #fff; } header, nav { display: none !important; } }`}</style>
          <p className="text-sm text-muted print:hidden">Laid out for standard 8″ × 3⅔″ (CTS-2010) cheque leaves. Print a test on plain paper and hold it against a cheque first.</p>
          <div className="space-y-4 print:space-y-0">
            {cheques.map((p) => {
              const v = p.values;
              const payee = str(v.payeeName) || str(p.refNames.vendor);
              return (
                <div key={p.id} className="relative mx-auto h-[92mm] w-[203mm] break-after-page border border-dashed border-gray-300 bg-white font-mono text-[13px] text-gray-900 print:border-0">
                  <div className="absolute right-[10mm] top-[8mm] tracking-[0.55em]">{chequeDate(str(v.chequeDate) || str(v.paymentDate))}</div>
                  {v.accountPayeeOnly !== false && (
                    <div className="absolute left-[6mm] top-[4mm] -rotate-12 border-y border-gray-900 px-2 text-[10px] font-bold">A/C PAYEE</div>
                  )}
                  <div className="absolute left-[22mm] top-[20mm] w-[150mm] truncate font-semibold">{payee}</div>
                  <div className="absolute left-[30mm] top-[29mm] w-[120mm] leading-[8mm]">Rupees {amountInWords(num(v.amount)).replace(/^Rupees\s+/i, '')} Only</div>
                  <div className="absolute right-[12mm] top-[37mm] font-semibold">{formatINR(v.amount, { symbol: false })}/-</div>
                  <div className="absolute bottom-[18mm] right-[12mm] text-center text-[10px]">For {cu.org.legalName || cu.org.name}</div>
                  <div className="absolute bottom-[3mm] left-[6mm] text-[9px] text-gray-400 print:hidden">
                    {str(v.name)} · cheque {str(v.chequeNo) || '—'} · {str(p.refNames.vendorBill)}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="space-y-4">
          {payments.length > 0 && <div className="card p-4 text-sm">None of these payments is by cheque.</div>}
          <section className="card overflow-hidden">
            <h2 className="border-b border-line px-4 py-2.5 font-semibold">Bills to pay this week</h2>
            {due.length ? (
              <ul className="divide-y divide-line">
                {due.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <Link href={`${base}/VendorBill/${b.id}`} className="font-medium text-el hover:underline">
                        {str(b.values.name)}
                      </Link>{' '}
                      · {str(b.refNames.vendor)}
                      <p className="text-xs text-muted">
                        Due {formatDateIN(b.values.dueDate)} {str(b.values.dueDate) < dateFromToday(cu.org.timezone) && <span className="text-red-700">(overdue)</span>}
                      </p>
                    </div>
                    <span className="tabular-nums">{formatINR(b.values.balanceDue)}</span>
                    {objectAccess(cu, 'VendorPayment').create && (
                      <Link
                        className="btn-secondary !py-1"
                        href={`${base}/VendorPayment/new?${new URLSearchParams({ vendorBill: b.id, vendor: str(b.values.vendor), amount: String(num(b.values.balanceDue)), mode: 'Cheque', paymentDate: dateFromToday(cu.org.timezone), chequeDate: dateFromToday(cu.org.timezone), returnTo: `${base}/cheques` })}`}
                      >
                        Write cheque
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-3 text-sm text-muted">No approved bills are due in the next seven days.</p>
            )}
          </section>
          <p className="text-xs text-muted">To print, open a vendor payment made by cheque, or a payment batch, and choose Print cheque.</p>
        </div>
      )}
    </div>
  );
}
