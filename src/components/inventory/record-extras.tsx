/**
 * Inventory additions to record pages. Buttons: receive a purchase order, reserve an order, start a
 * count, validate and print a pick batch, split a package, credit a return and print its label,
 * order from a reordering rule or set its smart min/max. Panels: stock of a product, location or
 * warehouse by location and lot; the trace of a lot; the count sheet; the pick list; the
 * allocation of a sales order. Server components.
 */
import Link from 'next/link';
import { Printer, RefreshCw, Sparkles, Lock, Unlock } from 'lucide-react';
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import type { RecordView } from '@/lib/data/records';
import { isId, num, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import { applySmartMinMax, creditReturn, orderFromRules, receivePO, saveStockCounts, splitStockPackage, startStockCount, toggleReservation, validatePickBatch } from '@/lib/inventory/actions';
import { allocation } from '@/lib/inventory/allocation';
import { pickList } from '@/lib/inventory/operations';
import { receivableLines } from '@/lib/inventory/receipts';
import { forecast } from '@/lib/inventory/replenish';
import { doneMoves, eqData, quants, sign } from '@/lib/inventory/stock';
import { ActionButton } from '@/components/sales/sales-buttons';
import { CountSheet, PrintButton, QuantityDialog, type QtyLine } from './inventory-buttons';

type CU = NonNullable<CurrentUser>;

const RECEIVABLE = ['Sent', 'Confirmed', 'Partly Received'];
const OPEN_SO = ['Confirmed', 'In Production', 'Ready to Dispatch', 'Partially Dispatched'];

async function warehouses(orgId: string) {
  return (await rawRecords(orgId, 'Warehouse', undefined, 200)).filter((w) => w.data.isActive !== false).map((w) => ({ id: w.id, name: w.name }));
}

export async function InventoryButtons({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  const v = record.values;
  const id = record.id;
  const orgId = cu.org.id;
  const canMove = objectAccess(cu, 'StockMove').create;
  if (object === 'PurchaseOrder' && canMove && RECEIVABLE.includes(str(v.status))) {
    const lines = await receivableLines(orgId, id);
    if (!lines.length) return null;
    const qty: QtyLine[] = lines.map((l) => ({
      id: l.id,
      name: l.name,
      unit: l.unit,
      left: l.left,
      hint: l.per !== 1 ? `1 ${l.unit} = ${l.per} ${l.baseUnit}: stock comes in as ${l.baseUnit}` : undefined,
      lots: l.tracking === 'Lot' || l.tracking === 'Serial Number' ? (l.tracking as QtyLine['lots']) : undefined,
    }));
    return (
      <QuantityDialog
        action={receivePO.bind(null, appHref, id)}
        lines={qty}
        warehouses={await warehouses(orgId)}
        defaultWarehouse={isId(v.deliverTo) ? v.deliverTo : ''}
        label="Receive"
        title="Receive all or part of this order into a warehouse; what is left stays open as a backorder"
        submit="Receive"
        busy="Receiving…"
        qtyLabel="Received"
      />
    );
  }
  if (object === 'SalesOrder' && record.access.edit && OPEN_SO.includes(str(v.status))) {
    const on = v.reserved === true;
    return (
      <ActionButton
        action={toggleReservation.bind(null, appHref, id)}
        label={on ? 'Release reservation' : 'Reserve stock'}
        busy="Saving…"
        title={on ? 'Stop this order having first claim on stock' : 'Give this order first claim on stock and incoming goods'}
        icon={on ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
      />
    );
  }
  if (object === 'StockCount' && v.status === 'Draft' && record.access.edit) {
    return <ActionButton primary action={startStockCount.bind(null, appHref, id)} label="Start count" busy="Starting…" title="List every product in this warehouse or location with its book quantity" />;
  }
  if (object === 'PickBatch') {
    return (
      <>
        {canMove && record.access.edit && (v.status === 'Draft' || v.status === 'In Progress') && (
          <ActionButton primary action={validatePickBatch.bind(null, appHref, id)} label="Validate & dispatch" busy="Dispatching…" title="Dispatch every order in the batch with what the stock covers; the rest stays as backorders" />
        )}
        <PrintButton label="Print pick list" />
      </>
    );
  }
  if (object === 'StockPackage' && record.access.edit) {
    const moves = await rawRecords(orgId, 'StockMove', eqData('package', id), 500);
    if (!moves.length) return null;
    const lines: QtyLine[] = [];
    for (const m of moves) lines.push({ id: m.id, name: `${(await rawRecord(orgId, 'Product', m.data.product))?.name ?? ''} (${m.name})`, unit: str(m.data.unit), left: num(m.data.quantity) });
    return <QuantityDialog action={splitStockPackage.bind(null, appHref, id)} lines={lines} label="Split" icon="split" title="Move some of the contents into a new package" submit="Split into new package" busy="Splitting…" leftLabel="Inside" qtyLabel="To new" />;
  }
  if (object === 'ReturnOrder') {
    return (
      <>
        {v.returnType === 'Customer Return' && (v.status === 'Received' || v.status === 'Done') && !isId(v.creditNote) && objectAccess(cu, 'CreditNote').create && (
          <ActionButton action={creditReturn.bind(null, appHref, id)} label="Create credit note" busy="Creating…" title="A draft credit note for the value of the goods returned" />
        )}
        <Link className="btn-secondary" href={`/print/return/${id}`} target="_blank">
          <Printer className="h-4 w-4" /> Return label
        </Link>
      </>
    );
  }
  if (object === 'ReorderRule' && v.isActive !== false) {
    return (
      <>
        {objectAccess(cu, 'PurchaseOrder').create && <ActionButton action={orderFromRules.bind(null, appHref, [id])} label="Order now" busy="Ordering…" title="Raise supply now if the forecast is below the minimum" icon={<RefreshCw className="h-4 w-4" />} />}
        {record.access.edit && <ActionButton action={applySmartMinMax.bind(null, appHref, [id])} label="Smart min/max" busy="Working out…" title="Set the minimum and maximum from the last 90 days of deliveries, the lead time and the days to cover" icon={<Sparkles className="h-4 w-4" />} />}
      </>
    );
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Panels                                                              */
/* ------------------------------------------------------------------ */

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

const TH = 'px-4 py-2 text-left text-xs font-medium text-muted';
const THR = 'px-4 py-2 text-right text-xs font-medium text-muted';
const TD = 'px-4 py-1.5';
const TDR = 'px-4 py-1.5 text-right tabular-nums';
const q3 = (n: number) => Math.round(n * 1000) / 1000;

async function names(orgId: string, object: string, ids: string[]) {
  const out = new Map<string, string>();
  for (const id of new Set(ids.filter(isId))) out.set(id, (await rawRecord(orgId, object, id))?.name ?? '');
  return out;
}

async function StockTable({ cu, appHref, filter, show }: { cu: CU; appHref: string; filter: { product?: string; warehouse?: string; location?: string }; show: ('product' | 'warehouse' | 'location' | 'lot')[] }) {
  const orgId = cu.org.id;
  const rows = (await quants(orgId, filter)).filter((q) => Math.abs(q.qty) > 1e-9);
  if (!rows.length) return <p className="px-5 py-4 text-sm text-muted">No stock here.</p>;
  const [p, w, l, lot] = await Promise.all([names(orgId, 'Product', rows.map((r) => r.product)), names(orgId, 'Warehouse', rows.map((r) => r.warehouse)), names(orgId, 'StorageLocation', rows.map((r) => r.location)), names(orgId, 'StockLot', rows.map((r) => r.lot))]);
  rows.sort((a, b) => (p.get(a.product) ?? '').localeCompare(p.get(b.product) ?? '') || (l.get(a.location) ?? '').localeCompare(l.get(b.location) ?? ''));
  const link = (object: string, id: string, label: string) => (isId(id) ? <Link className="text-el hover:underline" href={`${appHref}/${object}/${id}`}>{label}</Link> : <span className="text-muted">—</span>);
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-line">
          {show.includes('product') && <th className={TH}>Product</th>}
          {show.includes('warehouse') && <th className={TH}>Warehouse</th>}
          {show.includes('location') && <th className={TH}>Location</th>}
          {show.includes('lot') && <th className={TH}>Lot / serial</th>}
          <th className={THR}>On hand</th>
          <th className={THR}>Value</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={`${r.product}|${r.warehouse}|${r.location}|${r.lot}`} className="border-b border-line/60">
            {show.includes('product') && <td className={TD}>{link('Product', r.product, p.get(r.product) ?? '')}</td>}
            {show.includes('warehouse') && <td className={TD}>{link('Warehouse', r.warehouse, w.get(r.warehouse) ?? '')}</td>}
            {show.includes('location') && <td className={TD}>{link('StorageLocation', r.location, l.get(r.location) ?? '')}</td>}
            {show.includes('lot') && <td className={TD}>{link('StockLot', r.lot, lot.get(r.lot) ?? '')}</td>}
            <td className={`${TDR} ${r.qty < 0 ? 'text-red-700' : ''}`}>{q3(r.qty)}</td>
            <td className={TDR}>{formatINR(r.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export async function InventoryPanels({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  if (!objectAccess(cu, 'StockMove').read) return null;
  const orgId = cu.org.id;
  const id = record.id;
  const v = record.values;
  if (object === 'Product') {
    const [f] = await forecast(orgId, { product: id });
    return (
      <>
        {f && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[
              ['On hand', q3(f.onHand)],
              ['Incoming', q3(f.incoming)],
              ['Ordered by customers', q3(f.outgoing)],
              ['Forecast', q3(f.forecast)],
              ['Runs out', f.runsOutOn ? formatDateIN(f.runsOutOn) : 'Not expected'],
            ].map(([label, value]) => (
              <div key={String(label)} className="card p-3">
                <div className="text-xs text-muted">{label}</div>
                <div className="text-lg font-semibold tabular-nums">{value}</div>
              </div>
            ))}
          </div>
        )}
        <Panel title="Stock by location" hint="From Done stock movements" action={<Link className="text-sm text-el hover:underline" href={`${appHref}/inventory?view=forecast&product=${id}`}>Forecast</Link>}>
          <StockTable cu={cu} appHref={appHref} filter={{ product: id }} show={['warehouse', 'location', 'lot']} />
        </Panel>
      </>
    );
  }
  if (object === 'StorageLocation') {
    return (
      <Panel title="Stock here">
        <StockTable cu={cu} appHref={appHref} filter={{ location: id }} show={['product', 'lot']} />
      </Panel>
    );
  }
  if (object === 'Warehouse') {
    return (
      <Panel title="Stock in this warehouse" action={<Link className="text-sm text-el hover:underline" href={`${appHref}/inventory?view=stock&warehouse=${id}`}>Search stock</Link>}>
        <StockTable cu={cu} appHref={appHref} filter={{ warehouse: id }} show={['product', 'location', 'lot']} />
      </Panel>
    );
  }
  if (object === 'StockLot') {
    return (
      <Panel title="Traceability" hint="Every movement of this lot / serial number, from receipt to customer" action={<Link className="text-sm text-el hover:underline" href={`${appHref}/inventory?view=trace&q=${encodeURIComponent(str(v.name))}`}>Full trace</Link>}>
        <LotTrace cu={cu} appHref={appHref} lotId={id} />
      </Panel>
    );
  }
  if (object === 'StockCount') {
    if (v.status === 'Draft') return null;
    const lines = (await rawRecords(orgId, 'StockCountLine', eqData('stockCount', id), 5000)).sort((a, b) => a.name.localeCompare(b.name));
    const [p, l, lot] = await Promise.all([names(orgId, 'Product', lines.map((x) => str(x.data.product))), names(orgId, 'StorageLocation', lines.map((x) => str(x.data.location))), names(orgId, 'StockLot', lines.map((x) => str(x.data.lot)))]);
    const units = new Map<string, string>();
    for (const pid of new Set(lines.map((x) => str(x.data.product)))) units.set(pid, str((await rawRecord(orgId, 'Product', pid))?.data.unit));
    return (
      <Panel title="Count sheet" hint={v.status === 'In Progress' ? 'Enter what you count; blank lines are left as they are. Apply posts the differences.' : undefined}>
        <div className="p-3">
          <CountSheet
            editable={v.status === 'In Progress' && record.access.edit}
            action={saveStockCounts.bind(null, appHref, id)}
            lines={lines.map((x) => ({
              id: x.id,
              product: p.get(str(x.data.product)) ?? '',
              location: l.get(str(x.data.location)) ?? '',
              lot: lot.get(str(x.data.lot)) ?? '',
              expected: num(x.data.expectedQty),
              counted: x.data.countedQty === undefined || x.data.countedQty === null || str(x.data.countedQty) === '' ? null : num(x.data.countedQty),
              unit: units.get(str(x.data.product)) ?? '',
            }))}
          />
        </div>
      </Panel>
    );
  }
  if (object === 'PickBatch') {
    const list = await pickList(orgId, id);
    if (!list) return null;
    return (
      <Panel title="Pick list" hint={`${list.orders.length} order${list.orders.length === 1 ? '' : 's'} · in walking order, taking stock by each product's removal strategy`}>
        {list.lines.length === 0 ? (
          <p className="px-5 py-4 text-sm text-muted">Nothing left to pick.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Product</th>
                <th className={TH}>Take from</th>
                <th className={THR}>Quantity</th>
                <th className={TH}>For orders</th>
              </tr>
            </thead>
            <tbody>
              {list.lines.map((l) => (
                <tr key={l.product.id} className="border-b border-line/60 align-top">
                  <td className={TD}>{l.product.name}</td>
                  <td className={TD}>
                    {l.from.map((f, i) => (
                      <div key={i}>
                        {f.locationName || 'Warehouse'}
                        {f.lotName && <span className="text-muted"> · {f.lotName}</span>}: <b className="tabular-nums">{f.qty}</b>
                      </div>
                    ))}
                    {l.short > 0 && <div className="text-red-700">Short {l.short} (backorder)</div>}
                  </td>
                  <td className={TDR}>
                    {l.qty} {str(l.product.data.unit)}
                  </td>
                  <td className={TD}>
                    {l.orders.map((o) => (
                      <span key={o.order} className="mr-2 whitespace-nowrap">
                        <Link className="text-el hover:underline" href={`${appHref}/SalesOrder/${o.order}`}>
                          {o.name}
                        </Link>{' '}
                        ×{o.qty}
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    );
  }
  if (object === 'SalesOrder' && OPEN_SO.includes(str(v.status))) {
    const rows = (await allocation(orgId)).filter((r) => r.order.id === id);
    if (!rows.length) return null;
    return (
      <Panel title="Stock allocation" hint={v.reserved === true ? 'Reserved: served first from stock and incoming goods' : 'Not reserved: served after reserved orders, by delivery date'} action={<Link className="text-sm text-el hover:underline" href={`${appHref}/inventory?view=allocation`}>All orders</Link>}>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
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
                  {r.product?.name}
                  {r.lineProduct.id !== r.product?.id && <span className="text-xs text-muted"> (in {r.lineProduct.name})</span>}
                </td>
                <td className={TDR}>{r.need}</td>
                <td className={TDR}>{r.fromStock}</td>
                <td className={TDR}>
                  {r.fromIncoming}
                  {r.incomingFrom.length > 0 && <span className="block text-xs text-muted">{r.incomingFrom.join(', ')}</span>}
                </td>
                <td className={`${TDR} ${r.backorder > 0 ? 'text-red-700' : ''}`}>{r.backorder}</td>
                <td className={TD}>{r.canShipOn ? formatDateIN(r.canShipOn) : 'When stock is ordered'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    );
  }
  return null;
}

/** Every movement of a lot, oldest first, with the documents it came from or went to. */
export async function LotTrace({ cu, appHref, lotId }: { cu: CU; appHref: string; lotId: string }) {
  const orgId = cu.org.id;
  const moves = (await doneMoves(orgId, eqData('lot', lotId))).sort((a, b) => str(a.data.moveDate).localeCompare(str(b.data.moveDate)) || a.name.localeCompare(b.name));
  if (!moves.length) return <p className="px-5 py-4 text-sm text-muted">No movements yet.</p>;
  const docs = async (m: (typeof moves)[number]) => {
    const out: { label: string; href: string }[] = [];
    for (const [field, object] of [
      ['purchaseOrder', 'PurchaseOrder'],
      ['salesOrder', 'SalesOrder'],
      ['workOrder', 'WorkOrder'],
      ['returnOrder', 'ReturnOrder'],
      ['rental', 'RentalOrder'],
    ] as const) {
      const r = await rawRecord(orgId, object, m.data[field]);
      if (!r) continue;
      let who = '';
      if (object === 'PurchaseOrder') who = (await rawRecord(orgId, 'Vendor', r.data.vendor))?.name ?? '';
      if (object === 'SalesOrder' || object === 'ReturnOrder' || object === 'RentalOrder') who = (await rawRecord(orgId, 'Customer', r.data.customer))?.name ?? '';
      out.push({ label: `${r.name}${who ? ` · ${who}` : ''}`, href: `${appHref}/${object}/${r.id}` });
    }
    return out;
  };
  const wh = await names(orgId, 'Warehouse', moves.map((m) => str(m.data.warehouse)));
  let balance = 0;
  const rows = [];
  for (const m of moves) {
    balance += sign(m.data.moveType) * num(m.data.quantity);
    rows.push({ m, docs: await docs(m), balance: q3(balance) });
  }
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-line">
          <th className={TH}>Date</th>
          <th className={TH}>Movement</th>
          <th className={TH}>Warehouse</th>
          <th className={THR}>Quantity</th>
          <th className={THR}>Balance</th>
          <th className={TH}>Document</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ m, docs, balance }) => (
          <tr key={m.id} className="border-b border-line/60">
            <td className={TD}>{formatDateIN(m.data.moveDate)}</td>
            <td className={TD}>
              <Link className="text-el hover:underline" href={`${appHref}/StockMove/${m.id}`}>
                {m.name}
              </Link>{' '}
              {str(m.data.moveType)}
            </td>
            <td className={TD}>{wh.get(str(m.data.warehouse))}</td>
            <td className={TDR}>{sign(m.data.moveType) * num(m.data.quantity)}</td>
            <td className={TDR}>{balance}</td>
            <td className={TD}>
              {docs.map((d) => (
                <Link key={d.href} className="mr-2 text-el hover:underline" href={d.href}>
                  {d.label}
                </Link>
              ))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
