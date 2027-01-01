/**
 * Forecast and replenishment: for each product (and warehouse), stock on hand, what is coming in
 * (open purchase orders, transfers, work orders) and going out (open sales orders), the forecast,
 * the daily demand from the last 90 days and the day stock runs out; reordering rules that raise
 * draft purchase orders (one per vendor), transfers or work orders below their minimum; and smart
 * min/max from sales history. Server-only.
 */
import { sql } from 'drizzle-orm';
import { inTransaction } from '@/lib/db';
import { records } from '@/lib/db/schema';
import { isId, isoDay, num, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { kitOf, unitInfo } from '@/lib/sales/fulfil';
import { draftPurchase, manufacturingBom, OPEN_PO, vendorFor, type BuyLine } from './receipts';
import { addDays, clean, doneMoves, eqData, isStocked, quants, round3 } from './stock';

export const OPEN_SO = ['Confirmed', 'In Production', 'Ready to Dispatch', 'Partially Dispatched'];
const OPEN_WO = ['Draft', 'Confirmed', 'Materials Issued', 'In Progress'];
const HISTORY_DAYS = 90;

export interface Incoming {
  product: string;
  warehouse: string;
  qty: number;
  date: string;
  source: string;
  href: { object: string; id: string };
}

export interface ForecastRow {
  product: RawRecord;
  warehouse: string;
  onHand: number;
  incoming: number;
  outgoing: number;
  forecast: number;
  perDay: number;
  runsOutOn: string | null;
  nextIn: string | null;
  rule: RawRecord | null;
  suggest: number;
}

const key = (p: string, w: string) => `${p}|${w}`;

/** Supply on its way: open purchase order lines, draft transfers and open work orders, in stock units. */
export async function incomingSupply(orgId: string): Promise<Incoming[]> {
  const out: Incoming[] = [];
  const products = new Map<string, RawRecord | null>();
  const productOf = async (id: unknown) => {
    const k = str(id);
    if (!products.has(k)) products.set(k, await rawRecord(orgId, 'Product', k));
    return products.get(k)!;
  };
  const pos = (await rawRecords(orgId, 'PurchaseOrder', undefined, 5000)).filter((p) => OPEN_PO.includes(str(p.data.status)) && p.data.dropShip !== true);
  for (const po of pos) {
    for (const l of await rawRecords(orgId, 'PurchaseOrderLine', eqData('purchaseOrder', po.id), 1000)) {
      const product = await productOf(l.data.product);
      if (!product || !isStocked(product)) continue;
      const left = num(l.data.quantity) - num(l.data.receivedQty);
      if (left <= 0) continue;
      const { per } = await unitInfo(orgId, product, l.data.unit);
      out.push({ product: product.id, warehouse: str(po.data.deliverTo), qty: round3(left * per), date: str(po.data.arrivalDate) || str(po.data.expectedDate) || str(po.data.orderDate), source: po.name, href: { object: 'PurchaseOrder', id: po.id } });
    }
  }
  for (const t of await rawRecords(orgId, 'StockMove', sql`${eqData('status', 'Draft')} and ${eqData('moveType', 'Transfer Out')}`, 5000)) {
    if (!isId(t.data.toWarehouse)) continue;
    out.push({ product: str(t.data.product), warehouse: t.data.toWarehouse, qty: num(t.data.quantity), date: str(t.data.moveDate), source: t.name, href: { object: 'StockMove', id: t.id } });
  }
  for (const w of (await rawRecords(orgId, 'WorkOrder', undefined, 5000)).filter((w) => OPEN_WO.includes(str(w.data.status)))) {
    const left = num(w.data.quantity) - num(w.data.producedQty);
    if (left <= 0) continue;
    out.push({ product: str(w.data.product), warehouse: str(w.data.warehouse), qty: round3(left), date: str(w.data.plannedEnd) || str(w.data.plannedStart), source: w.name, href: { object: 'WorkOrder', id: w.id } });
  }
  return out;
}

export interface Demand {
  product: string;
  warehouse: string;
  qty: number;
  date: string;
  order: RawRecord;
  line: RawRecord;
  lineProduct: RawRecord;
}

/** What open sales orders still have to take, in stock units (kits as their components). */
export async function openDemand(orgId: string): Promise<Demand[]> {
  const out: Demand[] = [];
  const orders = (await rawRecords(orgId, 'SalesOrder', undefined, 5000)).filter((o) => OPEN_SO.includes(str(o.data.status)));
  for (const o of orders) {
    for (const l of await rawRecords(orgId, 'SalesOrderLine', eqData('salesOrder', o.id), 1000)) {
      const product = await rawRecord(orgId, 'Product', l.data.product);
      if (!product) continue;
      const left = num(l.data.quantity) - num(l.data.dispatchedQty);
      if (left <= 0) continue;
      const { per } = await unitInfo(orgId, product, l.data.unit);
      const kit = await kitOf(orgId, product.id);
      for (const part of kit ?? [{ component: product.id, perKit: 1 }]) {
        const comp = part.component === product.id ? product : await rawRecord(orgId, 'Product', part.component);
        if (!comp || !isStocked(comp)) continue;
        out.push({ product: comp.id, warehouse: str(o.data.warehouse), qty: round3(left * per * part.perKit), date: str(o.data.expectedDelivery) || str(o.data.orderDate), order: o, line: l, lineProduct: product });
      }
    }
  }
  return out;
}

/** Components open work orders still have to consume, in stock units, by their start date. */
export async function componentDemand(orgId: string): Promise<{ product: string; warehouse: string; qty: number; date: string }[]> {
  const out: { product: string; warehouse: string; qty: number; date: string }[] = [];
  for (const w of await rawRecords(orgId, 'WorkOrder', undefined, 5000)) {
    if (!['Confirmed', 'Materials Issued', 'In Progress'].includes(str(w.data.status))) continue;
    const wh = str(w.data.componentWarehouse) || str(w.data.warehouse);
    for (const c of await rawRecords(orgId, 'WorkOrderComponent', eqData('workOrder', w.id), 1000)) {
      const left = num(c.data.plannedQty) - num(c.data.consumedQty);
      if (left > 1e-9 && isId(c.data.product)) out.push({ product: str(c.data.product), warehouse: wh, qty: round3(left), date: str(w.data.plannedStart).slice(0, 10) || isoDay() });
    }
  }
  return out;
}

/** Units delivered per day over the last 90 days, by product and warehouse (rentals left out). */
export async function dailyDemand(orgId: string): Promise<Map<string, number>> {
  const since = addDays(isoDay(), -HISTORY_DAYS);
  const moves = await doneMoves(orgId, sql`${eqData('moveType', 'Delivery')} and ${records.data}->>'moveDate' >= ${since}`);
  const map = new Map<string, number>();
  for (const m of moves) {
    if (isId(m.data.rental)) continue;
    for (const k of [key(str(m.data.product), str(m.data.warehouse)), key(str(m.data.product), '')]) map.set(k, (map.get(k) ?? 0) + num(m.data.quantity) / HISTORY_DAYS);
  }
  return map;
}

/**
 * The forecast of every stocked product, by warehouse (or for the whole company when `warehouse`
 * is 'all'), with the reordering rule and the quantity it suggests ordering.
 */
export async function forecast(orgId: string, opts: { warehouse?: string; product?: string } = {}): Promise<ForecastRow[]> {
  const byWarehouse = isId(opts.warehouse);
  const today = isoDay();
  const [stock, incoming, demand, perDay, rules, products] = await Promise.all([
    quants(orgId, { warehouse: byWarehouse ? opts.warehouse : undefined, product: opts.product }),
    incomingSupply(orgId),
    openDemand(orgId),
    dailyDemand(orgId),
    rawRecords(orgId, 'ReorderRule', undefined, 5000),
    isId(opts.product) ? rawRecords(orgId, 'Product', sql`${records.id} = ${opts.product}`, 1) : rawRecords(orgId, 'Product', undefined, 10000),
  ]);
  const wh = (w: string) => (byWarehouse ? w : '');
  const want = (w: string) => !byWarehouse || w === opts.warehouse;
  const rows = new Map<string, { onHand: number; incoming: number; outgoing: number; nextIn: string | null; out: { qty: number; date: string }[]; ins: { qty: number; date: string }[] }>();
  const row = (p: string, w: string) => {
    const k = key(p, wh(w));
    let r = rows.get(k);
    if (!r) rows.set(k, (r = { onHand: 0, incoming: 0, outgoing: 0, nextIn: null, out: [], ins: [] }));
    return r;
  };
  for (const q of stock) if (want(q.warehouse)) row(q.product, q.warehouse).onHand += q.qty;
  for (const i of incoming) {
    if (!want(i.warehouse) || (isId(opts.product) && i.product !== opts.product)) continue;
    const r = row(i.product, i.warehouse);
    r.incoming += i.qty;
    r.ins.push({ qty: i.qty, date: i.date });
    if (i.date && (!r.nextIn || i.date < r.nextIn)) r.nextIn = i.date;
  }
  for (const d of [...demand, ...(await componentDemand(orgId))]) {
    if (!want(d.warehouse) || (isId(opts.product) && d.product !== opts.product)) continue;
    const r = row(d.product, d.warehouse);
    r.outgoing += d.qty;
    r.out.push({ qty: d.qty, date: d.date });
  }
  const activeRules = rules.filter((r) => r.data.isActive !== false);
  for (const r of activeRules) if (want(str(r.data.warehouse)) && (!isId(opts.product) || r.data.product === opts.product)) row(str(r.data.product), str(r.data.warehouse));
  const byId = new Map(products.map((p) => [p.id, p]));
  const out: ForecastRow[] = [];
  for (const [k, r] of rows) {
    const [pid, w] = k.split('|');
    const product = byId.get(pid);
    if (!product || !isStocked(product) || product.data.isActive === false) continue;
    const onHand = round3(r.onHand);
    const fc = round3(onHand + r.incoming - r.outgoing);
    const daily = perDay.get(key(pid, w)) ?? 0;
    // Stock runs out: the first day open orders take more than there is (with what has come in by then), else at the daily rate.
    let runsOutOn: string | null = null;
    const events = [...r.ins.map((x) => ({ ...x, s: 1 })), ...r.out.map((x) => ({ ...x, s: -1 }))].sort((a, b) => (a.date || today).localeCompare(b.date || today) || b.s - a.s);
    let level = onHand;
    if (level < 0) runsOutOn = today;
    for (const e of events) {
      level += e.s * e.qty;
      if (level < -1e-9 && !runsOutOn) runsOutOn = (e.date || today) < today ? today : e.date || today;
    }
    if (!runsOutOn && daily > 0) runsOutOn = addDays(today, Math.max(0, Math.floor(Math.max(0, fc) / daily)));
    const rule = activeRules.find((x) => x.data.product === pid && (!byWarehouse ? true : x.data.warehouse === w)) ?? null;
    let suggest = 0;
    if (rule && fc < num(rule.data.minQty) - 1e-9) suggest = orderQty(rule, fc);
    out.push({ product, warehouse: w, onHand, incoming: round3(r.incoming), outgoing: round3(r.outgoing), forecast: fc, perDay: Math.round(daily * 100) / 100, runsOutOn, nextIn: r.nextIn, rule, suggest });
  }
  return out.sort((a, b) => (a.runsOutOn ?? '9999').localeCompare(b.runsOutOn ?? '9999') || a.product.name.localeCompare(b.product.name));
}

/** How much a rule orders to bring the forecast up to its maximum, in its multiples. */
export function orderQty(rule: RawRecord, fc: number) {
  let q = Math.max(0, num(rule.data.maxQty) - fc);
  const m = num(rule.data.multipleQty);
  if (m > 0) q = Math.ceil(q / m - 1e-9) * m;
  return round3(q);
}

export interface ReplenishResult {
  purchaseOrders: number;
  transfers: number;
  workOrders: number;
  lines: number;
  skipped: string[];
  /** Requests for quotation emailed at once (vendors who take them by email). */
  rfqsSent?: number;
}

/**
 * Raises supply for reordering rules whose warehouse forecast is below the minimum: purchases go on
 * one draft order (RFQ) per vendor and warehouse, transfers are draft transfers from the source
 * warehouse, manufacturing is a draft work order. Automatic rules only, unless rule ids are given.
 */
export async function replenish(cu: CU, o: { ruleIds?: string[]; automaticOnly?: boolean } = {}): Promise<ReplenishResult> {
  const orgId = cu.org.id;
  const res: ReplenishResult = { purchaseOrders: 0, transfers: 0, workOrders: 0, lines: 0, skipped: [] };
  let rules = (await rawRecords(orgId, 'ReorderRule', undefined, 5000)).filter((r) => r.data.isActive !== false && isId(r.data.product) && isId(r.data.warehouse));
  if (o.ruleIds) rules = rules.filter((r) => o.ruleIds!.includes(r.id));
  if (o.automaticOnly) rules = rules.filter((r) => (str(r.data.trigger) || 'Automatic') === 'Automatic');
  if (!rules.length) return res;
  const { saveRecord } = await import('@/lib/data/records');
  // All the drafts or none, so a run that is cut off can be made again.
  const pos = new Set<string>();
  await inTransaction(async () => {
    Object.assign(res, { transfers: 0, workOrders: 0, lines: 0, skipped: [] });
    pos.clear();
    const buys = new Map<string, { vendor: string; warehouse: string; lines: BuyLine[]; lead: number }>();
    const today = isoDay();
    for (const rule of rules) {
      const [row] = await forecast(orgId, { warehouse: str(rule.data.warehouse), product: str(rule.data.product) });
      if (!row || row.suggest <= 0) continue;
      const product = row.product;
      const by = str(rule.data.replenishBy) || 'Buy';
      if (by === 'Transfer from Warehouse') {
        if (!isId(rule.data.sourceWarehouse)) {
          res.skipped.push(`${rule.name}: no warehouse to transfer from`);
          continue;
        }
        await saveRecord(
          cu,
          'StockMove',
          null,
          clean({ product: product.id, warehouse: rule.data.sourceWarehouse, toWarehouse: rule.data.warehouse, moveType: 'Transfer Out', quantity: row.suggest, unit: product.data.unit, moveDate: addDays(today, num(rule.data.leadDays)), status: 'Draft', reference: `Reordering rule ${rule.name}` }),
          { quiet: true, skipDuplicateCheck: true },
        );
        res.transfers++;
      } else if (by === 'Manufacture') {
        const bom = await manufacturingBom(orgId, product.id);
        if (!bom) {
          res.skipped.push(`${rule.name}: ${product.name} has no bill of materials`);
          continue;
        }
        await saveRecord(
          cu,
          'WorkOrder',
          null,
          clean({ product: product.id, bom: bom.id, quantity: row.suggest, warehouse: rule.data.warehouse, status: 'Draft', plannedStart: today, plannedEnd: addDays(today, num(rule.data.leadDays) || num(product.data.leadTimeDays)), origin: `Reordering rule ${rule.name}` }),
          { quiet: true, skipDuplicateCheck: true },
        );
        res.workOrders++;
      } else {
        const v = await vendorFor(orgId, product, row.suggest, rule.data.vendor);
        if (!v) {
          res.skipped.push(`${rule.name}: no vendor for ${product.name} (set the product's main vendor or a vendor price)`);
          continue;
        }
        const k = `${v.vendor}|${rule.data.warehouse}`;
        const g = buys.get(k) ?? { vendor: v.vendor, warehouse: str(rule.data.warehouse), lines: [], lead: 0 };
        g.lines.push({ product, qty: row.suggest });
        g.lead = Math.max(g.lead, num(rule.data.leadDays) || v.leadDays);
        buys.set(k, g);
      }
      res.lines++;
      await patchData(orgId, rule.id, { lastTriggered: today });
    }
    for (const g of buys.values()) pos.add(await draftPurchase(cu, g.vendor, g.lines, { warehouse: g.warehouse, origin: 'Reordering rule', leadDays: g.lead }));
  });
  res.purchaseOrders = pos.size;
  if (pos.size) res.rfqsSent = await (await import('@/lib/purchase/purchase')).autoSendRfqs(cu, [...pos]);
  return res;
}

/** Smart min/max: the minimum covers demand over the lead time, the maximum that plus the coverage days. */
export async function smartMinMax(cu: CU, ruleIds: string[]): Promise<{ updated: number; noHistory: string[] }> {
  const orgId = cu.org.id;
  const perDay = await dailyDemand(orgId);
  const { saveRecord } = await import('@/lib/data/records');
  let updated = 0;
  const noHistory: string[] = [];
  for (const id of ruleIds) {
    const rule = await rawRecord(orgId, 'ReorderRule', id);
    if (!rule) continue;
    const product = await rawRecord(orgId, 'Product', rule.data.product);
    if (!product) continue;
    const daily = perDay.get(key(product.id, str(rule.data.warehouse))) ?? 0;
    if (daily <= 0) {
      noHistory.push(rule.name);
      continue;
    }
    const vendor = await vendorFor(orgId, product, daily * 30, rule.data.vendor);
    const lead = num(rule.data.leadDays) || vendor?.leadDays || num(product.data.leadTimeDays) || 7;
    const cover = num(rule.data.coverageDays) || 30;
    const min = Math.ceil(daily * lead);
    const max = Math.max(min + 1, Math.ceil(daily * (lead + cover)));
    await saveRecord(cu, 'ReorderRule', id, { minQty: min, maxQty: max }, { quiet: true, skipDuplicateCheck: true });
    updated++;
  }
  return { updated, noHistory };
}

