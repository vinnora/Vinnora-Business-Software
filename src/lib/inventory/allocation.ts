/**
 * Stock allocation: open sales order lines served in turn (reserved orders first, then by delivery
 * date) from stock on hand, then from what is coming in, the rest backordered; when each line can
 * ship; and reservations by each warehouse's method. Server-only.
 */
import { isoDay, num, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { incomingSupply, OPEN_SO, openDemand } from './replenish';
import { addDays, quants, round3 } from './stock';

export interface AllocationRow {
  order: RawRecord;
  line: RawRecord;
  product: RawRecord | null;
  lineProduct: RawRecord;
  need: number;
  fromStock: number;
  fromIncoming: number;
  incomingFrom: string[];
  backorder: number;
  canShipOn: string | null;
  reserved: boolean;
}

/** Allocates stock and incoming supply to open order lines in priority order. */
export async function allocation(orgId: string): Promise<AllocationRow[]> {
  const today = isoDay();
  const [demand, stock, incoming] = await Promise.all([openDemand(orgId), quants(orgId), incomingSupply(orgId)]);
  const free = new Map<string, number>();
  for (const q of stock) free.set(q.product, (free.get(q.product) ?? 0) + q.qty);
  const supply = new Map<string, { qty: number; date: string; source: string }[]>();
  for (const i of incoming.sort((a, b) => (a.date || today).localeCompare(b.date || today))) {
    const list = supply.get(i.product) ?? [];
    list.push({ qty: i.qty, date: i.date || today, source: i.source });
    supply.set(i.product, list);
  }
  const ordered = [...demand].sort(
    (a, b) =>
      Number(b.order.data.reserved === true) - Number(a.order.data.reserved === true) ||
      (a.date || '9999').localeCompare(b.date || '9999') ||
      str(a.order.data.orderDate).localeCompare(str(b.order.data.orderDate)) ||
      a.order.name.localeCompare(b.order.name),
  );
  const products = new Map<string, RawRecord | null>();
  const rows: AllocationRow[] = [];
  for (const d of ordered) {
    if (!products.has(d.product)) products.set(d.product, await rawRecord(orgId, 'Product', d.product));
    const product = products.get(d.product)!;
    let need = d.qty;
    const have = Math.max(0, free.get(d.product) ?? 0);
    const fromStock = round3(Math.min(need, have));
    free.set(d.product, have - fromStock);
    need = round3(need - fromStock);
    let fromIncoming = 0;
    let lastDate = fromStock > 0 ? today : '';
    const from: string[] = [];
    for (const s of supply.get(d.product) ?? []) {
      if (need <= 1e-9) break;
      if (s.qty <= 1e-9) continue;
      const take = round3(Math.min(need, s.qty));
      s.qty = round3(s.qty - take);
      need = round3(need - take);
      fromIncoming = round3(fromIncoming + take);
      from.push(s.source);
      if (s.date > lastDate) lastDate = s.date < today ? today : s.date;
    }
    const lead = num(product?.data.leadTimeDays);
    const canShipOn = need > 1e-9 ? (lead > 0 ? addDays(today, lead) : null) : lastDate || today;
    rows.push({ order: d.order, line: d.line, product, lineProduct: d.lineProduct, need: d.qty, fromStock, fromIncoming, incomingFrom: [...new Set(from)], backorder: need, canShipOn, reserved: d.order.data.reserved === true });
  }
  return rows;
}

/** A warehouse's reservation method (orders without a warehouse use the first warehouse's). */
async function methodFor(orgId: string, warehouse: unknown) {
  const w = (await rawRecord(orgId, 'Warehouse', warehouse)) ?? (await rawRecords(orgId, 'Warehouse', undefined, 1))[0];
  return { method: str(w?.data.reservation) || 'At Confirmation', days: num(w?.data.reserveDaysBefore) || 3 };
}

/** A sales order just confirmed: reserved straight away when its warehouse reserves at confirmation. */
export async function reserveOnConfirm(orgId: string, order: { id: string; data: Record<string, unknown> }) {
  if (order.data.reserved === true) return;
  const { method } = await methodFor(orgId, order.data.warehouse);
  if (method === 'At Confirmation') await patchData(orgId, order.id, { reserved: true });
}

/** Daily: orders whose warehouse reserves before the delivery date, now within that many days. */
export async function reserveByDate(cu: CU, today: string) {
  let n = 0;
  const orders = (await rawRecords(cu.org.id, 'SalesOrder', undefined, 5000)).filter((o) => OPEN_SO.includes(str(o.data.status)) && o.data.reserved !== true);
  for (const o of orders) {
    const { method, days } = await methodFor(cu.org.id, o.data.warehouse);
    if (method !== 'Before Delivery Date') continue;
    const due = str(o.data.expectedDelivery);
    if (!due || addDays(today, days) < due) continue;
    await patchData(cu.org.id, o.id, { reserved: true });
    n++;
  }
  return n;
}

