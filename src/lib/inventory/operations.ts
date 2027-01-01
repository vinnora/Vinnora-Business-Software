/**
 * Warehouse operations: stock counts (lines from the books, differences posted as adjustments,
 * recurring counts), returns (each line routed to restock, assessment, refurbishment, disposal or
 * the vendor), pick batches (orders grouped by carrier, customer or single product; a pick list in
 * walking order; validated as dispatches with backorders), packages (made on dispatch, split),
 * landed costs spread over a purchase order's receipts, and rentals going out and coming back.
 * Server-only.
 */
import type { Tasks } from '@/lib/ops/tasks';
import { sql } from 'drizzle-orm';
import { withLock } from '@/lib/db/lock';
import { isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { dispatchOrder, kitOf, unitInfo } from '@/lib/sales/fulfil';
import { OPEN_SO } from './replenish';
import { addDays, asEngine, clean, eqData, isStocked, quants, removalOrder, revalue, round3, round6, type Quant, type Values } from './stock';

type Result = { ok: true; message: string } | { ok: false; error: string };
const save = async (cu: CU, object: string, id: string | null, v: Values) => (await import('@/lib/data/records')).saveRecord(cu, object, id, v, { quiet: true, skipDuplicateCheck: true });

/* ------------------------------------------------------------------ */
/* Stock counts                                                        */
/* ------------------------------------------------------------------ */

/** Starts a count: one line per product, location and lot in its scope, with the book quantity. */
export async function startCount(cu: CU, countId: string): Promise<Result> {
  return withLock(`count:${cu.org.id}:${countId}`, () => startNow(cu, countId));
}

async function startNow(cu: CU, countId: string): Promise<Result> {
  const orgId = cu.org.id;
  const count = await rawRecord(orgId, 'StockCount', countId);
  if (!count) return { ok: false, error: 'Count not found' };
  if (count.data.status !== 'Draft') return { ok: false, error: 'This count has already started' };
  const scope = await quants(orgId, { warehouse: str(count.data.warehouse), location: isId(count.data.location) ? count.data.location : undefined });
  let n = 0;
  for (const q of scope) {
    if (Math.abs(q.qty) < 1e-9) continue;
    const product = await rawRecord(orgId, 'Product', q.product);
    if (!product || !isStocked(product)) continue;
    if (str(count.data.productCategory) && product.data.category !== count.data.productCategory) continue;
    await save(cu, 'StockCountLine', null, clean({ stockCount: countId, product: q.product, location: q.location, lot: q.lot, expectedQty: q.qty, unitCost: num(product.data.averageCost) || num(product.data.costPrice) || undefined }));
    n++;
  }
  await save(cu, 'StockCount', countId, { status: 'In Progress', countedBy: isId(count.data.countedBy) ? count.data.countedBy : cu.user.id });
  return { ok: true, message: `Counting ${n} item${n === 1 ? '' : 's'}` };
}

/** Saves counted quantities (blank leaves a line uncounted). */
export async function enterCounts(cu: CU, countId: string, counted: Record<string, number | null>): Promise<Result> {
  const orgId = cu.org.id;
  const lines = new Map((await rawRecords(orgId, 'StockCountLine', eqData('stockCount', countId), 5000)).map((l) => [l.id, l]));
  let n = 0;
  for (const [id, q] of Object.entries(counted)) {
    const l = lines.get(id);
    if (!l) continue;
    if (q === null) continue;
    if (num(l.data.countedQty) === q && l.data.countedQty !== undefined) continue;
    await save(cu, 'StockCountLine', id, { countedQty: q });
    n++;
  }
  return { ok: true, message: `${n} count${n === 1 ? '' : 's'} saved` };
}

const RECUR: Record<string, number> = { Weekly: 7, Monthly: 30, Quarterly: 91, Yearly: 365 };

/** A count marked Done: differences become adjustments; a recurring count sets its next date. */
export async function applyCount(cu: CU, countId: string) {
  const orgId = cu.org.id;
  const count = await rawRecord(orgId, 'StockCount', countId);
  if (!count) return;
  const day = str(count.data.countDate) || isoDay();
  for (const l of await rawRecords(orgId, 'StockCountLine', eqData('stockCount', countId), 5000)) {
    if (l.data.countedQty === undefined || l.data.countedQty === null || str(l.data.countedQty) === '') continue;
    const diff = round3(num(l.data.countedQty) - num(l.data.expectedQty));
    if (Math.abs(diff) < 1e-9) continue;
    const product = await rawRecord(orgId, 'Product', l.data.product);
    await asEngine({ skipAllocate: true }, () =>
      save(
        cu,
        'StockMove',
        null,
        clean({
          product: l.data.product,
          warehouse: count.data.warehouse,
          location: l.data.location,
          lot: l.data.lot,
          moveType: diff > 0 ? 'Adjustment (+)' : 'Adjustment (−)',
          quantity: Math.abs(diff),
          unit: product?.data.unit,
          unitCost: l.data.unitCost,
          moveDate: day,
          status: 'Done',
          reference: `Count ${count.name}`,
        }),
      ),
    );
  }
  const every = RECUR[str(count.data.recurrence)];
  if (every) await patchData(orgId, countId, { nextCountDate: addDays(day, every) });
}

/** Daily: recurring counts that are due get their next count. */
export async function recurringCounts(work: Tasks, cu: CU, today: string) {
  await work.each('counts', await rawRecords(cu.org.id, 'StockCount', eqData('status', 'Done'), 2000), async (c) => {
    const next = str(c.data.nextCountDate);
    if (!next || next > today || !RECUR[str(c.data.recurrence)]) return;
    await save(cu, 'StockCount', null, clean({ warehouse: c.data.warehouse, location: c.data.location, productCategory: c.data.productCategory, countDate: next, countedBy: c.data.countedBy, status: 'Draft', recurrence: c.data.recurrence, notes: `Repeats ${c.name}` }));
    await patchData(cu.org.id, c.id, { nextCountDate: null });
  });
}

/* ------------------------------------------------------------------ */
/* Returns                                                             */
/* ------------------------------------------------------------------ */

async function locationOfType(orgId: string, warehouse: string, type: string) {
  return (await rawRecords(orgId, 'StorageLocation', sql`${eqData('warehouse', warehouse)} and ${eqData('locationType', type)}`, 5)).find((l) => l.data.isActive !== false)?.id;
}

/** Defaults on a return line: its value from the order's price, else the product's cost. */
export async function returnLineDefaults(cu: CU, next: Values) {
  if (str(next.unitValue) || !isId(next.product)) return;
  const ret = await rawRecord(cu.org.id, 'ReturnOrder', next.returnOrder);
  if (isId(ret?.data.salesOrder)) {
    const [l] = await rawRecords(cu.org.id, 'SalesOrderLine', sql`${eqData('salesOrder', ret!.data.salesOrder as string)} and ${eqData('product', next.product)}`, 1);
    if (l) {
      const net = num(l.data.unitPrice) * (1 - num(l.data.discount) / 100);
      if (net > 0) return void (next.unitValue = round2(net));
    }
  }
  if (isId(ret?.data.purchaseOrder)) {
    const [l] = await rawRecords(cu.org.id, 'PurchaseOrderLine', sql`${eqData('purchaseOrder', ret!.data.purchaseOrder as string)} and ${eqData('product', next.product)}`, 1);
    if (l && num(l.data.unitPrice) > 0) return void (next.unitValue = round2(num(l.data.unitPrice) * (1 - num(l.data.discount) / 100)));
  }
  const p = await rawRecord(cu.org.id, 'Product', next.product);
  if (num(p?.data.costPrice) > 0) next.unitValue = num(p!.data.costPrice);
}

/** The warehouse a return goes through: its own, the order's, else the first one. */
export async function returnWarehouse(orgId: string, ret: Values) {
  const so = await rawRecord(orgId, 'SalesOrder', ret.salesOrder);
  return str(ret.warehouse) || str(so?.data.warehouse) || (await rawRecords(orgId, 'Warehouse', undefined, 1))[0]?.id;
}

/**
 * A return marked Received: each line comes back into stock along its route. Restock puts it away,
 * Assess holds it in the quality hold area with a quality check, Refurbish keeps it in the
 * refurbishment area with a to-do, Dispose scraps it, Return to Vendor sends it on to the vendor.
 */
export async function receiveReturn(cu: CU, returnId: string) {
  const orgId = cu.org.id;
  const ret = await rawRecord(orgId, 'ReturnOrder', returnId);
  if (!ret) return;
  if ((await rawRecords(orgId, 'StockMove', eqData('returnOrder', returnId), 1)).length) return;
  const warehouse = await returnWarehouse(orgId, ret.data);
  if (!isId(warehouse)) return;
  const day = isoDay();
  const toVendor = ret.data.returnType === 'Return to Vendor';
  for (const l of await rawRecords(orgId, 'ReturnLine', eqData('returnOrder', returnId), 500)) {
    const product = await rawRecord(orgId, 'Product', l.data.product);
    if (!product || !isStocked(product)) continue;
    const qty = num(l.data.quantity);
    if (qty <= 0) continue;
    const base = { product: product.id, warehouse, quantity: qty, unit: product.data.unit, lot: l.data.lot, moveDate: day, status: 'Done', returnOrder: returnId, reference: ret.name };
    if (toVendor) {
      await save(cu, 'StockMove', null, clean({ ...base, moveType: 'Return to Vendor', purchaseOrder: ret.data.purchaseOrder, reference: undefined }));
      continue;
    }
    const route = str(l.data.route) || str(ret.data.route) || 'Restock';
    const area =
      route.startsWith('Assess') ? await locationOfType(orgId, warehouse, 'Quality Hold') : route === 'Refurbish' ? await locationOfType(orgId, warehouse, 'Refurbishment') : route.startsWith('Dispose') ? await locationOfType(orgId, warehouse, 'Scrap Area') : undefined;
    await save(cu, 'StockMove', null, clean({ ...base, moveType: 'Customer Return', location: area, salesOrder: ret.data.salesOrder }));
    if (route.startsWith('Dispose')) {
      await save(cu, 'StockMove', null, clean({ ...base, moveType: 'Scrap', location: area, scrapReason: 'Customer Return – Disposed' }));
    } else if (route === 'Return to Vendor') {
      await save(cu, 'StockMove', null, clean({ ...base, moveType: 'Return to Vendor', location: area }));
    } else if (route.startsWith('Assess')) {
      await save(cu, 'QualityCheck', null, clean({ checkType: 'Incoming (Goods Receipt)', product: product.id, checkDate: day, result: 'Pending', returnOrder: returnId, lot: l.data.lot, measurements: `Returned (${str(ret.data.reason) || 'no reason given'}), condition: ${str(l.data.condition) || 'unknown'}` }));
    } else if (route === 'Refurbish') {
      await save(cu, 'FollowUp', null, { name: `Refurbish ${qty} × ${product.name} (${ret.name})`.slice(0, 255), type: 'To-do', status: 'Open', priority: 'Normal', dueDate: addDays(day, 3), relatedObject: 'ReturnOrder', relatedId: returnId, ownerId: ret.ownerId ?? undefined });
    }
  }
  await patchData(orgId, returnId, { receivedDate: str(ret.data.receivedDate) || day, warehouse });
}

/** A credit note for a received customer return, at the value of its goods (GST at the products' rates). */
export async function returnCreditNote(cu: CU, returnId: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  return withLock(`return-credit:${cu.org.id}:${returnId}`, () => creditNow(cu, returnId));
}

async function creditNow(cu: CU, returnId: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const orgId = cu.org.id;
  const ret = await rawRecord(orgId, 'ReturnOrder', returnId);
  if (!ret) return { ok: false, error: 'Return not found' };
  if (isId(ret.data.creditNote)) return { ok: true, id: ret.data.creditNote };
  if (ret.data.returnType !== 'Customer Return' || !isId(ret.data.customer)) return { ok: false, error: 'Only a customer return with a customer gets a credit note' };
  let taxable = 0;
  let gst = 0;
  for (const l of await rawRecords(orgId, 'ReturnLine', eqData('returnOrder', returnId), 500)) {
    const v = num(l.data.quantity) * num(l.data.unitValue);
    const p = await rawRecord(orgId, 'Product', l.data.product);
    taxable += v;
    gst += (v * num(p?.data.gstRate)) / 100;
  }
  if (taxable <= 0) return { ok: false, error: 'The return has no value to credit; enter the unit values on its lines' };
  const { id } = await (
    await import('@/lib/data/records')
  ).saveRecord(cu, 'CreditNote', null, clean({ noteType: 'Customer Credit Note', customer: ret.data.customer, invoice: ret.data.invoice, noteDate: isoDay(), reason: 'Sales Return', status: 'Draft', taxableAmount: round2(taxable), gstAmount: round2(gst) }), { skipDuplicateCheck: true });
  await patchData(orgId, returnId, { creditNote: id });
  return { ok: true, id };
}

/* ------------------------------------------------------------------ */
/* Pick batches                                                        */
/* ------------------------------------------------------------------ */

async function goodsLeft(orgId: string, order: RawRecord) {
  const out: { line: RawRecord; product: RawRecord; left: number; per: number; kit: boolean }[] = [];
  for (const l of (await rawRecords(orgId, 'SalesOrderLine', eqData('salesOrder', order.id), 500)).sort((a, b) => a.name.localeCompare(b.name))) {
    const product = await rawRecord(orgId, 'Product', l.data.product);
    if (!product || !isStocked(product)) continue;
    const left = round3(num(l.data.quantity) - num(l.data.dispatchedQty));
    if (left <= 0) continue;
    const { per } = await unitInfo(orgId, product, l.data.unit);
    out.push({ line: l, product, left, per, kit: Boolean(await kitOf(orgId, product.id)) });
  }
  return out;
}

/** Groups open orders waiting to ship from a warehouse into draft pick batches. */
export async function makePickBatches(cu: CU, input: { warehouse: string; groupBy: string; method: string; maxOrders: number; maxWeightKg: number; reservedOnly: boolean }): Promise<Result> {
  const orgId = cu.org.id;
  const wh = await rawRecord(orgId, 'Warehouse', input.warehouse);
  if (!wh) return { ok: false, error: 'Choose a warehouse' };
  const batches = new Map((await rawRecords(orgId, 'PickBatch', undefined, 5000)).map((b) => [b.id, b]));
  const orders = (await rawRecords(orgId, 'SalesOrder', undefined, 5000))
    .filter((o) => OPEN_SO.includes(str(o.data.status)) && (!isId(o.data.warehouse) || o.data.warehouse === wh.id))
    .filter((o) => !isId(o.data.pickBatch) || ['Done', 'Cancelled'].includes(str(batches.get(o.data.pickBatch as string)?.data.status)))
    .filter((o) => !input.reservedOnly || o.data.reserved === true)
    .sort((a, b) => str(a.data.expectedDelivery || a.data.orderDate).localeCompare(str(b.data.expectedDelivery || b.data.orderDate)));
  const groups = new Map<string, { order: RawRecord; kg: number }[]>();
  for (const o of orders) {
    const goods = await goodsLeft(orgId, o);
    if (!goods.length) continue;
    let k = '';
    if (input.groupBy === 'Carrier') k = str(o.data.deliveryMethod);
    else if (input.groupBy === 'Customer') k = str(o.data.customer);
    else if (input.groupBy === 'Single-product Orders') k = goods.length === 1 ? `single|${goods[0].product.id}` : 'mixed';
    const kg = goods.reduce((s, g) => s + g.left * g.per * num(g.product.data.weightKg), 0);
    const list = groups.get(k) ?? [];
    list.push({ order: o, kg });
    groups.set(k, list);
  }
  const maxOrders = Math.max(1, Math.round(input.maxOrders) || 20);
  let made = 0;
  let placed = 0;
  for (const [k, list] of groups) {
    let chunk: typeof list = [];
    let kg = 0;
    const flush = async () => {
      if (!chunk.length) return;
      const { id } = await save(cu, 'PickBatch', null, clean({ warehouse: wh.id, pickingMethod: input.method, groupBy: input.groupBy, deliveryMethod: input.groupBy === 'Carrier' && isId(k) ? k : undefined, maxOrders, maxWeightKg: input.maxWeightKg || undefined, scheduledDate: isoDay(), status: 'Draft' }));
      for (const c of chunk) await patchData(orgId, c.order.id, { pickBatch: id });
      made++;
      placed += chunk.length;
      chunk = [];
      kg = 0;
    };
    for (const c of list) {
      if (chunk.length >= maxOrders || (input.maxWeightKg > 0 && chunk.length && kg + c.kg > input.maxWeightKg)) await flush();
      chunk.push(c);
      kg += c.kg;
    }
    await flush();
  }
  return made ? { ok: true, message: `${made} pick batch${made === 1 ? '' : 'es'} with ${placed} order${placed === 1 ? '' : 's'}` } : { ok: false, error: 'No orders are waiting to be picked from this warehouse' };
}

export interface PickLine {
  product: RawRecord;
  qty: number;
  from: { location: string; locationName: string; lot: string; lotName: string; qty: number; sequence: number }[];
  short: number;
  orders: { order: string; name: string; qty: number }[];
}

/** The pick list of a batch: each product once, with where to take it from in walking order, and which orders it is for. */
export async function pickList(orgId: string, batchId: string): Promise<{ batch: RawRecord; lines: PickLine[]; orders: RawRecord[] } | null> {
  const batch = await rawRecord(orgId, 'PickBatch', batchId);
  if (!batch) return null;
  const orders = (await rawRecords(orgId, 'SalesOrder', eqData('pickBatch', batchId), 500)).sort((a, b) => a.name.localeCompare(b.name));
  const need = new Map<string, { product: RawRecord; qty: number; orders: PickLine['orders'] }>();
  for (const o of orders) {
    for (const g of await goodsLeft(orgId, o)) {
      for (const part of (await kitOf(orgId, g.product.id)) ?? [{ component: g.product.id, perKit: 1 }]) {
        const comp = part.component === g.product.id ? g.product : await rawRecord(orgId, 'Product', part.component);
        if (!comp) continue;
        const q = round3(g.left * g.per * part.perKit);
        const n = need.get(comp.id) ?? { product: comp, qty: 0, orders: [] };
        n.qty = round3(n.qty + q);
        n.orders.push({ order: o.id, name: o.name, qty: q });
        need.set(comp.id, n);
      }
    }
  }
  const lines: PickLine[] = [];
  const names = new Map<string, { name: string; seq: number }>();
  const nameOf = async (object: string, id: string) => {
    if (!id) return { name: '', seq: 9999 };
    if (!names.has(id)) {
      const r = await rawRecord(orgId, object, id);
      names.set(id, { name: r?.name ?? '', seq: num(r?.data.sequence) || 9999 });
    }
    return names.get(id)!;
  };
  for (const n of need.values()) {
    const available = (await quants(orgId, { product: n.product.id, warehouse: str(batch.data.warehouse) })).filter((q) => q.qty > 1e-9);
    const order = await removalOrder(orgId, n.product, available);
    let left = n.qty;
    const from: PickLine['from'] = [];
    for (const q of order as Quant[]) {
      if (left <= 1e-9) break;
      const take = round3(Math.min(left, q.qty));
      const loc = await nameOf('StorageLocation', q.location);
      from.push({ location: q.location, locationName: loc.name, lot: q.lot, lotName: (await nameOf('StockLot', q.lot)).name, qty: take, sequence: loc.seq });
      left = round3(left - take);
    }
    lines.push({ product: n.product, qty: n.qty, from, short: Math.max(0, left), orders: n.orders });
  }
  lines.sort((a, b) => (a.from[0]?.sequence ?? 9999) - (b.from[0]?.sequence ?? 9999) || (a.from[0]?.locationName ?? '').localeCompare(b.from[0]?.locationName ?? '') || a.product.name.localeCompare(b.product.name));
  return { batch, lines, orders };
}

/**
 * Validates a batch: each order is dispatched with what the stock covers, in order; what is short
 * stays on the order as a backorder. The batch is Done.
 */
export async function validateBatch(cu: CU, batchId: string): Promise<Result> {
  return withLock(`batch:${cu.org.id}:${batchId}`, () => validateNow(cu, batchId));
}

async function validateNow(cu: CU, batchId: string): Promise<Result> {
  const orgId = cu.org.id;
  const batch = await rawRecord(orgId, 'PickBatch', batchId);
  if (!batch) return { ok: false, error: 'Batch not found' };
  if (batch.data.status === 'Done' || batch.data.status === 'Cancelled') return { ok: false, error: `This batch is ${str(batch.data.status).toLowerCase()}` };
  const warehouse = str(batch.data.warehouse);
  const free = new Map<string, number>();
  for (const q of await quants(orgId, { warehouse })) free.set(q.product, (free.get(q.product) ?? 0) + q.qty);
  let shipped = 0;
  let backorders = 0;
  for (const o of (await rawRecords(orgId, 'SalesOrder', eqData('pickBatch', batchId), 500)).sort((a, b) => a.name.localeCompare(b.name))) {
    const quantities: Record<string, number> = {};
    let short = false;
    for (const g of await goodsLeft(orgId, o)) {
      const parts = (await kitOf(orgId, g.product.id)) ?? [{ component: g.product.id, perKit: 1 }];
      // Whole line units the stock covers (for kits: every component).
      let can = g.left;
      for (const p of parts) can = Math.min(can, Math.floor(((free.get(p.component) ?? 0) / (g.per * p.perKit)) * 1000 + 1e-6) / 1000);
      can = Math.max(0, g.kit ? Math.floor(can) : can);
      if (can + 1e-9 < g.left) short = true;
      if (can <= 0) continue;
      quantities[g.line.id] = can;
      for (const p of parts) free.set(p.component, (free.get(p.component) ?? 0) - can * g.per * p.perKit);
    }
    if (short) backorders++;
    if (!Object.keys(quantities).length) continue;
    const r = await dispatchOrder(cu, o.id, { warehouse, quantities, pickBatch: batchId });
    if (r.ok) shipped++;
  }
  await save(cu, 'PickBatch', batchId, { status: 'Done' });
  return { ok: true, message: `${shipped} order${shipped === 1 ? '' : 's'} dispatched${backorders ? `; ${backorders} left as backorders` : ''}` };
}

/* ------------------------------------------------------------------ */
/* Packages                                                            */
/* ------------------------------------------------------------------ */

/** Packages for a dispatch: `count` packages, the movements shared out between them. */
export async function packDispatch(cu: CU, orderId: string, moveIds: string[], count: number, warehouse: string) {
  if (count <= 0 || !moveIds.length) return;
  const orgId = cu.org.id;
  const ids: string[] = [];
  for (let i = 0; i < Math.min(count, 200); i++) ids.push((await save(cu, 'StockPackage', null, { packageType: 'Box', salesOrder: orderId, warehouse, status: 'Packed' })).id);
  // Every movement of the dispatch, with the pieces the removal strategy split off.
  const all = await rawRecords(orgId, 'StockMove', sql`${eqData('salesOrder', orderId)} and ${eqData('status', 'Done')}`, 5000);
  const mine = all.filter((m) => moveIds.includes(m.id) || (!isId(m.data.package) && m.data.moveType === 'Delivery' && moveIds.some((id) => all.find((x) => x.id === id)?.data.reference === m.data.reference)));
  // Fill the packages evenly; a movement that does not fit the rest of a package is split across two.
  const total = mine.reduce((s, m) => s + num(m.data.quantity), 0);
  const whole = mine.every((m) => Number.isInteger(num(m.data.quantity)));
  const share = whole ? Math.ceil(total / ids.length) : total / ids.length;
  let kg = new Array(ids.length).fill(0);
  let p = 0;
  let room = share;
  for (const m of mine) {
    const weight = num((await rawRecord(orgId, 'Product', m.data.product))?.data.weightKg);
    const parts: { pkg: number; q: number }[] = [];
    let left = num(m.data.quantity);
    while (left > 1e-9) {
      if (room <= 1e-9 && p < ids.length - 1) {
        p++;
        room = share;
      }
      const q = p === ids.length - 1 ? left : round3(Math.min(left, room));
      parts.push({ pkg: p, q });
      left = round3(left - q);
      room = round3(room - q);
    }
    for (const [i, part] of parts.entries()) {
      kg[part.pkg] += part.q * weight;
      if (i === 0) {
        await patchData(orgId, m.id, parts.length > 1 ? { package: ids[part.pkg], quantity: part.q } : { package: ids[part.pkg] });
        continue;
      }
      const copy: Values = { ...m.data, quantity: part.q, package: ids[part.pkg], splitFrom: m.id };
      delete copy.pairedMove;
      await asEngine({ skipAllocate: true, skipPost: true }, () => save(cu, 'StockMove', null, clean(copy)));
    }
  }
  kg = kg.map((k) => Math.round(k * 1000) / 1000);
  for (let i = 0; i < ids.length; i++) if (kg[i] > 0) await patchData(orgId, ids[i], { weightKg: kg[i] });
}

/**
 * Splits a package: the quantities given (per movement inside it) go into a new package. Part of a
 * movement is split off as its own movement; the stock and its valuation entry stay as they were.
 */
export async function splitPackage(cu: CU, packageId: string, take: Record<string, number>): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  return withLock(`package:${cu.org.id}:${packageId}`, () => splitNow(cu, packageId, take));
}

