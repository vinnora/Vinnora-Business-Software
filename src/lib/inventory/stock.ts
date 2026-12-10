/**
 * The stock engine: what is on hand where (by warehouse, location and lot), putaway of incoming
 * goods, lots and serial numbers on receipt, the removal strategy (FIFO, FEFO, LIFO, closest
 * location) for goods going out, transfers between warehouses, stock valuation (AVCO, FIFO,
 * standard) and its journal entries. Server-only.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { sql, type SQL } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { adminContext, isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { INWARD_MOVES, OUTWARD_MOVES } from '@/lib/metadata/inventory-objects';

export type Values = Record<string, unknown>;

export const eqData = (field: string, value: string) => sql`${records.data}->>${field} = ${value}`;
export const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const sign = (moveType: unknown) => (OUTWARD_MOVES.includes(str(moveType)) ? -1 : 1);
export const isInward = (moveType: unknown) => INWARD_MOVES.includes(str(moveType));
export const isOutward = (moveType: unknown) => OUTWARD_MOVES.includes(str(moveType));
export const addDays = (day: string, n: number) => isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000));
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
/** Goods that are kept in stock (not services, digital products, charges or gift cards). */
export const isStocked = (p: RawRecord | null) => Boolean(p) && !['Service', 'Digital Product', 'Delivery Charge', 'Gift Card'].includes(str(p!.data.productType)) && p!.data.dropShip !== true;

/**
 * Work the stock engine does itself (pieces of a split movement, paired transfers) runs inside this
 * context, so the movements it saves are not split or posted a second time.
 */
interface EngineContext {
  skipAllocate?: boolean;
  skipPost?: boolean;
  /** Saved by the manufacturing engine itself: its rules leave the record alone. */
  mfg?: boolean;
  /** Saved by the people (HR and payroll) engine itself: its rules leave the record alone. */
  hr?: boolean;
}
const engine = new AsyncLocalStorage<EngineContext>();
export const engineContext = () => engine.getStore() ?? {};
export function asEngine<T>(ctx: EngineContext, fn: () => Promise<T>): Promise<T> {
  return engine.run({ ...engineContext(), ...ctx }, fn);
}

/** Done movements, optionally filtered further on their stored data. */
export async function doneMoves(orgId: string, extra?: SQL, limit = 50000) {
  return rawRecords(orgId, 'StockMove', extra ? sql`${eqData('status', 'Done')} and ${extra}` : eqData('status', 'Done'), limit);
}

export interface Quant {
  product: string;
  warehouse: string;
  location: string;
  lot: string;
  qty: number;
  value: number;
  firstIn: string;
  lastIn: string;
}

/** Stock on hand by product, warehouse, location and lot, from Done movements. */
export async function quants(orgId: string, f: { product?: string; warehouse?: string; location?: string; lot?: string; exclude?: string } = {}): Promise<Quant[]> {
  const parts: SQL[] = [];
  if (isId(f.product)) parts.push(eqData('product', f.product));
  if (isId(f.warehouse)) parts.push(eqData('warehouse', f.warehouse));
  if (isId(f.location)) parts.push(eqData('location', f.location));
  if (isId(f.lot)) parts.push(eqData('lot', f.lot));
  const moves = await doneMoves(orgId, parts.length ? sql.join(parts, sql` and `) : undefined);
  const map = new Map<string, Quant>();
  for (const m of moves) {
    if (m.id === f.exclude) continue;
    const d = m.data;
    const key = [str(d.product), str(d.warehouse), str(d.location), str(d.lot)].join('|');
    let q = map.get(key);
    if (!q) {
      q = { product: str(d.product), warehouse: str(d.warehouse), location: str(d.location), lot: str(d.lot), qty: 0, value: 0, firstIn: '', lastIn: '' };
      map.set(key, q);
    }
    const s = sign(d.moveType);
    q.qty += s * num(d.quantity);
    q.value += s * num(d.quantity) * (num(d.valuationCost) || num(d.unitCost));
    if (s > 0) {
      const day = str(d.moveDate);
      if (!q.firstIn || day < q.firstIn) q.firstIn = day;
      if (day > q.lastIn) q.lastIn = day;
    }
  }
  return [...map.values()].map((q) => ({ ...q, qty: round3(q.qty), value: round2(q.value) }));
}

