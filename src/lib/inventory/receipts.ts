/**
 * Buying side of stock: receiving a purchase order (in the unit it was bought in, converted to the
 * unit stock is kept in), the received quantity on each order line and the order's status, the
 * vendor and price for a product (vendor price list, blanket order, cost), draft purchase orders for
 * replenishment, make-to-order and drop-ship, and blanket order call-offs. Server-only.
 */
import { sql } from 'drizzle-orm';
import { withLock } from '@/lib/db/lock';
import { isId, isoDay, num, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { kitOf, unitInfo } from '@/lib/sales/fulfil';
import { addDays, clean, eqData, isStocked, onHand, round3, round6, withStock, type Values } from './stock';

const RECEIVABLE = ['Sent', 'Confirmed', 'Partly Received', 'Received'];
const OPEN_PO = ['Draft', 'Awaiting Approval', 'Sent', 'Confirmed', 'Partly Received'];

const poLines = async (orgId: string, poId: string) => (await rawRecords(orgId, 'PurchaseOrderLine', eqData('purchaseOrder', poId), 1000)).sort((a, b) => a.name.localeCompare(b.name));

/**
 * Received quantity of each order line, in the line's unit, from Done goods receipts (less returns
 * to the vendor). Receipts made by Receive carry the line number; others count for lines of the
 * same product. The order moves to Partly Received or Received.
 */
export async function recountReceived(cu: CU, poId: string) {
  const orgId = cu.org.id;
  const po = await rawRecord(orgId, 'PurchaseOrder', poId);
  if (!po) return;
  const lines = await poLines(orgId, poId);
  const moves = (await rawRecords(orgId, 'StockMove', sql`${eqData('purchaseOrder', poId)} and ${eqData('status', 'Done')}`, 5000)).filter(
    (m) => m.data.moveType === 'Goods Receipt' || m.data.moveType === 'Return to Vendor',
  );
  const names = new Set(lines.map((l) => l.name));
  const tagged = new Map<string, number>();
  const pool = new Map<string, number>();
  for (const m of moves) {
    const q = (m.data.moveType === 'Return to Vendor' ? -1 : 1) * num(m.data.quantity);
    const ref = str(m.data.reference);
    if (names.has(ref)) tagged.set(ref, (tagged.get(ref) ?? 0) + q);
    else pool.set(str(m.data.product), (pool.get(str(m.data.product)) ?? 0) + q);
  }
  let all = lines.length > 0;
  let some = false;
  for (const l of lines) {
    const product = await rawRecord(orgId, 'Product', l.data.product);
    if (!product) continue;
    const { per } = await unitInfo(orgId, product, l.data.unit);
    let base = tagged.get(l.name) ?? 0;
    const free = Math.max(0, pool.get(product.id) ?? 0);
    const take = Math.min(free, Math.max(0, num(l.data.quantity) * per - base));
    if (take > 0) pool.set(product.id, free - take);
    base += take;
    const got = round3(Math.max(0, base) / per);
    if (num(l.data.receivedQty) !== got) await patchData(orgId, l.id, { receivedQty: got });
    if (!isStocked(product) && !(po.data.dropShip === true && product.data.dropShip === true)) continue;
    if (got > 0) some = true;
    if (got + 1e-9 < num(l.data.quantity)) all = false;
  }
  const status = all && some ? 'Received' : some ? 'Partly Received' : null;
  if (status && status !== po.data.status && RECEIVABLE.includes(str(po.data.status))) {
    const { isRefusal, saveRecord } = await import('@/lib/data/records');
    try {
      await saveRecord(cu, 'PurchaseOrder', poId, { status });
    } catch (e) {
      if (!isRefusal(e)) throw e;
      await patchData(orgId, poId, { status });
    }
  }
}

export interface ReceiveInput {
  warehouse: string;
  quantities: Record<string, number>;
  lots?: Record<string, string>;
  location?: string;
}

/** Lines of a purchase order with what is left to receive, in the line's unit. */
export async function receivableLines(orgId: string, poId: string) {
  const out: { id: string; name: string; product: string; unit: string; left: number; per: number; baseUnit: string; tracking: string }[] = [];
  const dropShip = (await rawRecord(orgId, 'PurchaseOrder', poId))?.data.dropShip === true;
  for (const l of await poLines(orgId, poId)) {
    const product = await rawRecord(orgId, 'Product', l.data.product);
    // A drop-ship order is received (and passed straight on) even for products never kept in stock.
    if (!product || (!isStocked(product) && !(dropShip && product.data.dropShip === true))) continue;
    const left = round3(num(l.data.quantity) - num(l.data.receivedQty));
    if (left <= 0) continue;
    const { per } = await unitInfo(orgId, product, l.data.unit);
    out.push({ id: l.id, name: product.name, product: product.id, unit: str(l.data.unit) || str(product.data.unit), left, per, baseUnit: str(product.data.unit), tracking: str(product.data.tracking) || 'Quantity Only' });
  }
  return out;
}

/**
 * Receives what was entered for each line into a warehouse: one Done goods receipt per line, in the
 * product's stock unit (a line bought in tonnes comes in as kilos), at the line's net price per
 * stock unit. A drop-ship order is delivered straight on to its sales order's customer. All of the lines
 * come in, or none.
 */
export async function receivePurchaseOrder(cu: CU, poId: string, input: ReceiveInput): Promise<{ ok: true; moves: number } | { ok: false; error: string }> {
  // One at a time, so the same line is never received twice.
  return withLock(`receive:${cu.org.id}:${poId}`, async () => {
    const products = (await poLines(cu.org.id, poId)).filter((l) => num(input.quantities[l.id]) > 0).map((l) => l.data.product);
    return withStock(cu.org.id, products, () => receiveNow(cu, poId, input));
  });
}

async function receiveNow(cu: CU, poId: string, input: ReceiveInput): Promise<{ ok: true; moves: number } | { ok: false; error: string }> {
  const orgId = cu.org.id;
  const po = await rawRecord(orgId, 'PurchaseOrder', poId);
  if (!po) return { ok: false, error: 'Purchase order not found' };
  if (!RECEIVABLE.includes(str(po.data.status)) || po.data.status === 'Received') return { ok: false, error: `A ${str(po.data.status).toLowerCase() || 'draft'} order can't be received; send or confirm it first` };
  const warehouse = await rawRecord(orgId, 'Warehouse', input.warehouse);
  if (!warehouse) return { ok: false, error: 'Choose the warehouse it comes into' };
  const lines = await receivableLines(orgId, poId);
  const picked = lines.map((l) => ({ l, q: num(input.quantities[l.id]) })).filter((x) => x.q > 0);
  if (!picked.length) return { ok: false, error: 'Enter a quantity received on at least one line' };
  const { saveRecord } = await import('@/lib/data/records');
  const day = isoDay();
  let made = 0;
  for (const { l, q } of picked) {
    if (q > l.left * 1.1 + 1e-9) return { ok: false, error: `Only ${l.left} ${l.unit} left to receive of ${l.name} (10% over is allowed)` };
  }
  for (const { l, q } of picked) {
    const line = (await rawRecord(orgId, 'PurchaseOrderLine', l.id))!;
    const net = num(line.data.unitPrice) * (1 - num(line.data.discount) / 100);
    await saveRecord(
      cu,
      'StockMove',
      null,
      clean({
        product: l.product,
        warehouse: warehouse.id,
        location: isId(input.location) ? input.location : undefined,
        moveType: 'Goods Receipt',
        quantity: round3(q * l.per),
        unit: l.baseUnit || undefined,
        unitCost: net > 0 ? round6(net / l.per) : undefined,
        moveDate: day,
        status: 'Done',
        purchaseOrder: poId,
        batchNo: str(input.lots?.[l.id]).slice(0, 4000) || undefined,
        reference: line.name,
      }),
      { skipDuplicateCheck: true },
    );
    made++;
    if (po.data.dropShip === true && isId(po.data.salesOrder)) {
      const soLines = await rawRecords(orgId, 'SalesOrderLine', eqData('salesOrder', po.data.salesOrder), 500);
      const soLine = soLines.find((s) => s.data.product === l.product);
      await saveRecord(
        cu,
        'StockMove',
        null,
        clean({ product: l.product, warehouse: warehouse.id, moveType: 'Delivery', quantity: round3(q * l.per), unit: l.baseUnit || undefined, moveDate: day, status: 'Done', salesOrder: po.data.salesOrder, reference: soLine?.name ?? `Drop-ship ${po.name}` }),
        { skipDuplicateCheck: true },
      );
      made++;
    }
  }
  if (!isId(po.data.deliverTo)) await patchData(orgId, poId, { deliverTo: warehouse.id });
  return { ok: true, moves: made };
}

/* ------------------------------------------------------------------ */
/* Vendors and prices                                                  */
/* ------------------------------------------------------------------ */

const valid = (r: RawRecord, day: string) => r.data.isActive !== false && (!str(r.data.validFrom) || str(r.data.validFrom) <= day) && (!str(r.data.validTo) || str(r.data.validTo) >= day);

/** The vendor to buy a product from and the price and lead time: the given vendor, the product's main vendor, else the cheapest vendor price. */
export async function vendorFor(orgId: string, product: RawRecord, qty: number, preferred?: unknown): Promise<{ vendor: string; price: number; leadDays: number } | null> {
  const day = isoDay();
  const prices = (await rawRecords(orgId, 'VendorPrice', eqData('product', product.id), 500)).filter((p) => valid(p, day) && num(p.data.minQty) <= qty + 1e-9);
  const best = (vendor?: string) =>
    prices
      .filter((p) => !vendor || p.data.vendor === vendor)
      .sort((a, b) => (num(a.data.priority) || 1e9) - (num(b.data.priority) || 1e9) || num(a.data.price) - num(b.data.price) || num(b.data.minQty) - num(a.data.minQty))[0];
  const vendor = isId(preferred) ? preferred : isId(product.data.mainVendor) ? product.data.mainVendor : str(best()?.data.vendor);
  if (!isId(vendor)) return null;
  const vp = best(vendor);
  const v = await rawRecord(orgId, 'Vendor', vendor);
  const blanket = await blanketPrice(orgId, vendor, product.id);
  return {
    vendor,
    price: vp ? num(vp.data.price) : blanket ?? num(product.data.costPrice),
    leadDays: num(vp?.data.leadDays) || num(product.data.leadTimeDays) || num(v?.data.leadTimeDays),
  };
}

/** The agreed price of an active blanket order with this vendor for the product, if any. */
export async function blanketPrice(orgId: string, vendor: string, productId: string, blanketId?: unknown): Promise<number | null> {
  const day = isoDay();
  const orders = isId(blanketId)
    ? [await rawRecord(orgId, 'BlanketOrder', blanketId)].filter((b): b is RawRecord => Boolean(b))
    : (await rawRecords(orgId, 'BlanketOrder', eqData('vendor', vendor), 100)).filter((b) => b.data.status === 'Active' && str(b.data.startDate) <= day && (!str(b.data.endDate) || str(b.data.endDate) >= day));
  for (const b of orders) {
    const [line] = await rawRecords(orgId, 'BlanketOrderLine', sql`${eqData('blanketOrder', b.id)} and ${eqData('product', productId)}`, 1);
    if (line) return num(line.data.unitPrice);
  }
  return null;
}

/** Ordered quantity on each blanket order line, from the purchase orders that call it off. */
export async function recountBlanket(orgId: string, blanketId: unknown) {
  if (!isId(blanketId)) return;
  const pos = (await rawRecords(orgId, 'PurchaseOrder', eqData('blanketOrder', blanketId), 1000)).filter((p) => p.data.status !== 'Cancelled' && p.data.status !== 'Draft');
  const ordered = new Map<string, number>();
  for (const p of pos) for (const l of await poLines(orgId, p.id)) ordered.set(str(l.data.product), (ordered.get(str(l.data.product)) ?? 0) + num(l.data.quantity));
  for (const l of await rawRecords(orgId, 'BlanketOrderLine', eqData('blanketOrder', blanketId), 500)) {
    const q = round3(ordered.get(str(l.data.product)) ?? 0);
    if (num(l.data.orderedQty) !== q) await patchData(orgId, l.id, { orderedQty: q });
  }
}

/** Defaults on a purchase order line: price from the blanket order or vendor price list, HSN and GST from the product. */
export async function purchaseLineDefaults(cu: CU, next: Values, isNew: boolean) {
  if (!isNew || !isId(next.product) || !isId(next.purchaseOrder)) return;
  const orgId = cu.org.id;
  const product = await rawRecord(orgId, 'Product', next.product);
  const po = await rawRecord(orgId, 'PurchaseOrder', next.purchaseOrder);
  if (!product || !po) return;
  if (!str(next.hsnCode) && str(product.data.hsnCode)) next.hsnCode = product.data.hsnCode;
  if (!str(next.gstRate) && str(product.data.gstRate)) next.gstRate = product.data.gstRate;
  if (!str(next.unit)) next.unit = str(product.data.purchaseUnit) || str(product.data.unit) || undefined;
  if (!str(next.vendorCode) && isId(po.data.vendor)) {
    const vp = (await rawRecords(orgId, 'VendorPrice', eqData('product', product.id), 200)).find((p) => p.data.vendor === po.data.vendor && str(p.data.vendorCode));
    if (vp) next.vendorCode = vp.data.vendorCode;
  }
  if (str(next.unitPrice) && num(next.unitPrice) > 0) return;
  const blanket = isId(po.data.vendor) ? await blanketPrice(orgId, po.data.vendor, product.id, po.data.blanketOrder) : null;
  const { per } = await unitInfo(orgId, product, next.unit);
  if (blanket !== null) next.unitPrice = blanket;
  else {
    const v = isId(po.data.vendor) ? await vendorFor(orgId, product, num(next.quantity) * per, po.data.vendor) : null;
    if (v && v.price > 0) next.unitPrice = round6(v.price * per);
    else if (num(product.data.costPrice) > 0) next.unitPrice = round6(num(product.data.costPrice) * per);
  }
}

/* ------------------------------------------------------------------ */
/* Draft purchase orders                                               */
/* ------------------------------------------------------------------ */

export interface BuyLine {
  product: RawRecord;
  qty: number; // in the product's stock unit
}

/**
 * Adds lines to the vendor's open draft order raised the same way (one RFQ per vendor and
 * warehouse), or makes one. Returns the order's id.
 */
export async function draftPurchase(cu: CU, vendor: string, lines: BuyLine[], o: { warehouse?: string; origin: string; salesOrder?: string; dropShip?: boolean; leadDays?: number }): Promise<string> {
  const orgId = cu.org.id;
  const { saveRecord } = await import('@/lib/data/records');
  let po: RawRecord | undefined;
  if (!o.salesOrder) {
    po = (await rawRecords(orgId, 'PurchaseOrder', sql`${eqData('vendor', vendor)} and ${eqData('status', 'Draft')} and ${eqData('origin', o.origin)}`, 50)).find((p) => str(p.data.deliverTo) === str(o.warehouse));
  }
  const today = isoDay();
  const id =
    po?.id ??
    (
      await saveRecord(
        cu,
        'PurchaseOrder',
        null,
        clean({
          vendor,
          orderDate: today,
          expectedDate: addDays(today, Math.max(0, o.leadDays ?? 0)),
          deliverTo: o.warehouse,
          salesOrder: o.salesOrder,
          dropShip: o.dropShip || undefined,
          status: 'Draft',
          origin: o.origin,
        }),
        { quiet: true, skipDuplicateCheck: true },
      )
    ).id;
  const existing = po ? await poLines(orgId, id) : [];
  for (const l of lines) {
    const buyUnit = str(l.product.data.purchaseUnit) || str(l.product.data.unit);
    const { per } = await unitInfo(orgId, l.product, buyUnit);
    const qty = Math.ceil((l.qty / per) * 1000 - 1e-6) / 1000;
    const same = existing.find((e) => e.data.product === l.product.id && str(e.data.unit) === buyUnit);
    if (same) {
      await saveRecord(cu, 'PurchaseOrderLine', same.id, { quantity: round3(num(same.data.quantity) + qty) }, { quiet: true, skipDuplicateCheck: true });
      continue;
    }
    const v = await vendorFor(orgId, l.product, l.qty, vendor);
    const price = round6((v?.price ?? num(l.product.data.costPrice)) * per);
    await saveRecord(
      cu,
      'PurchaseOrderLine',
      null,
      clean({ purchaseOrder: id, product: l.product.id, quantity: qty, unit: buyUnit || undefined, unitPrice: price, gstRate: l.product.data.gstRate, hsnCode: l.product.data.hsnCode }),
      { quiet: true, skipDuplicateCheck: true },
    );
  }
  return id;
}

/** The active manufacturing bill of materials of a product. */
export async function manufacturingBom(orgId: string, productId: string) {
  return (await rawRecords(orgId, 'BillOfMaterials', eqData('product', productId), 20)).find((b) => b.data.isActive !== false && b.data.bomType !== 'Kit / Assembly') ?? null;
}

/**
 * A confirmed sales order: drop-ship lines become draft purchase orders to deliver straight to the
 * customer; make-to-order lines short of stock become draft work orders (with a manufacturing bill
 * of materials) or purchase orders. Products without a vendor get a to-do instead.
 */
export async function orderToSupply(cu: CU, orderId: string) {
  const orgId = cu.org.id;
  const order = await rawRecord(orgId, 'SalesOrder', orderId);
  if (!order) return;
  const { saveRecord } = await import('@/lib/data/records');
  const already = await rawRecords(orgId, 'PurchaseOrder', eqData('salesOrder', orderId), 50);
  const wos = await rawRecords(orgId, 'WorkOrder', eqData('salesOrder', orderId), 50);
  if (already.some((p) => str(p.data.origin).startsWith('Sales order')) || wos.some((w) => str(w.data.origin).startsWith('Sales order'))) return;
  const buy = new Map<string, { lines: BuyLine[]; dropShip: boolean; lead: number }>();
  const missing: string[] = [];
  for (const l of await rawRecords(orgId, 'SalesOrderLine', eqData('salesOrder', orderId), 500)) {
    const product = await rawRecord(orgId, 'Product', l.data.product);
    if (!product) continue;
    const drop = product.data.dropShip === true;
    if (!drop && product.data.makeToOrder !== true) continue;
    if (await kitOf(orgId, product.id)) continue;
    const { per } = await unitInfo(orgId, product, l.data.unit);
    const need = round3(num(l.data.quantity) * per);
    const short = drop ? need : round3(need - Math.max(0, await onHand(orgId, product.id)));
    if (short <= 0) continue;
    const bom = drop ? null : await manufacturingBom(orgId, product.id);
    if (bom) {
      await saveRecord(
        cu,
        'WorkOrder',
        null,
        clean({ product: product.id, bom: bom.id, quantity: short, warehouse: order.data.warehouse, salesOrder: orderId, status: 'Draft', plannedEnd: order.data.expectedDelivery, origin: `Sales order ${order.name}` }),
        { quiet: true, skipDuplicateCheck: true },
      );
      continue;
    }
    const v = await vendorFor(orgId, product, short);
    if (!v) {
      missing.push(product.name);
      continue;
    }
    const key = `${v.vendor}|${drop}`;
    const g = buy.get(key) ?? { lines: [], dropShip: drop, lead: 0 };
    g.lines.push({ product, qty: short });
    g.lead = Math.max(g.lead, v.leadDays);
    buy.set(key, g);
  }
  for (const [key, g] of buy) {
    await draftPurchase(cu, key.split('|')[0], g.lines, { warehouse: isId(order.data.warehouse) ? order.data.warehouse : undefined, origin: `Sales order ${order.name}`, salesOrder: orderId, dropShip: g.dropShip, leadDays: g.lead });
  }
  if (missing.length) {
    await saveRecord(
      cu,
      'FollowUp',
      null,
      { name: `Find a vendor for ${missing.join(', ')} (${order.name})`.slice(0, 255), type: 'To-do', status: 'Open', priority: 'High', dueDate: isoDay(), relatedObject: 'SalesOrder', relatedId: orderId, ownerId: order.ownerId ?? undefined },
      { quiet: true, skipDuplicateCheck: true },
    );
  }
}

export { OPEN_PO };
