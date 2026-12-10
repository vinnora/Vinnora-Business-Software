/**
 * Inventory reports: the to-do overview by role, the stock moves report, valuation, stock aging
 * (what is left of each receipt, by age), scrap (cost, reasons, volumes) and the traceability chain
 * of a document (quotation → order → deliveries with lots → invoices → payments, or purchase order
 * → receipts → bills). Server-only.
 */
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { isId, isoDay, num, rawRecord, rawRecords, round2, str, type RawRecord } from '@/lib/finance/system';
import { addDays, costingMethod, daysBetween, doneMoves, eqData, quants, sign } from './stock';

export const AGE_BUCKETS = [
  [0, 30, '0–30 days'],
  [31, 60, '31–60'],
  [61, 90, '61–90'],
  [91, 180, '91–180'],
  [181, 365, '181–365'],
  [366, Infinity, 'Over a year'],
] as const;

/** Done movements in a period, newest first, with optional filters. */
export async function movesReport(orgId: string, f: { from: string; to: string; type?: string; warehouse?: string; q?: string }) {
  const parts = [sql`${records.data}->>'moveDate' >= ${f.from}`, sql`${records.data}->>'moveDate' <= ${f.to}`];
  if (f.type) parts.push(eqData('moveType', f.type));
  if (isId(f.warehouse)) parts.push(eqData('warehouse', f.warehouse));
  let moves = await doneMoves(orgId, sql.join(parts, sql` and `));
  const products = new Map((await rawRecords(orgId, 'Product', undefined, 20000)).map((p) => [p.id, p]));
  const q = str(f.q).toLowerCase();
  if (q) moves = moves.filter((m) => {
    const p = products.get(str(m.data.product));
    return [p?.name, p?.data.sku, p?.data.barcode, m.name, m.data.reference, m.data.batchNo].some((x) => str(x).toLowerCase().includes(q));
  });
  moves.sort((a, b) => str(b.data.moveDate).localeCompare(str(a.data.moveDate)) || b.name.localeCompare(a.name));
  let inQty = 0;
  let outQty = 0;
  let inValue = 0;
  let outValue = 0;
  const byType = new Map<string, { count: number; qty: number; value: number }>();
  for (const m of moves) {
    const s = sign(m.data.moveType);
    const value = num(m.data.quantity) * (num(m.data.valuationCost) || num(m.data.unitCost));
    if (s > 0) {
      inQty += num(m.data.quantity);
      inValue += value;
    } else {
      outQty += num(m.data.quantity);
      outValue += value;
    }
    const t = byType.get(str(m.data.moveType)) ?? { count: 0, qty: 0, value: 0 };
    t.count++;
    t.qty += num(m.data.quantity);
    t.value += value;
    byType.set(str(m.data.moveType), t);
  }
  return { moves, products, inQty, outQty, inValue: round2(inValue), outValue: round2(outValue), byType: [...byType.entries()].sort((a, b) => b[1].value - a[1].value) };
}

/** Stock value by product (its costing method) and by warehouse. */
export async function valuation(orgId: string) {
  const stock = await quants(orgId);
  const products = new Map((await rawRecords(orgId, 'Product', undefined, 20000)).map((p) => [p.id, p]));
  const byProduct = new Map<string, number>();
  const byWarehouse = new Map<string, { qty: number; value: number }>();
  for (const q of stock) {
    byProduct.set(q.product, (byProduct.get(q.product) ?? 0) + q.qty);
    const w = byWarehouse.get(q.warehouse) ?? { qty: 0, value: 0 };
    w.qty += q.qty;
    w.value += q.value;
    byWarehouse.set(q.warehouse, w);
  }
  const rows = [...byProduct.entries()]
    .map(([id, qty]) => {
      const p = products.get(id);
      return p ? { product: p, qty: Math.round(qty * 1000) / 1000, method: costingMethod(p), unitCost: num(p.data.averageCost), value: num(p.data.stockValue) } : null;
    })
    .filter((r): r is NonNullable<typeof r> => Boolean(r) && Math.abs(r!.qty) > 1e-9)
    .sort((a, b) => b.value - a.value);
  return { rows, total: round2(rows.reduce((s, r) => s + r.value, 0)), byWarehouse };
}

