import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import QRCode from 'qrcode';
import { PrintButton } from '@/components/print/print-button';
import { requireUser } from '@/lib/auth/current';
import { getRecord, RecordError, type RecordView } from '@/lib/data/records';
import { isId, num, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatINR, formatNumberIN } from '@/lib/india';
import { unitInfo } from '@/lib/sales/fulfil';
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';

export const metadata: Metadata = { title: 'Shipping label' };

/** Shipping labels for a sales order: one 100 × 150 mm label per package, with a QR code of the tracking number. */
export default function LabelPage(props: PageProps<'/print/label/[id]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-[150mm] w-[100mm] animate-pulse rounded bg-gray-100" />}>
      <Labels {...props} />
    </Suspense>
  );
}

const addressLines = (v: Record<string, unknown>, prefix: string) =>
  [str(v[`${prefix}Street`]), str(v[`${prefix}Locality`]), [str(v[`${prefix}City`]), str(v[`${prefix}Pincode`])].filter(Boolean).join(' - '), str(v[`${prefix}State`])].filter(Boolean);

async function Labels({ params, searchParams }: PageProps<'/print/label/[id]'>) {
  const { id } = await params;
  const sp = await searchParams;
  const app = typeof sp.app === 'string' && /^[a-z0-9_-]{1,40}$/i.test(sp.app) ? sp.app : 'crm';
  const cu = await requireUser();
  if (!isId(id)) notFound();
  let order: RecordView;
  try {
    order = (await getRecord(cu, 'SalesOrder', id)).record;
  } catch (e) {
    if (e instanceof RecordError) notFound();
    throw e;
  }
  const v = order.values;
  const orgId = cu.org.id;
  const customer = await rawRecord(orgId, 'Customer', v.customer);
  const contact = await rawRecord(orgId, 'Contact', v.contact);
  const method = await rawRecord(orgId, 'DeliveryMethod', v.deliveryMethod);
  const warehouse = await rawRecord(orgId, 'Warehouse', v.warehouse);
  const lines = await rawRecords(orgId, 'SalesOrderLine', sql`${records.data}->>'salesOrder' = ${id}`, 1000);
  let weight = 0;
  for (const l of lines) {
    const p = await rawRecord(orgId, 'Product', l.data.product);
    if (p) weight += num(l.data.quantity) * (await unitInfo(orgId, p, l.data.unit)).per * num(p.data.weightKg);
  }
  const shipTo = addressLines(v, 'shipping').length ? addressLines(v, 'shipping') : addressLines(customer?.data ?? {}, 'billing');
  const from = warehouse && addressLines(warehouse.data, 'address').length ? addressLines(warehouse.data, 'address') : str(cu.org.address).split('\n').filter(Boolean);
  const phone = str(contact?.data.mobile) || str(contact?.data.phone) || str(customer?.data.phone);
  const tracking = str(v.trackingNumber);
  const qr = await QRCode.toString(tracking || str(v.name), { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
  const packages = Math.min(50, Math.max(1, Math.round(num(v.packages)) || 1));
  const toCollect = v.paymentStatus !== 'Paid' && v.paymentStatus !== 'Refunded' ? num(v.grandTotal) : 0;

  return (
    <main className="min-h-screen bg-gray-100 py-6 print:bg-white print:py-0">
      <style>{'@page { size: 100mm 150mm; margin: 0 } @media print { .label { break-after: page } }'}</style>
      <div className="mx-auto mb-4 flex w-[100mm] items-center justify-between print:hidden">
        <Link href={`/app/${app}/SalesOrder/${id}`} className="text-sm text-el hover:underline">
          ← Back to {str(v.name)}
        </Link>
        <PrintButton label="Print labels" />
      </div>
      {Array.from({ length: packages }, (_, i) => (
        <section key={i} className="label mx-auto mb-4 flex h-[150mm] w-[100mm] flex-col border border-black bg-white p-[4mm] text-[11px] leading-snug text-black print:mb-0 print:border-0">
          <div className="flex items-start justify-between border-b border-black pb-2">
            <div>
              <p className="text-[10px] uppercase">From</p>
              <p className="font-bold">{cu.org.legalName || cu.org.name}</p>
              {from.map((l, k) => (
                <p key={k}>{l}</p>
              ))}
              {cu.org.gstin && <p>GSTIN {cu.org.gstin}</p>}
            </div>
            <div className="text-right">
              <p className="text-base font-bold">{method?.data.carrier ? str(method.data.carrier) : method?.name ?? ''}</p>
              <p>
                Package {i + 1} of {packages}
              </p>
            </div>
          </div>
          <div className="flex-1 border-b border-black py-3">
            <p className="text-[10px] uppercase">Ship to</p>
            <p className="text-lg font-bold">{str(contact?.name) || customer?.name || ''}</p>
            {contact && customer && <p className="font-semibold">{customer.name}</p>}
            {shipTo.map((l, k) => (
              <p key={k} className="text-sm">
                {l}
              </p>
            ))}
            {phone && <p className="mt-1 text-sm">Phone: {phone}</p>}
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 border-b border-black py-2">
            <p>
              Order: <b>{str(v.name)}</b>
            </p>
            <p>Date: {formatDateIN(v.orderDate)}</p>
            <p>Weight: {weight > 0 ? `${formatNumberIN(weight / packages, 2)} kg` : '—'}</p>
            <p>{toCollect > 0 ? <b>Collect {formatINR(toCollect)}</b> : 'Prepaid'}</p>
          </div>
          <div className="flex items-center gap-3 pt-2">
            <div className="h-[28mm] w-[28mm] shrink-0" dangerouslySetInnerHTML={{ __html: qr }} />
            <div className="min-w-0">
              <p className="text-[10px] uppercase">{tracking ? 'Tracking no.' : 'Order no.'}</p>
              <p className="break-all font-mono text-base font-bold">{tracking || str(v.name)}</p>
            </div>
          </div>
        </section>
      ))}
    </main>
  );
}
