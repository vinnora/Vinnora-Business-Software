/**
 * Purchase additions to record pages. Buttons: invite vendors to a call for tenders, draft a vendor
 * bill from a purchase order, score vendors. Panels: the offers of a call for tenders side by side
 * (best price per product, cheapest complete offer, vendor scores) with a button to choose one; what
 * an order still has to bill and its vendor's score; a vendor's score breakdown. Server components.
 */
import Link from 'next/link';
import { Award, FileText } from 'lucide-react';
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import type { RecordView } from '@/lib/data/records';
import { isId, isoDay, num, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { addDays } from '@/lib/inventory/stock';
import { dateFromToday, formatDateIN, formatINR } from '@/lib/india';
import { billPurchaseOrder, chooseTenderBid, inviteTenderVendors, rescoreVendors } from '@/lib/purchase/actions';
import { billable, compareBids, scoreVendor, suggestedVendors, tenderBids, tenderLines } from '@/lib/purchase/purchase';
import { ActionButton } from '@/components/sales/sales-buttons';
import { MiniForm, type FormField } from '@/components/manufacturing/mfg-controls';

type CU = NonNullable<CurrentUser>;
const TH = 'px-4 py-2 text-left text-xs font-medium text-muted';
const THR = 'px-4 py-2 text-right text-xs font-medium text-muted';
const TD = 'px-4 py-1.5';
const TDR = 'px-4 py-1.5 text-right tabular-nums';
const BILLABLE = ['Confirmed', 'Partly Received', 'Received', 'Billed'];

const scoreTone = (s: unknown) => (s === undefined || s === null || s === '' ? 'text-muted' : num(s) >= 80 ? 'text-emerald-700' : num(s) >= 60 ? 'text-amber-700' : 'text-red-700');

function Panel({ title, hint, children, action }: { title: string; hint?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <div>
          <h2 className="font-semibold">{title}</h2>
          {hint && <p className="text-xs text-muted">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="overflow-x-auto">{children}</div>
    </section>
  );
}

export async function PurchaseButtons({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  const v = record.values;
  const id = record.id;
  const orgId = cu.org.id;
  if (object === 'PurchaseTender' && ['Draft', 'Bids Invited', ''].includes(str(v.status)) && objectAccess(cu, 'PurchaseOrder').create) {
    const lines = await tenderLines(orgId, id);
    if (!lines.length) return null;
    const asked = new Set((await tenderBids(orgId, id)).map((p) => str(p.data.vendor)));
    const suggested = new Set(await suggestedVendors(orgId, lines.map((l) => str(l.data.product))));
    const vendors = (await rawRecords(orgId, 'Vendor', undefined, 500)).filter((x) => !asked.has(x.id) && x.data.isActive !== false);
    vendors.sort((a, b) => Number(suggested.has(b.id)) - Number(suggested.has(a.id)) || num(b.data.vendorScore) - num(a.data.vendorScore) || a.name.localeCompare(b.name));
    if (!vendors.length) return null;
    const fields: FormField[] = vendors.slice(0, 25).map((x) => ({ name: `vendors.${x.id}`, label: x.name, type: 'check', defaultValue: suggested.has(x.id) ? 'yes' : '', hint: [suggested.has(x.id) ? 'supplies these products' : '', str(x.data.vendorScore) ? `score ${num(x.data.vendorScore)}` : ''].filter(Boolean).join(' · ') || undefined }));
    return <MiniForm primary action={inviteTenderVendors.bind(null, appHref, id)} fields={fields} label="Request quotations" submit="Create requests" busy="Creating…" title="A request for quotation to each vendor ticked, with the products wanted" />;
  }
  if (object === 'PurchaseOrder' && BILLABLE.includes(str(v.status)) && objectAccess(cu, 'VendorBill').create) {
    const b = await billable(orgId, id);
    if (!(b.taxable > 0)) return null;
    return (
      <MiniForm
        action={billPurchaseOrder.bind(null, appHref, id)}
        fields={[
          { name: 'vendorInvoiceNo', label: 'Vendor’s invoice no.', required: true },
          { name: 'billDate', label: 'Bill date', type: 'date', defaultValue: dateFromToday(cu.org.timezone) },
        ]}
        label="Create bill"
        submit={`Draft bill for ${formatINR(b.taxable + b.gst)}`}
        busy="Drafting…"
        title="A draft vendor bill for what was received and not billed yet; it is matched against the order and receipts"
      />
    );
  }
  if (object === 'Vendor' && objectAccess(cu, 'Vendor').edit) {
    return <ActionButton action={rescoreVendors.bind(null, appHref)} label="Update scores" busy="Scoring…" title="Work out vendor scores from the last year of orders, receipts and quality checks" icon={<Award className="h-4 w-4" />} />;
  }
  return null;
}

export async function PurchasePanels({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  const orgId = cu.org.id;
  const id = record.id;
  const v = record.values;
  if (object === 'PurchaseTender') {
    const cmp = await compareBids(orgId, id);
    if (!cmp.bids.length) return null;
    const names = new Map<string, string>();
    for (const l of cmp.lines) names.set(str(l.data.product), (await rawRecord(orgId, 'Product', l.data.product))?.name ?? 'Product');
    const open = ['Draft', 'Bids Invited', ''].includes(str(v.status));
    return (
      <Panel title="Offers compared" hint="Prices before tax per unit; green is the lowest for each product. Enter each vendor’s prices on their order, then choose the offer to buy.">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className={TH}>Vendor</th>
              {cmp.lines.map((l) => (
                <th key={l.id} className={THR}>
                  {names.get(str(l.data.product))}
                  <span className="block font-normal">
                    {num(l.data.quantity)} {str(l.data.unit)}
                    {num(l.data.targetPrice) > 0 && ` · target ${formatINR(num(l.data.targetPrice))}`}
                  </span>
                </th>
              ))}
              <th className={THR}>Total</th>
              <th className={TH}>Delivery by</th>
              <th className={THR}>Score</th>
              <th className={TH} />
            </tr>
          </thead>
          <tbody>
            {cmp.bids.map((b) => (
              <tr key={b.po.id} className={`border-b border-line/60 ${b.po.data.status === 'Cancelled' ? 'text-muted line-through' : ''} ${cmp.cheapest === b.po.id ? 'bg-emerald-50/60' : ''}`}>
                <td className={TD}>
                  <Link className="text-el hover:underline" href={`${appHref}/PurchaseOrder/${b.po.id}`}>
                    {b.vendor?.name ?? b.po.name}
                  </Link>
                  <span className="block text-xs text-muted">
                    {b.po.name} · {str(b.po.data.status)}
                    {str(b.po.data.rfqSentOn) && ' · sent'}
                  </span>
                </td>
                {cmp.lines.map((l) => {
                  const p = str(l.data.product);
                  const x = b.lines.get(p);
                  return (
                    <td key={l.id} className={`${TDR} ${cmp.best.get(p) === b.po.id ? 'font-semibold text-emerald-700' : ''}`}>
                      {x && x.unitPrice > 0 ? formatINR(x.unitPrice) : <span className="text-muted">—</span>}
                    </td>
                  );
                })}
                <td className={`${TDR} font-medium`}>
                  {b.quotedAll ? formatINR(b.total) : <span className="text-muted">incomplete</span>}
                  {cmp.cheapest === b.po.id && <span className="block text-xs text-emerald-700">lowest</span>}
                </td>
                <td className={TD}>{b.deliverBy ? formatDateIN(b.deliverBy) : '—'}</td>
                <td className={`${TDR} ${scoreTone(b.vendor?.data.vendorScore)}`}>{str(b.vendor?.data.vendorScore) || '—'}</td>
                <td className={TD}>{open && b.po.data.status !== 'Cancelled' && b.quotedAll && objectAccess(cu, 'PurchaseOrder').edit && <ActionButton primary={cmp.cheapest === b.po.id} action={chooseTenderBid.bind(null, appHref, id, b.po.id)} label="Choose" busy="Ordering…" title="Confirm this offer and cancel the others" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    );
  }
  if (object === 'PurchaseOrder') {
    const vendor = isId(v.vendor) ? await rawRecord(orgId, 'Vendor', v.vendor) : null;
    const b = BILLABLE.includes(str(v.status)) ? await billable(orgId, id) : null;
    const low = vendor && str(vendor.data.vendorScore) && num(vendor.data.vendorScore) < 60;
    if (!b && !low && !str(vendor?.data.vendorScore)) return null;
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {vendor && str(vendor.data.vendorScore) && (
          <div className="card p-3">
            <div className="text-xs text-muted">Vendor score</div>
            <div className={`text-lg font-semibold tabular-nums ${scoreTone(vendor.data.vendorScore)}`}>{num(vendor.data.vendorScore)} / 100</div>
            <div className="text-xs text-muted">{low ? 'Below 60: check before ordering' : `On time ${str(vendor.data.onTimeRate) || '—'}%`}</div>
          </div>
        )}
        {b && (
          <div className="card p-3">
            <div className="text-xs text-muted">Still to bill</div>
            <div className="text-lg font-semibold tabular-nums">{formatINR(b.taxable + b.gst)}</div>
            <div className="text-xs text-muted">
              {b.bills} bill{b.bills === 1 ? '' : 's'} so far ·{' '}
              <Link className="text-el hover:underline" href={`${appHref}/VendorBill?q=${encodeURIComponent(str(v.name))}`}>
                <FileText className="inline h-3 w-3" /> bills
              </Link>
            </div>
          </div>
        )}
      </div>
    );
  }
  if (object === 'Vendor') {
    const s = await scoreVendor(orgId, id, addDays(isoDay(), -365));
    if (!s.orders) return null;
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Vendor score', s.score === null ? '—' : `${s.score} / 100`, `${s.orders} orders in the last year`, s.score],
          ['On-time delivery', s.onTime === null ? '—' : `${s.onTime}%`, `${s.receipts} receipts against the promised date`, s.onTime],
          ['Quantity delivered', s.fill === null ? '—' : `${s.fill}%`, 'Of what was ordered, on closed orders', s.fill],
          ['Quality passed', s.quality === null ? '—' : `${s.quality}%`, 'Of its quality checks', s.quality],
        ].map(([label, value, hint, raw]) => (
          <div key={String(label)} className="card p-3">
            <div className="text-xs text-muted">{label}</div>
            <div className={`text-lg font-semibold tabular-nums ${scoreTone(raw)}`}>{value}</div>
            <div className="text-xs text-muted">{hint}</div>
          </div>
        ))}
      </div>
    );
  }
  return null;
}