/** What is left of each receipt (oldest taken first), by age. */
export async function stockAging(orgId: string, warehouse?: string) {
  const today = isoDay();
  const moves = (await doneMoves(orgId, isId(warehouse) ? eqData('warehouse', warehouse) : undefined)).sort((a, b) => str(a.data.moveDate).localeCompare(str(b.data.moveDate)) || a.name.localeCompare(b.name));
  const layers = new Map<string, { q: number; c: number; day: string }[]>();
  for (const m of moves) {
    const pid = str(m.data.product);
    const list = layers.get(pid) ?? [];
    const q = num(m.data.quantity);
    // Transfers inside the company don't make stock younger.
    if (m.data.moveType === 'Transfer In' || m.data.moveType === 'Transfer Out') {
      if (isId(warehouse)) {
        if (m.data.moveType === 'Transfer In') list.push({ q, c: num(m.data.valuationCost) || num(m.data.unitCost), day: str(m.data.moveDate) });
        else take(list, q);
      }
      layers.set(pid, list);
      continue;
    }
    if (sign(m.data.moveType) > 0) list.push({ q, c: num(m.data.valuationCost) || num(m.data.unitCost), day: str(m.data.moveDate) });
    else take(list, q);
    layers.set(pid, list);
  }
  const products = new Map((await rawRecords(orgId, 'Product', undefined, 20000)).map((p) => [p.id, p]));
  const rows: { product: RawRecord; buckets: { qty: number; value: number }[]; qty: number; value: number; oldest: string }[] = [];
  const totals = AGE_BUCKETS.map(() => ({ qty: 0, value: 0 }));
  for (const [pid, list] of layers) {
    const p = products.get(pid);
    const left = list.filter((l) => l.q > 1e-9);
    if (!p || !left.length) continue;
    const buckets = AGE_BUCKETS.map(() => ({ qty: 0, value: 0 }));
    for (const l of left) {
      const age = daysBetween(l.day || today, today);
      const i = AGE_BUCKETS.findIndex(([a, b]) => age >= a && age <= b);
      const k = i < 0 ? 0 : i;
      buckets[k].qty += l.q;
      buckets[k].value += l.q * l.c;
      totals[k].qty += l.q;
      totals[k].value += l.q * l.c;
    }
    rows.push({ product: p, buckets, qty: left.reduce((s, l) => s + l.q, 0), value: left.reduce((s, l) => s + l.q * l.c, 0), oldest: left[0].day });
  }
  rows.sort((a, b) => a.oldest.localeCompare(b.oldest));
  return { rows, totals };
}

function take(list: { q: number }[], q: number) {
  let left = q;
  while (left > 1e-9 && list.length) {
    const t = Math.min(left, list[0].q);
    list[0].q -= t;
    left -= t;
    if (list[0].q <= 1e-9) list.shift();
  }
}

/** Scrap in a period: by reason, by product and by month. */
export async function scrapReport(orgId: string, from: string, to: string) {
  const moves = await doneMoves(orgId, sql`${eqData('moveType', 'Scrap')} and ${records.data}->>'moveDate' >= ${from} and ${records.data}->>'moveDate' <= ${to}`);
  const products = new Map((await rawRecords(orgId, 'Product', undefined, 20000)).map((p) => [p.id, p]));
  const group = (keyOf: (m: RawRecord) => string) => {
    const map = new Map<string, { count: number; qty: number; value: number }>();
    for (const m of moves) {
      const k = keyOf(m);
      const g = map.get(k) ?? { count: 0, qty: 0, value: 0 };
      g.count++;
      g.qty += num(m.data.quantity);
      g.value += num(m.data.quantity) * (num(m.data.valuationCost) || num(m.data.unitCost));
      map.set(k, g);
    }
    return [...map.entries()].map(([k, g]) => ({ key: k, ...g, value: round2(g.value) })).sort((a, b) => b.value - a.value);
  };
  return {
    total: round2(moves.reduce((s, m) => s + num(m.data.quantity) * (num(m.data.valuationCost) || num(m.data.unitCost)), 0)),
    count: moves.length,
    byReason: group((m) => str(m.data.scrapReason) || 'Not given'),
    byProduct: group((m) => products.get(str(m.data.product))?.name ?? 'Unknown'),
    byMonth: group((m) => str(m.data.moveDate).slice(0, 7)).sort((a, b) => a.key.localeCompare(b.key)),
  };
}

export interface TodoCounts {
  receipts: RawRecord[];
  lateReceipts: number;
  pickBatches: RawRecord[];
  returns: RawRecord[];
  counts: RawRecord[];
  expiring: { lot: RawRecord; qty: number; expiry: string }[];
  qualityPending: number;
  rentalsDue: RawRecord[];
  rentalsLate: number;
  negative: number;
}

