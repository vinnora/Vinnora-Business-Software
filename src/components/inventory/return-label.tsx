/**
 * A printable return label: the return number as a QR code, where to send the goods, what is in
 * the parcel and the instructions. Used from the back office and the customer portal. Server component.
 */
import QRCode from 'qrcode';
import type { CurrentUser } from '@/lib/auth/current';
import { num, rawRecord, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { formatDateIN } from '@/lib/india';
import { eqData } from '@/lib/inventory/stock';

type CU = NonNullable<CurrentUser>;

export const DEFAULT_RETURN_INSTRUCTIONS =
  'Pack the items securely in their original packaging if you can. Print this label and stick it on the outside of the parcel, or write the return number clearly on it. Hand it to the courier or drop it at the address below. We will update you once it reaches us.';

const lines = (v: Record<string, unknown>, prefix: string) =>
  [str(v[`${prefix}Street`]), str(v[`${prefix}Locality`]), [str(v[`${prefix}City`]), str(v[`${prefix}Pincode`])].filter(Boolean).join(' - '), str(v[`${prefix}State`])].filter(Boolean);

export async function ReturnLabel({ cu, ret }: { cu: CU; ret: RawRecord }) {
  const orgId = cu.org.id;
  const warehouse = (await rawRecord(orgId, 'Warehouse', ret.data.warehouse)) ?? (await rawRecord(orgId, 'Warehouse', (await rawRecord(orgId, 'SalesOrder', ret.data.salesOrder))?.data.warehouse));
  const to = warehouse && lines(warehouse.data, 'address').length ? lines(warehouse.data, 'address') : str(cu.org.address).split('\n').filter(Boolean);
  const customer = await rawRecord(orgId, 'Customer', ret.data.customer);
  const order = await rawRecord(orgId, 'SalesOrder', ret.data.salesOrder);
  const items = [];
  for (const l of await rawRecords(orgId, 'ReturnLine', eqData('returnOrder', ret.id), 200)) {
    const p = await rawRecord(orgId, 'Product', l.data.product);
    items.push({ id: l.id, name: p?.name ?? '', qty: num(l.data.quantity), unit: str(p?.data.unit) });
  }
  const qr = await QRCode.toString(ret.name, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
  return (
    <article className="mx-auto w-full max-w-[150mm] space-y-4 border-2 border-dashed border-gray-400 bg-white p-6 text-sm print:border-solid">
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-gray-500">Return</p>
          <p className="text-3xl font-bold tracking-tight">{ret.name}</p>
          <p className="text-xs text-gray-600">
            {order ? `Order ${order.name} · ` : ''}
            {formatDateIN(ret.data.requestDate || new Date().toISOString().slice(0, 10))}
          </p>
        </div>
        <div className="h-28 w-28 shrink-0" aria-label={`QR code of ${ret.name}`} dangerouslySetInnerHTML={{ __html: qr }} />
      </header>
      <section className="grid grid-cols-2 gap-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-gray-500">From</p>
          <p className="font-medium">{customer?.name}</p>
          {lines(customer?.data ?? {}, 'billing').map((l) => (
            <p key={l}>{l}</p>
          ))}
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-gray-500">Send to</p>
          <p className="font-medium">{cu.org.legalName || cu.org.name}</p>
          {warehouse && <p>{warehouse.name}</p>}
          {to.map((l) => (
            <p key={l}>{l}</p>
          ))}
        </div>
      </section>
      {items.length > 0 && (
        <section>
          <p className="text-xs uppercase tracking-wide text-gray-500">In this parcel</p>
          <ul className="list-disc pl-5">
            {items.map((i) => (
              <li key={i.id}>
                {i.qty} {i.unit} × {i.name}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <p className="text-xs uppercase tracking-wide text-gray-500">Instructions</p>
        <p className="whitespace-pre-line">{str(ret.data.instructions) || DEFAULT_RETURN_INSTRUCTIONS}</p>
      </section>
    </article>
  );
}