export async function onHand(orgId: string, product: string, warehouse?: string) {
  return round3((await quants(orgId, { product, warehouse })).reduce((s, q) => s + q.qty, 0));
}

/* ------------------------------------------------------------------ */
/* Putaway                                                             */
/* ------------------------------------------------------------------ */

/** The location putaway rules give goods coming into a warehouse, skipping locations that are full. */
export async function putawayLocation(orgId: string, product: RawRecord, warehouse: string, qty: number): Promise<string | null> {
  const rules = (await rawRecords(orgId, 'PutawayRule', eqData('warehouse', warehouse), 500)).filter((r) => r.data.isActive !== false);
  const fits = rules.filter((r) => (!isId(r.data.product) || r.data.product === product.id) && (!str(r.data.productCategory) || r.data.productCategory === product.data.category));
  const rank = (r: RawRecord) => (isId(r.data.product) ? 0 : str(r.data.productCategory) ? 1 : 2);
  fits.sort((a, b) => rank(a) - rank(b) || num(a.data.priority) - num(b.data.priority));
  for (const r of fits) {
    for (const loc of [r.data.storeIn, r.data.overflowTo]) {
      if (isId(loc) && (await hasRoom(orgId, loc, product, qty))) return loc;
    }
  }
  return null;
}

async function hasRoom(orgId: string, locationId: string, product: RawRecord, qty: number) {
  const loc = await rawRecord(orgId, 'StorageLocation', locationId);
  if (!loc || loc.data.isActive === false) return false;
  const cat = await rawRecord(orgId, 'StorageCategory', loc.data.category);
  if (!cat) return true;
  const here = (await quants(orgId, { location: locationId })).filter((q) => q.qty > 0);
  const units = here.reduce((s, q) => s + q.qty, 0);
  if (num(cat.data.maxUnits) > 0 && units + qty > num(cat.data.maxUnits) + 1e-9) return false;
  if (num(cat.data.maxWeightKg) > 0) {
    let kg = qty * num(product.data.weightKg);
    for (const q of here) kg += q.qty * num((q.product === product.id ? product : await rawRecord(orgId, 'Product', q.product))?.data.weightKg);
    if (kg > num(cat.data.maxWeightKg) + 1e-9) return false;
  }
  if (cat.data.mixedProducts === false && here.some((q) => q.product !== product.id)) return false;
  return true;
}

/* ------------------------------------------------------------------ */
/* Lots and serial numbers                                             */
/* ------------------------------------------------------------------ */

export const tracking = (p: RawRecord | null) => str(p?.data.tracking) || 'Quantity Only';

/** Finds the lot of this product with this name, or makes it (with expiry dates from the shelf life). */
export async function lotFor(cu: CU, product: RawRecord, name: string, from: { moveDate?: unknown; vendor?: unknown; serial?: boolean }): Promise<string> {
  const [have] = await rawRecords(cu.org.id, 'StockLot', sql`${eqData('product', product.id)} and ${records.name} = ${name}`, 1);
  if (have) return have.id;
  const { saveRecord } = await import('@/lib/data/records');
  const day = str(from.moveDate) || isoDay();
  const v: Values = { name, product: product.id, lotType: from.serial ? 'Serial Number' : 'Lot', receivedOn: day, vendor: isId(from.vendor) ? from.vendor : undefined };
  const life = num(product.data.shelfLifeDays);
  if (life > 0) {
    v.expiryDate = addDays(day, life);
    if (num(product.data.removalBeforeDays) > 0) v.removalDate = addDays(str(v.expiryDate), -num(product.data.removalBeforeDays));
    const alert = num(product.data.alertBeforeDays) || num(cu.org.settings?.inventory?.expiryAlertDays);
    if (alert > 0) v.alertDate = addDays(str(v.expiryDate), -alert);
  }
  const { id } = await saveRecord(cu, 'StockLot', null, Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)), { quiet: true, skipDuplicateCheck: true });
  return id;
}