/** The warehouse to-do: receipts, batches, returns, counts, expiring lots, checks and rentals. */
export async function todo(orgId: string): Promise<TodoCounts> {
  const today = isoDay();
  const soon = addDays(today, 30);
  const receipts = (await rawRecords(orgId, 'PurchaseOrder', undefined, 5000))
    .filter((p) => ['Sent', 'Confirmed', 'Partly Received'].includes(str(p.data.status)) && p.data.dropShip !== true)
    .sort((a, b) => str(a.data.arrivalDate || a.data.expectedDate).localeCompare(str(b.data.arrivalDate || b.data.expectedDate)));
  const lots = await rawRecords(orgId, 'StockLot', undefined, 20000);
  const expiring: TodoCounts['expiring'] = [];
  for (const lot of lots) {
    const e = str(lot.data.removalDate) || str(lot.data.expiryDate);
    if (!e || e > soon) continue;
    const qty = (await quants(orgId, { lot: lot.id })).reduce((s, q) => s + q.qty, 0);
    if (qty > 1e-9) expiring.push({ lot, qty, expiry: e });
  }
  expiring.sort((a, b) => a.expiry.localeCompare(b.expiry));
  const rentals = (await rawRecords(orgId, 'RentalOrder', undefined, 5000)).filter((r) => (r.data.status === 'Booked' && str(r.data.pickupDate) <= today) || (r.data.status === 'Picked Up' && str(r.data.returnDate) <= today));
  return {
    receipts,
    lateReceipts: receipts.filter((p) => str(p.data.arrivalDate || p.data.expectedDate) && str(p.data.arrivalDate || p.data.expectedDate) < today).length,
    pickBatches: (await rawRecords(orgId, 'PickBatch', undefined, 2000)).filter((b) => b.data.status === 'Draft' || b.data.status === 'In Progress'),
    returns: (await rawRecords(orgId, 'ReturnOrder', undefined, 2000)).filter((r) => ['Requested', 'Approved', 'Received'].includes(str(r.data.status))),
    counts: (await rawRecords(orgId, 'StockCount', undefined, 2000)).filter((c) => (c.data.status === 'Draft' && str(c.data.countDate) <= today) || c.data.status === 'In Progress'),
    expiring,
    qualityPending: (await rawRecords(orgId, 'QualityCheck', eqData('result', 'Pending'), 5000)).length,
    rentalsDue: rentals,
    rentalsLate: rentals.filter((r) => r.data.status === 'Picked Up' && str(r.data.returnDate) < today).length,
    negative: (await quants(orgId)).filter((q) => q.qty < -1e-9).length,
  };
}

export interface TraceStep {
  stage: string;
  object: string;
  id: string;
  name: string;
  date: string;
  detail: string;
}

/**
 * The chain a document belongs to: a quotation or sales order with its deliveries (and their lots),
 * invoices, payments and returns; a purchase order with its receipts, bills, landed costs and
 * returns.
 */