async function splitNow(cu: CU, packageId: string, take: Record<string, number>): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const orgId = cu.org.id;
  const pkg = await rawRecord(orgId, 'StockPackage', packageId);
  if (!pkg) return { ok: false, error: 'Package not found' };
  const moves = new Map((await rawRecords(orgId, 'StockMove', eqData('package', packageId), 1000)).map((m) => [m.id, m]));
  const picked = Object.entries(take).filter(([id, q]) => moves.has(id) && q > 0);
  if (!picked.length) return { ok: false, error: 'Enter what goes into the new package' };
  for (const [id, q] of picked) if (q > num(moves.get(id)!.data.quantity) + 1e-9) return { ok: false, error: `Only ${num(moves.get(id)!.data.quantity)} of ${moves.get(id)!.name} is in the package` };
  const { id: newId } = await save(cu, 'StockPackage', null, clean({ packageType: pkg.data.packageType, warehouse: pkg.data.warehouse, location: pkg.data.location, salesOrder: pkg.data.salesOrder, purchaseOrder: pkg.data.purchaseOrder, status: pkg.data.status, splitFrom: packageId }));
  for (const [id, q] of picked) {
    const m = moves.get(id)!;
    const all = num(m.data.quantity);
    if (q >= all - 1e-9) {
      await patchData(orgId, id, { package: newId });
      continue;
    }
    await patchData(orgId, id, { quantity: round3(all - q) });
    const copy: Values = { ...m.data, quantity: round3(q), package: newId, splitFrom: id };
    delete copy.pairedMove;
    await asEngine({ skipAllocate: true, skipPost: true }, () => save(cu, 'StockMove', null, clean(copy)));
  }
  return { ok: true, id: newId };
}

