import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { inArray, sql } from 'drizzle-orm';
import { DocumentView } from '@/components/print/document-view';
import { QuoteAcceptance } from '@/components/sales/quote-acceptance';
import { openShareToken } from '@/lib/crm/share-link';
import { getRecord } from '@/lib/data/records';
import { records } from '@/lib/db/schema';
import { currencyOf, isoDay, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatMoney, formatNumberIN } from '@/lib/india';

export const metadata: Metadata = { title: 'Document', robots: { index: false, follow: false } };

/** What a customer sees from a WhatsApp link: the document, with Download PDF. No sign-in. Quotations can be accepted and signed here. */
export default function SharedDocumentPage(props: PageProps<'/d/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-[80vh] w-full max-w-[210mm] animate-pulse rounded bg-gray-100" />}>
      <Shared {...props} />
    </Suspense>
  );
}

async function Shared({ params }: PageProps<'/d/[token]'>) {
  const { token } = await params;
  // Rendered for each visit: the document can change after the link is sent.
  await connection();
  const doc = await openShareToken(token);
  if (!doc) notFound();
  let extra: React.ReactNode = null;
  if (doc.object === 'Quotation') {
    const { record } = await getRecord(doc.cu, 'Quotation', doc.id);
    const v = record.values;
    const all = await rawRecords(doc.cu.org.id, 'QuotationLine', sql`${records.data}->>'quotation' = ${doc.id}`, 300);
    const lines = all.filter((l) => l.data.isOptional === true || l.data.offeredOptional === true);
    const ids = [...new Set(all.map((l) => str(l.data.product)).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
    const products = new Map((ids.length ? await rawRecords(doc.cu.org.id, 'Product', inArray(records.id, ids), 100) : []).map((p) => [p.id, p.name]));
    const code = await currencyOf(doc.cu.org.id, v);
    const extras = lines.map((l) => {
      const q = Number(l.data.quantity) || 0;
      const taxable = q * (Number(l.data.unitPrice) || 0) * (1 - (Number(l.data.discount) || 0) / 100);
      return {
        id: l.id,
        name: products.get(str(l.data.product)) ?? l.name,
        description: str(l.data.description),
        quantity: `${formatNumberIN(q, Number.isInteger(q) ? 0 : 2)} ${str(l.data.unit)}`.trim(),
        total: formatMoney(taxable * (1 + (Number(l.data.gstRate) || 0) / 100), code),
        added: l.data.isOptional !== true,
      };
    });
    const canAccept = v.status === 'Sent' && (!str(v.validUntil) || str(v.validUntil) >= isoDay());
    const portal = doc.cu.org.settings?.sales?.portal;
    const items = all
      .filter((l) => l.data.isOptional !== true)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((l) => ({ id: l.id, name: products.get(str(l.data.product)) ?? l.name, quantity: Number(l.data.quantity) || 0, unit: str(l.data.unit) }));
    const options = {
      coupon: canAccept && portal?.coupons !== false ? { applied: str(v.couponCode) } : null,
      items: canAccept && portal?.editQuantities ? items : [],
      validUntil: canAccept && str(v.validUntil) ? { on: formatDateIN(v.validUntil), days: Math.round((Date.parse(`${str(v.validUntil)}T00:00:00Z`) - Date.parse(`${isoDay()}T00:00:00Z`)) / 86400000) } : null,
      payOnAccept: Boolean(portal?.payOnAccept),
    };
    const accepted = v.status === 'Accepted' && str(v.signedBy) ? { by: str(v.signedBy), on: formatDateIN(v.signedAt) } : null;
    if (extras.length || canAccept || accepted) extra = <QuoteAcceptance token={token} extras={extras} canAccept={canAccept} accepted={accepted} {...options} />;
  }
  if (doc.object === 'SalesOrder') {
    const { record } = await getRecord(doc.cu, 'SalesOrder', doc.id);
    if (/^https:\/\//.test(str(record.values.trackingLink))) {
      extra = (
        <p className="mx-auto mb-10 w-full max-w-[210mm] px-4 text-sm print:hidden">
          Shipment {str(record.values.trackingNumber)}:{' '}
          <a href={str(record.values.trackingLink)} className="font-medium underline" target="_blank" rel="noreferrer">
            track your delivery
          </a>
        </p>
      );
    }
  }
  return (
    <>
      <DocumentView cu={doc.cu} object={doc.object} id={doc.id} backHref={null} />
      {extra}
    </>
  );
}