const stamp = (day: string) => day.replace(/-/g, '');

/** A new lot name for a product received today without one: SKU-YYYYMMDD-n. */
async function nextLotName(orgId: string, product: RawRecord, day: string, serial: boolean) {
  const base = `${(str(product.data.sku) || (serial ? 'SN' : 'LOT')).replace(/\s+/g, '').slice(0, 20)}-${stamp(day)}`;
  const taken = await rawRecords(orgId, 'StockLot', sql`${eqData('product', product.id)} and ${records.name} like ${base + '-%'}`, 10000);
  let n = taken.length + 1;
  const names = new Set(taken.map((t) => t.name));
  while (names.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/* ------------------------------------------------------------------ */
/* Removal strategy                                                    */
/* ------------------------------------------------------------------ */

/** Stock to take, in the order the product's removal strategy picks it. */
export async function removalOrder(orgId: string, product: RawRecord, available: Quant[]): Promise<Quant[]> {
  const strategy = str(product.data.removalStrategy) || 'FIFO';
  const locs = new Map<string, number>();
  const lots = new Map<string, string>();
  for (const q of available) {
    if (q.location && !locs.has(q.location)) locs.set(q.location, num((await rawRecord(orgId, 'StorageLocation', q.location))?.data.sequence) || 9999);
    if (q.lot && !lots.has(q.lot)) {
      const l = await rawRecord(orgId, 'StockLot', q.lot);
      lots.set(q.lot, str(l?.data.removalDate) || str(l?.data.expiryDate) || '9999-12-31');
    }
  }
  const byFirst = (a: Quant, b: Quant) => (a.firstIn || '9999').localeCompare(b.firstIn || '9999');
  const sorted = [...available];
  if (strategy.startsWith('FEFO')) sorted.sort((a, b) => (lots.get(a.lot) ?? '9999-12-31').localeCompare(lots.get(b.lot) ?? '9999-12-31') || byFirst(a, b));
  else if (strategy.startsWith('LIFO')) sorted.sort((a, b) => b.lastIn.localeCompare(a.lastIn));
  else if (strategy.startsWith('Closest')) sorted.sort((a, b) => (locs.get(a.location) ?? 9999) - (locs.get(b.location) ?? 9999) || byFirst(a, b));
  else sorted.sort(byFirst);
  return sorted;
}

/** Splits a Done outgoing movement over the locations and lots it is taken from. */
async function allocateOutward(cu: CU, move: RawRecord, product: RawRecord) {
  const d = move.data;
  const needLot = tracking(product) !== 'Quantity Only' && !isId(d.lot);
  const hasLocations = (await rawRecords(cu.org.id, 'StorageLocation', eqData('warehouse', str(d.warehouse)), 1)).length > 0;
  const needLoc = hasLocations && !isId(d.location);
  if (!needLot && !needLoc) return;
  const all = await quants(cu.org.id, { product: product.id, warehouse: str(d.warehouse), exclude: move.id });
  const available = all.filter((q) => q.qty > 1e-9 && (!isId(d.location) || q.location === d.location) && (!isId(d.lot) || q.lot === d.lot));
  const order = await removalOrder(cu.org.id, product, available);
  let left = num(d.quantity);
  const pieces: { q: Quant; take: number }[] = [];
  for (const q of order) {
    if (left <= 1e-9) break;
    const take = round3(Math.min(left, q.qty));
    pieces.push({ q, take });
    left = round3(left - take);
  }
  if (!pieces.length) return;
  // What can't be found stays on the first piece (stock goes below zero there, as before).
  if (left > 1e-9) pieces[0].take = round3(pieces[0].take + left);
  const [first, ...rest] = pieces;
  await patchData(cu.org.id, move.id, { quantity: first.take, location: first.q.location || undefined, lot: first.q.lot || undefined });
  const { saveRecord } = await import('@/lib/data/records');
  for (const p of rest) {
    const copy: Values = { ...d, quantity: p.take, location: p.q.location || undefined, lot: p.q.lot || undefined };
    delete copy.pairedMove;
    delete copy.splitFrom;
    await asEngine({ skipAllocate: true }, () => saveRecord(cu, 'StockMove', null, clean(copy), { quiet: true, skipDuplicateCheck: true }));
  }
}

export const clean = (v: Values) => Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== undefined && x !== null && x !== '' && !['name', 'signedQty', 'value', 'signedValue'].includes(k)));

