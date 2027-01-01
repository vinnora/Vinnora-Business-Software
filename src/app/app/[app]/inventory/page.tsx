import { desktopOnlyView } from '@/lib/shell/phone';
import { ViewSwitch } from '@/components/shell/view-switch';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { RefreshCw, Sparkles } from 'lucide-react';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { isId, isoDay, num, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import { applySmartMinMax, createPickBatches, orderFromRules } from '@/lib/inventory/actions';
import { allocation } from '@/lib/inventory/allocation';
import { forecast } from '@/lib/inventory/replenish';
import { AGE_BUCKETS, findCode, movesReport, scrapReport, stockAging, todo, traceDocument, valuation } from '@/lib/inventory/reports';
import { addDays, quants } from '@/lib/inventory/stock';
import { OUTWARD_MOVES, INWARD_MOVES } from '@/lib/metadata/inventory-objects';
import { ActionButton } from '@/components/sales/sales-buttons';
import { PickBatchForm } from '@/components/inventory/inventory-buttons';
import { LotTrace } from '@/components/inventory/record-extras';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Inventory' };

const VIEWS = [
  ['overview', 'To do'],
  ['stock', 'Stock'],
  ['forecast', 'Forecast & replenishment'],
  ['allocation', 'Allocation'],
  ['moves', 'Stock moves'],
  ['valuation', 'Valuation'],
  ['aging', 'Aging'],
  ['scrap', 'Scrap'],
  ['trace', 'Traceability'],
] as const;
type View = (typeof VIEWS)[number][0];

export default function InventoryPage(props: PageProps<'/app/[app]/inventory'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Inventory {...props} />
    </Suspense>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const q3 = (n: number) => Math.round(n * 1000) / 1000;
const day = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const TH = 'px-4 py-2 text-left text-xs font-medium text-muted';
const THR = 'px-4 py-2 text-right text-xs font-medium text-muted';
const TD = 'px-4 py-1.5';
const TDR = 'px-4 py-1.5 text-right tabular-nums';

function Section({ title, hint, children, action }: { title: string; hint?: string; children: React.ReactNode; action?: React.ReactNode }) {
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

function Tile({ label, value, hint, href, warn }: { label: string; value: string | number; hint?: string; href?: string; warn?: boolean }) {
  const body = (
    <>
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${warn ? 'text-red-700' : ''}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </>
  );
  return href ? (
    <Link href={href} className="card block p-4 hover:ring-1 hover:ring-el">
      {body}
    </Link>
  ) : (
    <div className="card p-4">{body}</div>
  );
}

const Empty = ({ text }: { text: string }) => <p className="px-5 py-4 text-sm text-muted">{text}</p>;

async function Inventory({ params, searchParams }: PageProps<'/app/[app]/inventory'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'StockMove').read) notFound();
  const orgId = cu.org.id;
  const appHref = `/app/${app}`;
  const view: View = (VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'overview') as View;
  const today = isoDay();
  const warehouse = isId(one(sp.warehouse)) ? one(sp.warehouse) : '';
  const warehouseRows = (await rawRecords(orgId, 'Warehouse', undefined, 200)).filter((w) => w.data.isActive !== false);
  const whName = new Map(warehouseRows.map((w) => [w.id, w.name]));
  const link = (object: string, id: unknown, label: string) =>
    isId(id) ? (
      <Link className="text-el hover:underline" href={`${appHref}/${object}/${id}`}>
        {label || '—'}
      </Link>
    ) : (
      <span className="text-muted">{label || '—'}</span>
    );

  const tabs = (
    <nav className="flex flex-wrap gap-1 border-b border-line phone:flex-nowrap phone:overflow-x-auto phone:[scrollbar-width:none]" aria-label="Inventory views">
      {VIEWS.map(([k, label]) => (
        <Link
          key={k}
          href={`${appHref}/inventory?view=${k}`}
          aria-current={view === k ? 'page' : undefined}
          className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm ${desktopOnlyView(`${appHref}/inventory`, k) ? 'phone:hidden' : ''} ${view === k ? 'border-el font-medium text-el' : 'border-transparent text-muted hover:text-gray-900'}`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
  const warehouseSelect = (all = 'All warehouses') => (
    <label className="text-sm">
      <span className="block text-xs text-muted">Warehouse</span>
      <select name="warehouse" defaultValue={warehouse} className="field-input">
        <option value="">{all}</option>
        {warehouseRows.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </select>
    </label>
  );
  const head = (text: string) => (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <div>
        <h1 className="text-2xl font-semibold">Inventory</h1>
        <p className="text-sm text-muted phone:hidden">{text}</p>
      </div>
      <ViewSwitch />
    </div>
  );

  /* ---------------------------------------------------------------- */
  if (view === 'overview') {
    const t = await todo(orgId);
    const rows = objectAccess(cu, 'SalesOrder').read ? await allocation(orgId) : [];
    const byOrder = new Map<string, { order: (typeof rows)[number]['order']; ready: boolean; waiting: boolean; back: boolean }>();
    for (const r of rows) {
      const o = byOrder.get(r.order.id) ?? { order: r.order, ready: true, waiting: false, back: false };
      if (r.fromStock + 1e-9 < r.need) o.ready = false;
      if (r.fromIncoming > 0) o.waiting = true;
      if (r.backorder > 0) o.back = true;
      byOrder.set(r.order.id, o);
    }
    const orders = [...byOrder.values()];
    const ruleWarehouses = objectAccess(cu, 'ReorderRule').read ? [...new Set((await rawRecords(orgId, 'ReorderRule', undefined, 5000)).filter((r) => r.data.isActive !== false && isId(r.data.warehouse)).map((r) => str(r.data.warehouse)))] : [];
    const fc = (await Promise.all(ruleWarehouses.map((w) => forecast(orgId, { warehouse: w })))).flat().filter((f) => f.suggest > 0 && f.rule);
    const canPO = objectAccess(cu, 'PurchaseOrder').create;
    return (
      <div className="space-y-5">
        {head('What needs doing in the warehouse today: goods to receive and ship, batches to pick, returns, counts, expiring lots and what to reorder.')}
        {tabs}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          {objectAccess(cu, 'PurchaseOrder').read && <Tile label="To receive" value={t.receipts.length} hint={t.lateReceipts ? `${t.lateReceipts} late` : 'None late'} warn={t.lateReceipts > 0} href={`${appHref}/PurchaseOrder`} />}
          {objectAccess(cu, 'SalesOrder').read && <Tile label="Ready to ship" value={orders.filter((o) => o.ready).length} hint={`${orders.length} open orders`} href={`${appHref}/inventory?view=allocation`} />}
          {objectAccess(cu, 'SalesOrder').read && <Tile label="Backorders" value={orders.filter((o) => o.back).length} hint={`${orders.filter((o) => o.waiting && !o.back).length} waiting for incoming`} warn={orders.some((o) => o.back)} href={`${appHref}/inventory?view=allocation`} />}
          {objectAccess(cu, 'PickBatch').read && <Tile label="Pick batches" value={t.pickBatches.length} hint="Open" href={`${appHref}/PickBatch`} />}
          {objectAccess(cu, 'ReturnOrder').read && <Tile label="Returns" value={t.returns.length} hint="To approve or process" href={`${appHref}/ReturnOrder`} />}
          {objectAccess(cu, 'StockCount').read && <Tile label="Counts due" value={t.counts.length} href={`${appHref}/StockCount`} />}
          {objectAccess(cu, 'StockLot').read && <Tile label="Expiring lots" value={t.expiring.length} hint="Within 30 days" warn={t.expiring.some((e) => e.expiry < today)} href={`${appHref}/StockLot`} />}
          {objectAccess(cu, 'ReorderRule').read && <Tile label="To reorder" value={fc.length} hint="Below minimum" warn={fc.length > 0} href={`${appHref}/inventory?view=forecast`} />}
          {objectAccess(cu, 'QualityCheck').read && <Tile label="Quality checks" value={t.qualityPending} hint="Pending" href={`${appHref}/QualityCheck`} />}
          {objectAccess(cu, 'RentalOrder').read && <Tile label="Rentals" value={t.rentalsDue.length} hint={t.rentalsLate ? `${t.rentalsLate} late back` : 'To hand over or take back'} warn={t.rentalsLate > 0} href={`${appHref}/RentalOrder`} />}
          <Tile label="Negative stock" value={t.negative} hint="Locations below zero" warn={t.negative > 0} href={`${appHref}/inventory?view=stock&negative=1`} />
        </div>

        {objectAccess(cu, 'PickBatch').create && warehouseRows.length > 0 && (
          <Section title="Pick orders together" hint="Orders waiting to ship, grouped into batches by carrier, customer or single-product orders, picked in one walk.">
            <div className="p-4">
              <PickBatchForm warehouses={warehouseRows.map((w) => ({ id: w.id, name: w.name, method: str(w.data.pickingMethod) }))} action={createPickBatches.bind(null, appHref)} />
            </div>
          </Section>
        )}

        <div className="grid gap-5 xl:grid-cols-2">
          {objectAccess(cu, 'PurchaseOrder').read && (
            <Section title="Receipts" hint="Open purchase orders by arrival date">
              {t.receipts.length === 0 ? (
                <Empty text="Nothing to receive." />
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line">
                      <th className={TH}>Order</th>
                      <th className={TH}>Arrives</th>
                      <th className={TH}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.receipts.slice(0, 12).map((p) => {
                      const due = str(p.data.arrivalDate || p.data.expectedDate);
                      return (
                        <tr key={p.id} className="border-b border-line/60">
                          <td className={TD}>{link('PurchaseOrder', p.id, p.name)}</td>
                          <td className={`${TD} ${due && due < today ? 'text-red-700' : ''}`}>{due ? formatDateIN(due) : '—'}</td>
                          <td className={TD}>{str(p.data.status)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </Section>
          )}
          {objectAccess(cu, 'SalesOrder').read && (
            <Section title="Deliveries" hint="Open orders: ready from stock, waiting for incoming goods, or backordered">
              {orders.length === 0 ? (
                <Empty text="Nothing to ship." />
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line">
                      <th className={TH}>Order</th>
                      <th className={TH}>Deliver by</th>
                      <th className={TH}>Stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.slice(0, 12).map((o) => (
                      <tr key={o.order.id} className="border-b border-line/60">
                        <td className={TD}>
                          {link('SalesOrder', o.order.id, o.order.name)}
                          {o.order.data.reserved === true && <span className="ml-1 text-xs text-muted">reserved</span>}
                        </td>
                        <td className={TD}>{str(o.order.data.expectedDelivery) ? formatDateIN(o.order.data.expectedDelivery) : '—'}</td>
                        <td className={`${TD} ${o.back ? 'text-red-700' : o.ready ? 'text-emerald-700' : ''}`}>{o.ready ? 'Ready' : o.back ? 'Backorder' : 'Waiting for incoming'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>
          )}
          {t.expiring.length > 0 && (
            <Section title="Expiring lots" hint="Remove or sell first (FEFO)">
              <table className="w-full text-sm">
                <tbody>
                  {t.expiring.slice(0, 12).map((e) => (
                    <tr key={e.lot.id} className="border-b border-line/60">
                      <td className={TD}>{link('StockLot', e.lot.id, e.lot.name)}</td>
                      <td className={TDR}>{q3(e.qty)}</td>
                      <td className={`${TD} ${e.expiry < today ? 'text-red-700' : ''}`}>{formatDateIN(e.expiry)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
          {fc.length > 0 && (
            <Section
              title="To reorder"
              hint="Forecast below the reordering rule's minimum"
              action={canPO ? <ActionButton primary action={orderFromRules.bind(null, appHref, fc.map((f) => f.rule!.id))} label="Order all" busy="Ordering…" icon={<RefreshCw className="h-4 w-4" />} /> : undefined}
            >
              <table className="w-full text-sm">
                <tbody>
                  {fc.slice(0, 12).map((f) => (
                    <tr key={f.rule!.id} className="border-b border-line/60">
                      <td className={TD}>{link('Product', f.product.id, f.product.name)}</td>
                      <td className={TD}>{whName.get(f.warehouse) ?? ''}</td>
                      <td className={TDR}>{q3(f.forecast)}</td>
                      <td className={TDR}>+{f.suggest}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
        </div>
        <p className="text-xs text-muted">
          Set up:{' '}
          {[
            ['StorageLocation', 'Locations'],
            ['StorageCategory', 'Storage categories'],
            ['PutawayRule', 'Putaway rules'],
            ['ReorderRule', 'Reordering rules'],
            ['VendorPrice', 'Vendor prices'],
            ['BlanketOrder', 'Blanket orders'],
            ['QualityPoint', 'Quality control points'],
            ['LandedCost', 'Landed costs'],
            ['StockPackage', 'Packages'],
          ].map(([o, l], i) => (
            <span key={o}>
              {i > 0 && ' · '}
              <Link className="text-el hover:underline" href={`${appHref}/${o}`}>
                {l}
              </Link>
            </span>
          ))}
        </p>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  if (view === 'stock') {
    const q = one(sp.q).trim().toLowerCase();
    const location = isId(one(sp.location)) ? one(sp.location) : '';
    const negative = one(sp.negative) === '1';
    const products = new Map((await rawRecords(orgId, 'Product', undefined, 20000)).map((p) => [p.id, p]));
    const locations = await rawRecords(orgId, 'StorageLocation', undefined, 5000);
    const locName = new Map(locations.map((l) => [l.id, l.name]));
    const lots = new Map((await rawRecords(orgId, 'StockLot', undefined, 20000)).map((l) => [l.id, l]));
    let rows = (await quants(orgId, { warehouse: warehouse || undefined, location: location || undefined })).filter((r) => Math.abs(r.qty) > 1e-9);
    if (negative) rows = rows.filter((r) => r.qty < 0);
    if (q) {
      // A barcode, SKU, product, lot or location name.
      const locHit = new Set(locations.filter((l) => [l.name, l.data.code, l.data.barcode].some((x) => str(x).toLowerCase() === q || str(x).toLowerCase().includes(q))).map((l) => l.id));
      rows = rows.filter((r) => {
        const p = products.get(r.product);
        return [p?.name, p?.data.sku, p?.data.barcode, lots.get(r.lot)?.name].some((x) => str(x).toLowerCase().includes(q)) || locHit.has(r.location);
      });
    }
    rows.sort((a, b) => (products.get(a.product)?.name ?? '').localeCompare(products.get(b.product)?.name ?? '') || (locName.get(a.location) ?? '').localeCompare(locName.get(b.location) ?? ''));
    return (
      <div className="space-y-5">
        {head('Stock on hand by product, warehouse, location and lot. Search by product name, SKU, barcode, lot or location.')}
        {tabs}
        <form className="card flex flex-wrap items-end gap-3 p-4" method="get">
          <input type="hidden" name="view" value="stock" />
          <label className="text-sm">
            <span className="block text-xs text-muted">Search</span>
            <input name="q" defaultValue={one(sp.q)} className="field-input w-64" placeholder="Product, SKU, barcode, lot or location" autoFocus />
          </label>
          {warehouseSelect()}
          <label className="text-sm">
            <span className="block text-xs text-muted">Location</span>
            <select name="location" defaultValue={location} className="field-input">
              <option value="">Any location</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {whName.get(str(l.data.warehouse)) ? `${whName.get(str(l.data.warehouse))} / ` : ''}
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="negative" value="1" defaultChecked={negative} /> Below zero only
          </label>
          <button className="btn-primary">Search</button>
        </form>
        <Section title={`${rows.length} stock line${rows.length === 1 ? '' : 's'}`} hint={`Value ${formatINR(rows.reduce((s, r) => s + r.value, 0))}`}>
          {rows.length === 0 ? (
            <Empty text="No stock matches." />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Product</th>
                  <th className={TH}>Warehouse</th>
                  <th className={TH}>Location</th>
                  <th className={TH}>Lot / serial</th>
                  <th className={TH}>Expires</th>
                  <th className={THR}>On hand</th>
                  <th className={THR}>Value</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 1000).map((r) => {
                  const lot = lots.get(r.lot);
                  const exp = str(lot?.data.expiryDate);
                  return (
                    <tr key={`${r.product}|${r.warehouse}|${r.location}|${r.lot}`} className="border-b border-line/60">
                      <td className={TD}>{link('Product', r.product, products.get(r.product)?.name ?? '')}</td>
                      <td className={TD}>{whName.get(r.warehouse) ?? ''}</td>
                      <td className={TD}>{link('StorageLocation', r.location, locName.get(r.location) ?? '')}</td>
                      <td className={TD}>{link('StockLot', r.lot, lot?.name ?? '')}</td>
                      <td className={`${TD} ${exp && exp < today ? 'text-red-700' : ''}`}>{exp ? formatDateIN(exp) : ''}</td>
                      <td className={`${TDR} ${r.qty < 0 ? 'text-red-700' : ''}`}>
                        {q3(r.qty)} {str(products.get(r.product)?.data.unit)}
                      </td>
                      <td className={TDR}>{formatINR(r.value)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Section>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  if (view === 'forecast') {
    const product = isId(one(sp.product)) ? one(sp.product) : undefined;
    const onlyShort = one(sp.short) === '1';
    let rows = await forecast(orgId, { warehouse: warehouse || undefined, product });
    if (onlyShort) rows = rows.filter((r) => r.suggest > 0 || r.forecast < 0);
    const ruleIds = rows.filter((r) => r.rule).map((r) => r.rule!.id);
    const shortIds = rows.filter((r) => r.suggest > 0 && r.rule).map((r) => r.rule!.id);
    return (
      <div className="space-y-5">
        {head('On hand, coming in (purchase orders, transfers, work orders) and going out (open sales orders), the forecast and when each product runs out, with what the reordering rules would order.')}
        {tabs}
        <form className="card flex flex-wrap items-end gap-3 p-4" method="get">
          <input type="hidden" name="view" value="forecast" />
          {product && <input type="hidden" name="product" value={product} />}
          {warehouseSelect('All warehouses together')}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="short" value="1" defaultChecked={onlyShort} /> Only what to reorder
          </label>
          <button className="btn-primary">Apply</button>
          {product && (
            <Link className="btn-ghost" href={`${appHref}/inventory?view=forecast`}>
              All products
            </Link>
          )}
          <span className="ml-auto flex flex-wrap gap-2">
            {objectAccess(cu, 'PurchaseOrder').create && shortIds.length > 0 && <ActionButton primary action={orderFromRules.bind(null, appHref, shortIds)} label={`Order ${shortIds.length} now`} busy="Ordering…" title="Draft purchase orders (one per vendor), transfers and work orders" icon={<RefreshCw className="h-4 w-4" />} />}
            {objectAccess(cu, 'ReorderRule').edit && ruleIds.length > 0 && <ActionButton action={applySmartMinMax.bind(null, appHref, ruleIds)} label="Smart min/max" busy="Working out…" title="Minimum and maximum from 90 days of deliveries, lead times and days to cover" icon={<Sparkles className="h-4 w-4" />} />}
          </span>
        </form>
        <Section title="Forecast" hint={warehouse ? whName.get(warehouse) : 'All warehouses together; reordering rules work per warehouse'}>
          {rows.length === 0 ? (
            <Empty text="No stocked products to forecast." />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Product</th>
                  {warehouse === '' && <th className={TH}>Rule for</th>}
                  <th className={THR}>On hand</th>
                  <th className={THR}>Incoming</th>
                  <th className={THR}>Outgoing</th>
                  <th className={THR}>Forecast</th>
                  <th className={THR}>Sold / day</th>
                  <th className={TH}>Runs out</th>
                  <th className={TH}>Next in</th>
                  <th className={THR}>Min / max</th>
                  <th className={THR}>To order</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.product.id}|${r.warehouse}`} className="border-b border-line/60">
                    <td className={TD}>{link('Product', r.product.id, r.product.name)}</td>
                    {warehouse === '' && <td className={TD}>{r.rule ? whName.get(str(r.rule.data.warehouse)) : ''}</td>}
                    <td className={TDR}>{q3(r.onHand)}</td>
                    <td className={TDR}>{q3(r.incoming)}</td>
                    <td className={TDR}>{q3(r.outgoing)}</td>
                    <td className={`${TDR} ${r.forecast < 0 ? 'text-red-700' : ''}`}>{q3(r.forecast)}</td>
                    <td className={TDR}>{r.perDay || ''}</td>
                    <td className={`${TD} ${r.runsOutOn && r.runsOutOn <= addDays(today, 7) ? 'text-red-700' : ''}`}>{r.runsOutOn ? formatDateIN(r.runsOutOn) : '—'}</td>
                    <td className={TD}>{r.nextIn ? formatDateIN(r.nextIn) : '—'}</td>
                    <td className={TDR}>{r.rule ? link('ReorderRule', r.rule.id, `${num(r.rule.data.minQty)} / ${num(r.rule.data.maxQty)}`) : <span className="text-muted">No rule</span>}</td>
                    <td className={TDR}>{r.suggest > 0 ? <b>{r.suggest}</b> : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  if (view === 'allocation') {
    const rows = await allocation(orgId);
    const back = rows.filter((r) => r.backorder > 0);
    return (
      <div className="space-y-5">
        {head('Who gets the stock: open order lines served in turn (reserved orders first, then by delivery date) from stock on hand, then from incoming goods; the rest is backordered.')}
        {tabs}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="Order lines" value={rows.length} />
          <Tile label="From stock" value={rows.filter((r) => r.fromStock >= r.need - 1e-9).length} hint="Fully covered" />
          <Tile label="Waiting for incoming" value={rows.filter((r) => r.fromIncoming > 0 && r.backorder <= 0).length} />
          <Tile label="Backordered" value={back.length} warn={back.length > 0} />
        </div>
        <Section title="Allocation" hint="Reserve an order from its page to move it to the front.">
          {rows.length === 0 ? (
            <Empty text="No open orders." />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Order</th>
                  <th className={TH}>Deliver by</th>
                  <th className={TH}>Product</th>
                  <th className={THR}>To ship</th>
                  <th className={THR}>From stock</th>
                  <th className={THR}>From incoming</th>
                  <th className={THR}>Backorder</th>
                  <th className={TH}>Can ship</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-b border-line/60">
                    <td className={TD}>
                      {link('SalesOrder', r.order.id, r.order.name)}
                      {r.reserved && <span className="ml-1 text-xs text-muted">reserved</span>}
                    </td>
                    <td className={TD}>{str(r.order.data.expectedDelivery) ? formatDateIN(r.order.data.expectedDelivery) : '—'}</td>
                    <td className={TD}>{r.product?.name}</td>
                    <td className={TDR}>{r.need}</td>
                    <td className={TDR}>{r.fromStock}</td>
                    <td className={TDR}>
                      {r.fromIncoming}
                      {r.incomingFrom.length > 0 && <span className="block text-xs text-muted">{r.incomingFrom.join(', ')}</span>}
                    </td>
                    <td className={`${TDR} ${r.backorder > 0 ? 'text-red-700' : ''}`}>{r.backorder}</td>
                    <td className={TD}>{r.canShipOn ? formatDateIN(r.canShipOn) : 'When ordered'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  const from = day(one(sp.from)) || addDays(today, -30);
  const to = day(one(sp.to)) || today;
  const period = (extra?: React.ReactNode) => (
    <form className="card flex flex-wrap items-end gap-3 p-4" method="get">
      <input type="hidden" name="view" value={view} />
      <label className="text-sm">
        <span className="block text-xs text-muted">From</span>
        <input type="date" name="from" defaultValue={from} className="field-input" />
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">To</span>
        <input type="date" name="to" defaultValue={to} className="field-input" />
      </label>
      {extra}
      <button className="btn-primary">Apply</button>
    </form>
  );

  if (view === 'moves') {
    const type = [...INWARD_MOVES, ...OUTWARD_MOVES].includes(one(sp.type)) ? one(sp.type) : '';
    const r = await movesReport(orgId, { from, to, type, warehouse, q: one(sp.q) });
    return (
      <div className="space-y-5">
        {head('Every Done stock movement in the period, with what came in and went out, and its value.')}
        {tabs}
        {period(
          <>
            <label className="text-sm">
              <span className="block text-xs text-muted">Movement</span>
              <select name="type" defaultValue={type} className="field-input">
                <option value="">All</option>
                {[...INWARD_MOVES, ...OUTWARD_MOVES].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            {warehouseSelect()}
            <label className="text-sm">
              <span className="block text-xs text-muted">Product, lot or reference</span>
              <input name="q" defaultValue={one(sp.q)} className="field-input" />
            </label>
          </>,
        )}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="Movements" value={r.moves.length} />
          <Tile label="In" value={q3(r.inQty)} hint={formatINR(r.inValue)} />
          <Tile label="Out" value={q3(r.outQty)} hint={formatINR(r.outValue)} />
          <Tile label="Net value" value={formatINR(r.inValue - r.outValue)} />
        </div>
        <Section title="By movement type">
          <table className="w-full text-sm">
            <tbody>
              {r.byType.map(([t, g]) => (
                <tr key={t} className="border-b border-line/60">
                  <td className={TD}>{t}</td>
                  <td className={TDR}>{g.count}</td>
                  <td className={TDR}>{q3(g.qty)}</td>
                  <td className={TDR}>{formatINR(g.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
        <Section title="Movements" hint={r.moves.length > 500 ? 'The latest 500' : undefined}>
          {r.moves.length === 0 ? (
            <Empty text="No movements in this period." />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Date</th>
                  <th className={TH}>No.</th>
                  <th className={TH}>Movement</th>
                  <th className={TH}>Product</th>
                  <th className={TH}>Warehouse</th>
                  <th className={THR}>Quantity</th>
                  <th className={THR}>Valued at</th>
                  <th className={TH}>Reference</th>
                </tr>
              </thead>
              <tbody>
                {r.moves.slice(0, 500).map((m) => {
                  const out = OUTWARD_MOVES.includes(str(m.data.moveType));
                  return (
                    <tr key={m.id} className="border-b border-line/60">
                      <td className={TD}>{formatDateIN(m.data.moveDate)}</td>
                      <td className={TD}>{link('StockMove', m.id, m.name)}</td>
                      <td className={TD}>{str(m.data.moveType)}</td>
                      <td className={TD}>{r.products.get(str(m.data.product))?.name}</td>
                      <td className={TD}>{whName.get(str(m.data.warehouse))}</td>
                      <td className={`${TDR} ${out ? 'text-red-700' : 'text-emerald-700'}`}>
                        {out ? '−' : '+'}
                        {q3(num(m.data.quantity))}
                      </td>
                      <td className={TDR}>{formatINR(num(m.data.valuationCost) || num(m.data.unitCost), { decimals: 6 })}</td>
                      <td className={TD}>{str(m.data.reference)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Section>
      </div>
    );
  }

  if (view === 'valuation') {
    const v = await valuation(orgId);
    const perpetual = cu.org.settings?.inventory?.perpetual === true;
    return (
      <div className="space-y-5">
        {head(`Stock value by each product's costing method (average cost, FIFO or standard), with landed costs. ${perpetual ? 'Perpetual valuation is on: stock movements post journal entries.' : 'Perpetual valuation is off; switch it on in Settings → Inventory to post journal entries.'}`)}
        {tabs}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="Stock value" value={formatINR(v.total)} />
          {[...v.byWarehouse.entries()].slice(0, 3).map(([w, x]) => (
            <Tile key={w} label={whName.get(w) ?? 'Warehouse'} value={formatINR(x.value)} hint={`${q3(x.qty)} units`} />
          ))}
        </div>
        <Section title="By product">
          {v.rows.length === 0 ? (
            <Empty text="No stock." />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Product</th>
                  <th className={TH}>Costing</th>
                  <th className={THR}>On hand</th>
                  <th className={THR}>Cost per unit</th>
                  <th className={THR}>Value</th>
                </tr>
              </thead>
              <tbody>
                {v.rows.map((r) => (
                  <tr key={r.product.id} className="border-b border-line/60">
                    <td className={TD}>{link('Product', r.product.id, r.product.name)}</td>
                    <td className={TD}>{r.method}</td>
                    <td className={TDR}>
                      {r.qty} {str(r.product.data.unit)}
                    </td>
                    <td className={TDR}>{formatINR(r.unitCost, { decimals: 6 })}</td>
                    <td className={TDR}>{formatINR(r.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
      </div>
    );
  }

  if (view === 'aging') {
    const a = await stockAging(orgId, warehouse || undefined);
    return (
      <div className="space-y-5">
        {head('How long stock has been sitting: what is left of each receipt (oldest taken out first), by age.')}
        {tabs}
        <form className="card flex flex-wrap items-end gap-3 p-4" method="get">
          <input type="hidden" name="view" value="aging" />
          {warehouseSelect()}
          <button className="btn-primary">Apply</button>
        </form>
        <div className="grid grid-cols-3 gap-3 md:grid-cols-6">
          {AGE_BUCKETS.map(([, , label], i) => (
            <Tile key={label} label={label} value={formatINR(a.totals[i].value)} hint={`${q3(a.totals[i].qty)} units`} warn={i >= 4 && a.totals[i].qty > 0} />
          ))}
        </div>
        <Section title="By product" hint="Units by age; oldest first">
          {a.rows.length === 0 ? (
            <Empty text="No stock." />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Product</th>
                  <th className={TH}>Oldest</th>
                  {AGE_BUCKETS.map(([, , label]) => (
                    <th key={label} className={THR}>
                      {label}
                    </th>
                  ))}
                  <th className={THR}>Value</th>
                </tr>
              </thead>
              <tbody>
                {a.rows.map((r) => (
                  <tr key={r.product.id} className="border-b border-line/60">
                    <td className={TD}>{link('Product', r.product.id, r.product.name)}</td>
                    <td className={TD}>{r.oldest ? formatDateIN(r.oldest) : '—'}</td>
                    {r.buckets.map((b, i) => (
                      <td key={i} className={TDR}>
                        {b.qty ? q3(b.qty) : ''}
                      </td>
                    ))}
                    <td className={TDR}>{formatINR(r.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
      </div>
    );
  }

  if (view === 'scrap') {
    const s = await scrapReport(orgId, from, to);
    const table = (rows: { key: string; count: number; qty: number; value: number }[], label: string) => (
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line">
            <th className={TH}>{label}</th>
            <th className={THR}>Scrap orders</th>
            <th className={THR}>Units</th>
            <th className={THR}>Cost</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-line/60">
              <td className={TD}>{r.key}</td>
              <td className={TDR}>{r.count}</td>
              <td className={TDR}>{q3(r.qty)}</td>
              <td className={TDR}>{formatINR(r.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
    return (
      <div className="space-y-5">
        {head('What was scrapped: cost, reasons and volumes, so you can see where stock is lost.')}
        {tabs}
        {period()}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Tile label="Scrapped" value={formatINR(s.total)} hint={`${s.count} scrap movements`} warn={s.total > 0} />
          <Tile label="Top reason" value={s.byReason[0]?.key ?? '—'} hint={s.byReason[0] ? formatINR(s.byReason[0].value) : undefined} />
          <Tile label="Top product" value={s.byProduct[0]?.key ?? '—'} hint={s.byProduct[0] ? formatINR(s.byProduct[0].value) : undefined} />
        </div>
        <div className="grid gap-5 xl:grid-cols-3">
          <Section title="By reason">{s.byReason.length ? table(s.byReason, 'Reason') : <Empty text="No scrap in this period." />}</Section>
          <Section title="By product">{s.byProduct.length ? table(s.byProduct, 'Product') : <Empty text="No scrap in this period." />}</Section>
          <Section title="By month">{s.byMonth.length ? table(s.byMonth, 'Month') : <Empty text="No scrap in this period." />}</Section>
        </div>
      </div>
    );
  }

  /* trace */
  const code = one(sp.q).trim();
  const found = code ? await findCode(orgId, code) : null;
  const steps = found?.doc ? await traceDocument(orgId, found.doc.object, found.doc.record.id) : [];
  return (
    <div className="space-y-5">
      {head('Follow goods end to end: a lot or serial number from the vendor to the customer, or an order from quotation to shipment, invoice and payment.')}
      {tabs}
      <form className="card flex flex-wrap items-end gap-3 p-4" method="get">
        <input type="hidden" name="view" value="trace" />
        <label className="text-sm">
          <span className="block text-xs text-muted">Lot / serial no., or sales order, purchase order or quotation no.</span>
          <input name="q" defaultValue={code} className="field-input w-80" autoFocus />
        </label>
        <button className="btn-primary">Trace</button>
      </form>
      {code && !found?.lots.length && !found?.doc && <p className="text-sm text-muted">Nothing found for “{code}”.</p>}
      {found?.lots.map((lot) => (
        <Section key={lot.id} title={`Lot ${lot.name}`} hint="Every movement, oldest first">
          <LotTrace cu={cu} appHref={appHref} lotId={lot.id} />
        </Section>
      ))}
      {found?.doc && (
        <Section title={`${found.doc.record.name}: the whole chain`}>
          <ol className="divide-y divide-line">
            {steps.map((s) => (
              <li key={`${s.object}${s.id}`} className="flex flex-wrap items-baseline gap-x-3 px-5 py-2 text-sm">
                <span className="w-40 shrink-0 text-xs font-medium uppercase tracking-wide text-muted">{s.stage}</span>
                {link(s.object, s.id, s.name)}
                {s.date && <span className="text-muted">{formatDateIN(s.date)}</span>}
                <span>{s.detail}</span>
              </li>
            ))}
          </ol>
        </Section>
      )}
    </div>
  );
}