/* ------------------------------------------------------------------ */
/* Landed costs                                                        */
/* ------------------------------------------------------------------ */

/**
 * Spreads every applied landed cost of a purchase order over its Done goods receipts (by value,
 * quantity, weight, volume or equally) as a landed cost per unit, and values the products again. With
 * perpetual valuation, that moves the cost from purchases into stock, and into cost of goods sold for
 * what has already been delivered.
 */
export async function applyLandedCosts(cu: CU, poId: string) {
  const orgId = cu.org.id;
  const receipts = await rawRecords(orgId, 'StockMove', sql`${eqData('purchaseOrder', poId)} and ${eqData('status', 'Done')} and ${eqData('moveType', 'Goods Receipt')}`, 5000);
  const costs = (await rawRecords(orgId, 'LandedCost', eqData('purchaseOrder', poId), 200)).filter((c) => c.data.status === 'Applied');
  const products = new Map<string, RawRecord | null>();
  for (const m of receipts) if (!products.has(str(m.data.product))) products.set(str(m.data.product), await rawRecord(orgId, 'Product', m.data.product));
  const perUnit = new Map<string, number>(receipts.map((m) => [m.id, 0]));
  for (const c of costs) {
    const by = str(c.data.splitBy) || 'Value';
    const weight = (m: RawRecord) => {
      const p = products.get(str(m.data.product));
      const q = num(m.data.quantity);
      return by === 'Quantity' ? q : by === 'Weight' ? q * num(p?.data.weightKg) : by === 'Volume' ? q * num(p?.data.volumeCbm) : by === 'Equally' ? 1 : q * num(m.data.unitCost);
    };
    const total = receipts.reduce((s, m) => s + weight(m), 0);
    const lines: string[] = [];
    for (const m of receipts) {
      const share = total > 0 ? (num(c.data.amount) * weight(m)) / total : 0;
      if (num(m.data.quantity) > 0) perUnit.set(m.id, (perUnit.get(m.id) ?? 0) + share / num(m.data.quantity));
      lines.push(`${m.name} (${products.get(str(m.data.product))?.name ?? ''}): ₹${round2(share)}`);
    }
    await patchData(orgId, c.id, { allocation: total > 0 ? `Split by ${by.toLowerCase()}:\n${lines.join('\n')}` : `Nothing to split by ${by.toLowerCase()}: the receipts have no ${by.toLowerCase()}.` });
  }
  for (const m of receipts) {
    const v = round6(perUnit.get(m.id) ?? 0);
    if (num(m.data.landedUnitCost) !== v) await patchData(orgId, m.id, { landedUnitCost: v || null });
  }
  for (const id of products.keys()) await revalue(cu, id);
}

/* ------------------------------------------------------------------ */
/* Rentals                                                             */
/* ------------------------------------------------------------------ */

/** A rental picked up goes out of stock; returned, it comes back. */
export async function rentalMoved(cu: CU, id: string, saved: Values, before: Values | null) {
  const status = str(saved.status);
  if (status === str(before?.status)) return;
  const orgId = cu.org.id;
  const existing = await rawRecords(orgId, 'StockMove', eqData('rental', id), 50);
  const base = { product: saved.product, warehouse: saved.warehouse, quantity: saved.quantity, lot: saved.lot, moveDate: isoDay(), status: 'Done', rental: id, reference: str(saved.name) || undefined };
  if (status === 'Picked Up' && !existing.some((m) => m.data.moveType === 'Delivery')) await save(cu, 'StockMove', null, clean({ ...base, moveType: 'Delivery' }));
  if (status === 'Returned' && existing.some((m) => m.data.moveType === 'Delivery') && !existing.some((m) => m.data.moveType === 'Customer Return')) {
    await save(cu, 'StockMove', null, clean({ ...base, moveType: 'Customer Return' }));
    await patchData(orgId, id, { returnedOn: isoDay() });
  }
}