/* ------------------------------------------------------------------ */
/* Rules around a movement                                             */
/* ------------------------------------------------------------------ */

/** Before a movement is saved: putaway location and lot for goods coming in. */
export async function stockMoveBeforeSave(cu: CU, next: Values, before: Values | null, errors: Record<string, string>) {
  const becomesDone = next.status === 'Done' && before?.status !== 'Done';
  if (!becomesDone) return;
  const product = await rawRecord(cu.org.id, 'Product', next.product);
  if (!product) return;
  if (isOutward(next.moveType) && str(next.moveType) === 'Scrap' && !str(next.scrapReason)) next.scrapReason = 'Other';
  if (str(next.moveType) === 'Transfer Out' && isId(next.toWarehouse) && next.toWarehouse === next.warehouse && (!isId(next.toLocation) || next.toLocation === next.location)) {
    errors.toWarehouse ||= 'A transfer goes to another warehouse or location.';
    return;
  }
  if (!isInward(next.moveType)) return;
  if (!isId(next.location)) {
    const loc = await putawayLocation(cu.org.id, product, str(next.warehouse), num(next.quantity));
    if (loc) next.location = loc;
  }
  const t = tracking(product);
  if (t === 'Lot' && !isId(next.lot)) {
    const day = str(next.moveDate) || isoDay();
    const name = str(next.batchNo) || (await nextLotName(cu.org.id, product, day, false));
    const vendor = isId(next.purchaseOrder) ? (await rawRecord(cu.org.id, 'PurchaseOrder', next.purchaseOrder))?.data.vendor : undefined;
    next.lot = await lotFor(cu, product, name, { moveDate: day, vendor });
    if (!str(next.batchNo)) next.batchNo = name;
  }
}

/** Serial-numbered goods coming in: one movement per unit, each with its serial number. */
async function serialise(cu: CU, move: RawRecord, product: RawRecord) {
  const d = move.data;
  const qty = num(d.quantity);
  if (isId(d.lot) || qty <= 0 || qty > 1000 || !Number.isInteger(qty)) return;
  const day = str(d.moveDate) || isoDay();
  const typed = str(d.batchNo)
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const vendor = isId(d.purchaseOrder) ? (await rawRecord(cu.org.id, 'PurchaseOrder', d.purchaseOrder))?.data.vendor : undefined;
  const names: string[] = [];
  for (let i = 0; i < qty; i++) names.push(typed[i] ?? (await nextLotName(cu.org.id, product, day, true)));
  // Names are made one by one, so the next one sees the lot just made.
  const ids: string[] = [];
  for (const n of names) ids.push(await lotFor(cu, product, n, { moveDate: day, vendor, serial: true }));
  await patchData(cu.org.id, move.id, { quantity: 1, lot: ids[0], batchNo: names[0] });
  const { saveRecord } = await import('@/lib/data/records');
  for (let i = 1; i < ids.length; i++) {
    await asEngine({ skipAllocate: true }, () => saveRecord(cu, 'StockMove', null, clean({ ...d, quantity: 1, lot: ids[i], batchNo: names[i] }), { quiet: true, skipDuplicateCheck: true }));
  }
}

/** A Done transfer out with a destination: the matching transfer in. */
async function pairTransfer(cu: CU, move: RawRecord) {
  const d = move.data;
  if (str(d.moveType) !== 'Transfer Out' || isId(d.pairedMove) || !isId(d.toWarehouse) && !isId(d.toLocation)) return;
  const { saveRecord } = await import('@/lib/data/records');
  const to = isId(d.toWarehouse) ? d.toWarehouse : d.warehouse;
  const { id } = await asEngine({ skipAllocate: true }, () =>
    saveRecord(
      cu,
      'StockMove',
      null,
      clean({
        product: d.product,
        warehouse: to,
        location: isId(d.toLocation) ? d.toLocation : undefined,
        lot: d.lot,
        moveType: 'Transfer In',
        quantity: d.quantity,
        unit: d.unit,
        unitCost: num(d.valuationCost) || num(d.unitCost) || undefined,
        moveDate: d.moveDate,
        status: 'Done',
        batchNo: d.batchNo,
        reference: move.name,
        pairedMove: move.id,
        package: d.package,
      }),
      { quiet: true, skipDuplicateCheck: true },
    ),
  );
  await patchData(cu.org.id, move.id, { pairedMove: id });
}

