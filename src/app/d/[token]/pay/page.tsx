import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import QRCode from 'qrcode';
import { sql } from 'drizzle-orm';
import { ReportPaymentForm } from '@/components/finance/report-payment-form';
import { openShareToken, sharePath } from '@/lib/crm/share-link';
import { records } from '@/lib/db/schema';
import { invoiceValues } from '@/lib/finance/hooks';
import { hostedPayLinks } from '@/lib/finance/pay-links';
import { financeOf, UPI_APP_NAMES, upiLink } from '@/lib/finance/settings';
import { isForeign, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';

export const metadata: Metadata = { title: 'Pay invoice', robots: { index: false, follow: false } };

/** The customer's payment page for an invoice: any UPI app, bank transfer, and "I have paid". No sign-in. */
export default function PayPage(props: PageProps<'/d/[token]/pay'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-96 w-full max-w-md animate-pulse rounded-xl bg-gray-100" />}>
      <Pay {...props} />
    </Suspense>
  );
}

async function Pay({ params }: PageProps<'/d/[token]/pay'>) {
  const { token } = await params;
  await connection();
  const doc = await openShareToken(token);
  if (!doc || doc.object !== 'Invoice') notFound();
  const inv = await invoiceValues(doc.cu, doc.id);
  if (!inv) notFound();
  const org = doc.cu.org;
  const v = inv.values;
  // Everything on this page takes rupees.
  if (isForeign(v)) {
    return (
      <main className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="card mx-auto w-full max-w-md space-y-2 p-5 text-center">
          <p className="text-sm text-muted">{org.legalName || org.name}</p>
          <h1 className="text-lg font-semibold">Invoice {str(v.name)}</h1>
          <p className="text-sm">This invoice is not in rupees, so it can’t be paid online here. Please use the bank details {org.legalName || org.name} gave you.</p>
          <Link href={sharePath('Invoice', doc.id)} className="text-sm text-el hover:underline">
            View the invoice
          </Link>
        </div>
      </main>
    );
  }
  const due = Math.max(0, Number(v.balanceDue) || 0);
  const pay = org.settings?.payment ?? {};
  const q = financeOf(org.settings).paymentQr;
  const upiId = q.upiId || pay.upiId;
  const payee = q.payeeName || pay.payeeName || org.legalName || org.name;
  const link = upiId && due > 0 ? upiLink({ upiId, payee, amount: due, note: (q.note || '{number}').replace('{number}', str(v.name)), reference: str(v.name) }) : null;
  const qr = link ? await QRCode.toString(link, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }) : null;
  const providers = await rawRecords(org.id, 'PaymentAcquirer', sql`coalesce(${records.data}->>'isActive', 'true') = 'true' and ${records.data}->>'provider' <> 'UPI (Direct)'`);
  const hosted = due > 0 ? await hostedPayLinks(org.id, str(v.name), due) : [];
  const pending = await rawRecords(org.id, 'OnlinePayment', sql`${records.data}->>'invoice' = ${doc.id} and ${records.data}->>'status' = 'Pending'`);

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto w-full max-w-md space-y-4">
        <div className="card space-y-1 p-5 text-center">
          <p className="text-sm text-muted">{org.legalName || org.name}</p>
          <h1 className="text-lg font-semibold">Invoice {str(v.name)}</h1>
          <p className="text-3xl font-bold tabular-nums">{formatINR(due)}</p>
          <p className="text-sm text-muted">{due > 0 ? (v.dueDate ? `Due ${formatDateIN(v.dueDate)}` : 'Amount due') : 'This invoice is fully paid. Thank you!'}</p>
          <Link href={sharePath('Invoice', doc.id)} className="text-sm text-el hover:underline">
            View the invoice
          </Link>
        </div>

        {due > 0 && link && qr && (
          <div className="card space-y-3 p-5 text-center">
            <h2 className="font-semibold">Pay with any UPI app</h2>
            <a href={link} className="btn-primary w-full justify-center">
              Open my UPI app to pay {formatINR(due)}
            </a>
            <p className="text-xs text-muted">On a phone, the button opens {UPI_APP_NAMES.slice(0, 4).join(', ')} or any other UPI app. On a computer, scan the code:</p>
            <div className="mx-auto h-44 w-44 [&_svg]:h-full [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
            <p className="text-sm">
              UPI ID: <span className="font-mono">{upiId}</span>
            </p>
          </div>
        )}

        {due > 0 && pay.accountNumber && pay.ifsc && (
          <div className="card space-y-1 p-5 text-sm">
            <h2 className="font-semibold">Or pay by bank transfer (NEFT / RTGS / IMPS)</h2>
            {pay.accountName && <p>Account name: {pay.accountName}</p>}
            <p>
              Account no.: <span className="font-mono">{pay.accountNumber}</span>
            </p>
            <p>
              IFSC: <span className="font-mono">{pay.ifsc}</span>
              {pay.bankName ? ` · ${pay.bankName}` : ''}
            </p>
            <p className="text-xs text-muted">Please mention {str(v.name)} as the reference.</p>
          </div>
        )}

        {due > 0 && hosted.length > 0 && (
          <div className="card space-y-2 p-5 text-center">
            <h2 className="font-semibold">Pay by card, net banking or wallet</h2>
            {hosted.map((h) => (
              <a key={h.url} href={h.url} target="_blank" rel="noreferrer" className="btn-secondary w-full justify-center">
                Pay {formatINR(due)} with {h.provider}
              </a>
            ))}
            <p className="text-xs text-muted">Mention invoice {str(v.name)} if the page asks for a reference.</p>
          </div>
        )}

        {due > 0 && hosted.length === 0 && providers.length > 0 && (
          <div className="card p-5 text-sm">
            <h2 className="font-semibold">Cards, net banking and wallets</h2>
            <p className="text-muted">
              {org.legalName || org.name} also accepts payments through {providers.map((p) => str(p.data.provider)).join(', ')}. Ask them for a payment link if you prefer to pay this way.
            </p>
          </div>
        )}

        {due > 0 && (
          <div className="card p-5">
            <h2 className="font-semibold">Already paid?</h2>
            <p className="mb-3 text-sm text-muted">Tell us the UTR or transaction ID so we can match your payment quickly.</p>
            {pending.length > 0 && <p className="mb-3 text-sm text-emerald-700">We have {pending.length === 1 ? 'a payment' : `${pending.length} payments`} from you waiting to be confirmed.</p>}
            <ReportPaymentForm token={token} due={due} apps={UPI_APP_NAMES.filter((a) => !a.startsWith('your'))} />
          </div>
        )}
      </div>
    </main>
  );
}
