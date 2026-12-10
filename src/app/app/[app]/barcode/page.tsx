import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { sql } from 'drizzle-orm';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { num, rawRecord, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import { quickMove } from '@/lib/inventory/actions';
import { eqData, quants } from '@/lib/inventory/stock';
import { QuickMoveForm } from '@/components/inventory/inventory-buttons';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Barcode' };

export default function BarcodePage(props: PageProps<'/app/[app]/barcode'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Barcode {...props} />
    </Suspense>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const TH = 'px-4 py-2 text-left text-xs font-medium text-muted';
const THR = 'px-4 py-2 text-right text-xs font-medium text-muted';
const TD = 'px-4 py-1.5';
const TDR = 'px-4 py-1.5 text-right tabular-nums';

type Hit = { object: string; record: RawRecord; label: string };

/** What a scanned code is: product (barcode, SKU, unit barcode), lot, package, location or document. */
async function lookup(orgId: string, code: string): Promise<Hit[]> {
  const c = code.trim();
  const lc = c.toLowerCase();
  const hits: Hit[] = [];
  const byName = (object: string) => rawRecords(orgId, object, sql`lower(${records.name}) = ${lc}`, 5);
  const byField = (object: string, field: string) => rawRecords(orgId, object, sql`lower(${records.data}->>${field}) = ${lc}`, 5);
  for (const p of [...(await byField('Product', 'barcode')), ...(await byField('Product', 'sku'))]) hits.push({ object: 'Product', record: p, label: 'Product' });
  for (const u of await byField('ProductUnit', 'barcode')) {
    const p = await rawRecord(orgId, 'Product', u.data.product);
    if (p) hits.push({ object: 'Product', record: p, label: `Product (${str(u.data.unit)} of ${num(u.data.unitsPer)})` });
  }
  for (const l of await byName('StockLot')) hits.push({ object: 'StockLot', record: l, label: str(l.data.lotType) || 'Lot' });
  for (const k of [...(await byName('StockPackage')), ...(await byField('StockPackage', 'trackingNumber'))]) hits.push({ object: 'StockPackage', record: k, label: 'Package' });
  for (const l of [...(await byField('StorageLocation', 'barcode')), ...(await byField('StorageLocation', 'code')), ...(await byName('StorageLocation'))]) hits.push({ object: 'StorageLocation', record: l, label: 'Location' });
  for (const w of [...(await byField('WorkCenter', 'code')), ...(await byName('WorkCenter'))]) hits.push({ object: 'WorkCenter', record: w, label: 'Work center' });
  for (const object of ['PurchaseOrder', 'SalesOrder', 'ReturnOrder', 'PickBatch', 'StockCount', 'RentalOrder', 'WorkOrder', 'RepairOrder', 'UnbuildOrder']) for (const r of await byName(object)) hits.push({ object, record: r, label: object.replace(/([a-z])([A-Z])/g, '$1 $2') });
  if (!hits.length) for (const p of await rawRecords(orgId, 'Product', sql`lower(${records.name}) like ${'%' + lc.replace(/[%_]/g, '') + '%'}`, 8)) hits.push({ object: 'Product', record: p, label: 'Product (name)' });
  const seen = new Set<string>();
  return hits.filter((h) => (seen.has(h.record.id) ? false : (seen.add(h.record.id), true)));
}

async function Barcode({ params, searchParams }: PageProps<'/app/[app]/barcode'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Product').read) notFound();
  const orgId = cu.org.id;
  const appHref = `/app/${app}`;
  const code = one(sp.code).slice(0, 200);
  const hits = code ? await lookup(orgId, code) : [];
  const warehouses = (await rawRecords(orgId, 'Warehouse', undefined, 200)).filter((w) => w.data.isActive !== false);
  const whName = new Map(warehouses.map((w) => [w.id, w.name]));
  const locations = (await rawRecords(orgId, 'StorageLocation', undefined, 5000)).filter((l) => l.data.isActive !== false);
  const locName = new Map(locations.map((l) => [l.id, l.name]));
  const canMove = objectAccess(cu, 'StockMove').create && objectAccess(cu, 'StockMove').read;
  const link = (object: string, id: string, label: string) => (
    <Link className="text-el hover:underline" href={`${appHref}/${object}/${id}`}>
      {label}
    </Link>
  );

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">Barcode</h1>
        <p className="text-sm text-muted">Scan or type a product barcode or SKU, a lot or serial number, a package, a location or an order number. A USB or Bluetooth scanner types the code and presses Enter.</p>
      </div>
      <form className="card flex gap-2 p-4" method="get">
        <input name="code" defaultValue={code} className="field-input flex-1 text-lg" placeholder="Scan here" autoFocus autoComplete="off" aria-label="Barcode" />
        <button className="btn-primary">Find</button>
      </form>
      {code && !hits.length && <p className="text-sm text-muted">Nothing has the code “{code}”.</p>}
      {await Promise.all(hits.map(async (h) => {
        const r = h.record;
        if (h.object === 'Product') {
          const stock = canMove || objectAccess(cu, 'StockMove').read ? (await quants(orgId, { product: r.id })).filter((q) => Math.abs(q.qty) > 1e-9) : [];
          const lots = (await rawRecords(orgId, 'StockLot', eqData('product', r.id), 500)).filter((l) => stock.some((q) => q.lot === l.id && q.qty > 0));
          return (
            <section key={r.id} className="card overflow-hidden">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-3">
                <div>
                  <span className="text-xs uppercase tracking-wide text-muted">{h.label}</span>
                  <h2 className="text-lg font-semibold">{link('Product', r.id, r.name)}</h2>
                  <p className="text-xs text-muted">
                    {[str(r.data.sku) && `SKU ${str(r.data.sku)}`, str(r.data.barcode) && `Barcode ${str(r.data.barcode)}`, str(r.data.tracking) && str(r.data.tracking) !== 'Quantity Only' && `Tracked by ${str(r.data.tracking).toLowerCase()}`].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-semibold tabular-nums">
                    {Math.round(stock.reduce((s, q) => s + q.qty, 0) * 1000) / 1000} <span className="text-sm font-normal text-muted">{str(r.data.unit)}</span>
                  </div>
                  <div className="text-xs text-muted">on hand · {formatINR(num(r.data.listPrice))}</div>
                </div>
              </div>
              {stock.length > 0 && (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line">
                      <th className={TH}>Warehouse</th>
                      <th className={TH}>Location</th>
                      <th className={TH}>Lot / serial</th>
                      <th className={THR}>On hand</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stock.map((q) => (
                      <tr key={`${q.warehouse}|${q.location}|${q.lot}`} className="border-b border-line/60">
                        <td className={TD}>{whName.get(q.warehouse)}</td>
                        <td className={TD}>{locName.get(q.location) ?? '—'}</td>
                        <td className={TD}>{lots.find((l) => l.id === q.lot)?.name ?? (q.lot ? '' : '—')}</td>
                        <td className={TDR}>{Math.round(q.qty * 1000) / 1000}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {canMove && warehouses.length > 0 && (
                <div className="border-t border-line p-4">
                  <QuickMoveForm
                    product={r.id}
                    unit={str(r.data.unit)}
                    warehouses={warehouses.map((w) => ({ id: w.id, name: w.name }))}
                    locations={locations.map((l) => ({ id: l.id, name: l.name, warehouse: str(l.data.warehouse) }))}
                    lots={lots.map((l) => ({ id: l.id, name: l.name }))}
                    action={quickMove.bind(null, appHref)}
                  />
                </div>
              )}
            </section>
          );
        }
        if (h.object === 'StockLot' || h.object === 'StorageLocation' || h.object === 'StockPackage') {
          const stock =
            h.object === 'StockPackage'
              ? []
              : (await quants(orgId, h.object === 'StockLot' ? { lot: r.id } : { location: r.id })).filter((q) => Math.abs(q.qty) > 1e-9);
          const moves = h.object === 'StockPackage' ? await rawRecords(orgId, 'StockMove', eqData('package', r.id), 200) : [];
          const products = new Map<string, string>();
          for (const id of new Set([...stock.map((q) => q.product), ...moves.map((m) => str(m.data.product))])) products.set(id, (await rawRecord(orgId, 'Product', id))?.name ?? '');
          return (
            <section key={r.id} className="card overflow-hidden">
              <div className="border-b border-line px-5 py-3">
                <span className="text-xs uppercase tracking-wide text-muted">{h.label}</span>
                <h2 className="text-lg font-semibold">{link(h.object, r.id, r.name)}</h2>
                {h.object === 'StockLot' && (
                  <p className="text-xs text-muted">
                    {products.get(str(r.data.product)) || (await rawRecord(orgId, 'Product', r.data.product))?.name}
                    {str(r.data.expiryDate) && ` · expires ${formatDateIN(r.data.expiryDate)}`} ·{' '}
                    <Link className="text-el hover:underline" href={`${appHref}/inventory?view=trace&q=${encodeURIComponent(r.name)}`}>
                      Trace
                    </Link>
                  </p>
                )}
                {h.object === 'StorageLocation' && <p className="text-xs text-muted">{whName.get(str(r.data.warehouse))} · {str(r.data.locationType)}</p>}
                {h.object === 'StockPackage' && <p className="text-xs text-muted">{[str(r.data.packageType), str(r.data.status), num(r.data.weightKg) ? `${num(r.data.weightKg)} kg` : ''].filter(Boolean).join(' · ')}</p>}
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {stock.map((q) => (
                    <tr key={`${q.product}|${q.warehouse}|${q.location}|${q.lot}`} className="border-b border-line/60">
                      <td className={TD}>{link('Product', q.product, products.get(q.product) ?? '')}</td>
                      <td className={TD}>{h.object === 'StockLot' ? `${whName.get(q.warehouse) ?? ''} ${locName.get(q.location) ? `/ ${locName.get(q.location)}` : ''}` : ''}</td>
                      <td className={TDR}>{Math.round(q.qty * 1000) / 1000}</td>
                    </tr>
                  ))}
                  {moves.map((m) => (
                    <tr key={m.id} className="border-b border-line/60">
                      <td className={TD}>{link('Product', str(m.data.product), products.get(str(m.data.product)) ?? '')}</td>
                      <td className={TD}>{str(m.data.moveType)}</td>
                      <td className={TDR}>{num(m.data.quantity)}</td>
                    </tr>
                  ))}
                  {!stock.length && !moves.length && (
                    <tr>
                      <td className="px-5 py-3 text-sm text-muted">Empty.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>
          );
        }
        return (
          <section key={r.id} className="card flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <div>
              <span className="text-xs uppercase tracking-wide text-muted">{h.label}</span>
              <h2 className="text-lg font-semibold">{link(h.object, r.id, r.name)}</h2>
              <p className="text-xs text-muted">{str(r.data.status)}</p>
            </div>
            <Link className="btn-secondary" href={`${appHref}/${h.object}/${r.id}`}>
              {h.object === 'PurchaseOrder' ? 'Open to receive' : h.object === 'SalesOrder' ? 'Open to dispatch' : 'Open'}
            </Link>
          </section>
        );
      }))}
    </div>
  );
}