/** After a movement is saved: split over lots and locations, serial numbers, transfers, valuation, postings. */
export async function stockMoveAfterSave(cu: CU, id: string, saved: Values, isNew: boolean, before: Values | null) {
  const orgId = cu.org.id;
  const ctx = engineContext();
  const doneNow = saved.status === 'Done' && before?.status !== 'Done';
  const undone = before?.status === 'Done' && saved.status !== 'Done';
  if (!doneNow && !undone) return;
  const product = await rawRecord(orgId, 'Product', saved.product);
  if (!product) return;
  if (doneNow) {
    let move = await rawRecord(orgId, 'StockMove', id);
    if (!move) return;
    if (!ctx.skipAllocate && isOutward(move.data.moveType)) await allocateOutward(cu, move, product);
    if (!ctx.skipAllocate && isInward(move.data.moveType) && tracking(product) === 'Serial Number') await serialise(cu, move, product);
    move = (await rawRecord(orgId, 'StockMove', id))!;
    await pairTransfer(cu, move);
    if (!ctx.skipAllocate) {
      const { qualityOnMove } = await import('./quality');
      await qualityOnMove(cu, move, product);
    }
  }
  if (undone) {
    const pair = await rawRecord(orgId, 'StockMove', saved.pairedMove);
    if (pair && pair.data.status === 'Done') {
      const { saveRecord } = await import('@/lib/data/records');
      await asEngine({ skipAllocate: true }, () => saveRecord(cu, 'StockMove', pair.id, { status: 'Cancelled' }, { quiet: true, skipDuplicateCheck: true }));
    }
    const { unpost } = await import('@/lib/finance/posting');
    await unpost(orgId, `StockMove:${id}`);
  }
  await revalue(cu, product.id);
  if (isId(saved.purchaseOrder)) {
    const { recountReceived } = await import('./receipts');
    await recountReceived(cu, saved.purchaseOrder);
  }
}

/* ------------------------------------------------------------------ */
/* Valuation                                                           */
/* ------------------------------------------------------------------ */

export const costingMethod = (p: RawRecord) => str(p.data.costingMethod) || 'Average Cost (AVCO)';

/**
 * Values every Done movement of a product in date order with its costing method, sets each one's
 * Valued At, the product's valuation cost and stock value, and posts the journal entries of
 * movements not posted yet (when perpetual valuation is on).
 */