export async function traceDocument(orgId: string, object: string, id: string): Promise<TraceStep[]> {
  const steps: TraceStep[] = [];
  const add = (stage: string, r: RawRecord, objectApi: string, date: unknown, detail = '') => steps.push({ stage, object: objectApi, id: r.id, name: r.name, date: str(date), detail });
  const lotNames = async (ids: unknown[]) => {
    const out: string[] = [];
    for (const l of new Set(ids.filter(isId))) out.push((await rawRecord(orgId, 'StockLot', l))?.name ?? '');
    return out.filter(Boolean);
  };
  const moveLine = async (m: RawRecord) => {
    const p = await rawRecord(orgId, 'Product', m.data.product);
    const lots = await lotNames([m.data.lot]);
    return `${str(m.data.moveType)} ${num(m.data.quantity)} ${str(p?.data.unit)} ${p?.name ?? ''}${lots.length ? ` · lot ${lots.join(', ')}` : ''}`;
  };
  if (object === 'Quotation') {
    const q = await rawRecord(orgId, 'Quotation', id);
    if (!q) return steps;
    add('Quotation', q, 'Quotation', q.data.quoteDate, str(q.data.status));
    const so = (await rawRecord(orgId, 'SalesOrder', q.data.salesOrder)) ?? (await rawRecords(orgId, 'SalesOrder', eqData('quotation', id), 1))[0];
    if (so) steps.push(...(await traceDocument(orgId, 'SalesOrder', so.id)).filter((s) => s.object !== 'Quotation'));
    return steps;
  }
  if (object === 'SalesOrder') {
    const so = await rawRecord(orgId, 'SalesOrder', id);
    if (!so) return steps;
    for (const q of await rawRecords(orgId, 'Quotation', eqData('salesOrder', id), 5)) add('Quotation', q, 'Quotation', q.data.quoteDate, str(q.data.status));
    const fromQuote = await rawRecord(orgId, 'Quotation', so.data.quotation);
    if (fromQuote && !steps.some((s) => s.id === fromQuote.id)) add('Quotation', fromQuote, 'Quotation', fromQuote.data.quoteDate, str(fromQuote.data.status));
    add('Sales order', so, 'SalesOrder', so.data.orderDate, str(so.data.status));
    for (const p of await rawRecords(orgId, 'PurchaseOrder', eqData('salesOrder', id), 20)) add(p.data.dropShip === true ? 'Drop-ship purchase' : 'Bought for the order', p, 'PurchaseOrder', p.data.orderDate, str(p.data.status));
    for (const w of await rawRecords(orgId, 'WorkOrder', eqData('salesOrder', id), 20)) add('Made for the order', w, 'WorkOrder', w.data.plannedEnd, str(w.data.status));
    for (const m of (await doneMoves(orgId, eqData('salesOrder', id))).sort((a, b) => str(a.data.moveDate).localeCompare(str(b.data.moveDate)))) add(m.data.moveType === 'Customer Return' ? 'Returned' : 'Shipped', m, 'StockMove', m.data.moveDate, await moveLine(m));
    for (const pk of await rawRecords(orgId, 'StockPackage', eqData('salesOrder', id), 50)) add('Package', pk, 'StockPackage', '', `${str(pk.data.packageType)}${num(pk.data.weightKg) ? ` · ${num(pk.data.weightKg)} kg` : ''}`);
    for (const inv of await rawRecords(orgId, 'Invoice', eqData('salesOrder', id), 20)) {
      add('Invoice', inv, 'Invoice', inv.data.invoiceDate, str(inv.data.status));
      for (const pay of await rawRecords(orgId, 'Payment', eqData('invoice', inv.id), 20)) add('Payment', pay, 'Payment', pay.data.paymentDate, `${str(pay.data.mode)} · ${str(pay.data.status)}`);
    }
    for (const r of await rawRecords(orgId, 'ReturnOrder', eqData('salesOrder', id), 20)) add('Return', r, 'ReturnOrder', r.data.requestDate, `${str(r.data.reason)} · ${str(r.data.status)}`);
    return steps;
  }
  if (object === 'PurchaseOrder') {
    const po = await rawRecord(orgId, 'PurchaseOrder', id);
    if (!po) return steps;
    add('Purchase order', po, 'PurchaseOrder', po.data.orderDate, str(po.data.status));
    for (const m of (await doneMoves(orgId, eqData('purchaseOrder', id))).sort((a, b) => str(a.data.moveDate).localeCompare(str(b.data.moveDate)))) add(m.data.moveType === 'Return to Vendor' ? 'Returned to vendor' : 'Received', m, 'StockMove', m.data.moveDate, await moveLine(m));
    for (const qc of await rawRecords(orgId, 'QualityCheck', eqData('purchaseOrder', id), 20)) add('Quality check', qc, 'QualityCheck', qc.data.checkDate, str(qc.data.result));
    for (const lc of await rawRecords(orgId, 'LandedCost', eqData('purchaseOrder', id), 20)) add('Landed cost', lc, 'LandedCost', lc.data.costDate, `${str(lc.data.costType)} · ${str(lc.data.status)}`);
    for (const b of await rawRecords(orgId, 'VendorBill', eqData('purchaseOrder', id), 20)) add('Vendor bill', b, 'VendorBill', b.data.billDate, `${str(b.data.status)}${str(b.data.matchStatus) ? ` · match: ${str(b.data.matchStatus)}` : ''}`);
    for (const r of await rawRecords(orgId, 'ReturnOrder', eqData('purchaseOrder', id), 20)) add('Return', r, 'ReturnOrder', r.data.requestDate, str(r.data.status));
    return steps;
  }
  return steps;
}

/** Finds what a code is: a lot or serial number, or a document number. */
export async function findCode(orgId: string, code: string) {
  const c = code.trim();
  if (!c) return { lots: [] as RawRecord[], doc: null as { object: string; record: RawRecord } | null };
  const lots = await rawRecords(orgId, 'StockLot', sql`lower(${records.name}) = ${c.toLowerCase()}`, 10);
  for (const object of ['SalesOrder', 'PurchaseOrder', 'Quotation']) {
    const [r] = await rawRecords(orgId, object, sql`lower(${records.name}) = ${c.toLowerCase()}`, 1);
    if (r) return { lots, doc: { object, record: r } };
  }
  return { lots, doc: null };
}