export async function revalue(cu: CU, productId: string) {
  const orgId = cu.org.id;
  const product = await rawRecord(orgId, 'Product', productId);
  if (!product) return;
  const method = costingMethod(product);
  const std = num(product.data.costPrice);
  const moves = (await doneMoves(orgId, eqData('product', productId))).sort((a, b) => str(a.data.moveDate).localeCompare(str(b.data.moveDate)) || a.name.localeCompare(b.name));
  let qty = 0;
  let avg = 0;
  const layers: { q: number; c: number; day: string }[] = [];
  const costOf = new Map<string, number>();
  for (const m of moves) {
    const d = m.data;
    const q = num(d.quantity);
    let cost: number;
    if (sign(d.moveType) > 0) {
      if (method === 'Standard Cost') cost = std;
      else if (str(d.moveType) === 'Transfer In' && costOf.has(str(d.pairedMove))) cost = costOf.get(str(d.pairedMove))!;
      else if (str(d.moveType) === 'Customer Return' || !(num(d.unitCost) > 0)) cost = (qty > 0 ? avg : 0) || num(d.unitCost) || std;
      else cost = num(d.unitCost);
      if (method !== 'Standard Cost' && str(d.moveType) !== 'Transfer In') cost += num(d.landedUnitCost);
      if (qty + q > 1e-9) avg = qty > 0 ? (qty * avg + q * cost) / (qty + q) : cost;
      qty += q;
      layers.push({ q, c: cost, day: str(d.moveDate) });
    } else {
      if (method === 'Standard Cost') cost = std;
      else if (method === 'FIFO') {
        let left = q;
        let total = 0;
        while (left > 1e-9 && layers.length) {
          const l = layers[0];
          const take = Math.min(left, l.q);
          total += take * l.c;
          l.q -= take;
          left -= take;
          if (l.q <= 1e-9) layers.shift();
        }
        cost = q > 0 ? (total + left * (layers[0]?.c ?? avg)) / q : avg;
      } else cost = avg || num(d.unitCost) || std;
      if (method !== 'FIFO') {
        let left = q;
        while (left > 1e-9 && layers.length) {
          const l = layers[0];
          const take = Math.min(left, l.q);
          l.q -= take;
          left -= take;
          if (l.q <= 1e-9) layers.shift();
        }
      }
      qty -= q;
      if (qty <= 1e-9) avg = qty < -1e-9 ? avg : 0;
    }
    cost = round2(cost);
    costOf.set(m.id, cost);
    if (num(d.valuationCost) !== cost || d.valuationCost === undefined) await patchData(orgId, m.id, { valuationCost: cost });
    d.valuationCost = cost;
  }
  const value = method === 'Standard Cost' ? qty * std : method === 'FIFO' ? layers.reduce((s, l) => s + l.q * l.c, 0) : qty * avg;
  const unit = method === 'Standard Cost' ? std : qty > 1e-9 ? value / qty : avg;
  await patchData(orgId, productId, { averageCost: round2(unit), stockValue: round2(Math.max(0, qty) > 0 ? value : 0) });
  if (!engineContext().skipPost) await postMoves(cu, moves);
}

/** Journal entries for movements, when perpetual valuation is on and the chart of accounts is loaded. */
async function postMoves(cu: CU, moves: RawRecord[]) {
  const inv = cu.org.settings?.inventory;
  if (!inv?.perpetual) return;
  const from = str(inv.perpetualFrom);
  const { post, entryForSource } = await import('@/lib/finance/posting');
  const { ACCOUNT } = await import('@/lib/finance/chart');
  const actor = (await adminContext(cu.org.id)) ?? cu;
  for (const m of moves) {
    const d = m.data;
    if ((from && str(d.moveDate) < from) || isId(d.splitFrom)) continue;
    const amount = round2(num(d.quantity) * num(d.valuationCost));
    const accounts = postingAccounts(str(d.moveType), ACCOUNT);
    if (!accounts || amount <= 0) continue;
    if (await entryForSource(cu.org.id, `StockMove:${m.id}`)) continue;
    await post(actor, {
      source: `StockMove:${m.id}`,
      entryDate: str(d.moveDate) || isoDay(),
      journal: 'General',
      reference: m.name,
      narration: `Stock valuation: ${str(d.moveType)} ${m.name}${str(d.reference) ? ` (${str(d.reference)})` : ''}`,
      lines: [
        { account: accounts[0], debit: amount },
        { account: accounts[1], credit: amount },
      ],
    }).catch((e) => console.error('[inventory] posting', m.name, e));
  }
}

/** Debit and credit ledgers of a movement's valuation entry; null for moves inside the company. */
export function postingAccounts(moveType: string, A: { inventory: string; purchases: string; cogs: string; stockAdjust: string }): [string, string] | null {
  switch (moveType) {
    case 'Goods Receipt':
    case 'Production Output':
      return [A.inventory, A.purchases];
    case 'Return to Vendor':
    case 'Used in Production':
      return [A.purchases, A.inventory];
    case 'Delivery':
      return [A.cogs, A.inventory];
    case 'Customer Return':
      return [A.inventory, A.cogs];
    case 'Adjustment (+)':
      return [A.inventory, A.stockAdjust];
    case 'Adjustment (−)':
    case 'Scrap':
      return [A.stockAdjust, A.inventory];
  }
  return null;
}
