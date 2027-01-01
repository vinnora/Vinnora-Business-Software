/**
 * The stock engine: what is on hand where (by warehouse, location and lot), putaway of incoming
 * goods, lots and serial numbers on receipt, the removal strategy (FIFO, FEFO, LIFO, closest
 * location) for goods going out, transfers between warehouses, stock valuation (AVCO, FIFO,
 * standard) and its journal entries. Server-only.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { sql, type SQL } from 'drizzle-orm';
import { withLock } from '@/lib/db/lock';
import { records } from '@/lib/db/schema';
import { adminContext, isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { INWARD_MOVES, OUTWARD_MOVES } from '@/lib/metadata/inventory-objects';
import { reportError } from '@/lib/ops/report';

export type Values = Record<string, unknown>;

export const eqData = (field: string, value: string) => sql`${records.data}->>${field} = ${value}`;
export const round3 = (n: number) => Math.round(n * 1000) / 1000;
/** Costs per unit keep six decimals (a screw can cost ₹0.004); only totals are rounded to paise. */
export const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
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
  /** Part of a cancellation already under way: the rest of its group is being cancelled too. */
  cancelling?: boolean;
  /** Saved by the manufacturing engine itself: its rules leave the record alone. */
  mfg?: boolean;
  /** Sample data being loaded: made in any order, and kept out of the ledgers. */
  sample?: boolean;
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
/* Enough stock                                                        */
/* ------------------------------------------------------------------ */

const stockKey = (orgId: string, product: string) => `stock:${orgId}:${product}`;

/**
 * Runs work that moves the stock of these products while nobody else moves it. Always taken in the same
 * order, so two pieces of work never wait for each other.
 */
export function withStock<T>(orgId: string, products: unknown[], fn: () => Promise<T>): Promise<T> {
  const ids = [...new Set(products.filter(isId))].sort();
  const next = (i: number): Promise<T> => (i >= ids.length ? fn() : withLock(stockKey(orgId, ids[i]), () => next(i + 1)));
  return next(0);
}

/** What happens when more goes out than is in stock: refused unless the workspace chose otherwise. */
export const belowZero = (cu: CU): 'block' | 'warn' | 'allow' => cu.org.settings?.inventory?.belowZero ?? 'block';

export interface Need {
  product: unknown;
  warehouse: unknown;
  location?: unknown;
  lot?: unknown;
  qty: number;
}

/** What is missing for these needs taken together, in words; null when the stock covers them all. */
export async function shortage(cu: CU, needs: Need[], exclude?: string | null): Promise<string | null> {
  const orgId = cu.org.id;
  const wanted = new Map<string, Need>();
  const add = (n: Need) => {
    const key = [n.product, n.warehouse, str(n.location), str(n.lot)].join('|');
    const have = wanted.get(key);
    if (have) have.qty += n.qty;
    else wanted.set(key, { ...n });
  };
  for (const n of needs) {
    if (!isId(n.product) || !isId(n.warehouse) || !(n.qty > 0)) continue;
    // The place or lot chosen must hold it, and so must the warehouse as a whole.
    if (isId(n.location) || isId(n.lot)) add(n);
    add({ product: n.product, warehouse: n.warehouse, qty: n.qty });
  }
  const out: string[] = [];
  const short = new Set<string>();
  for (const n of wanted.values()) {
    const product = await rawRecord(orgId, 'Product', n.product);
    if (!isStocked(product) || short.has(product!.id)) continue;
    const have = (await quants(orgId, { product: product!.id, warehouse: str(n.warehouse), location: str(n.location), lot: str(n.lot), exclude: exclude ?? undefined })).reduce((s, q) => s + q.qty, 0);
    if (have + 1e-6 >= n.qty) continue;
    short.add(product!.id);
    const wh = await rawRecord(orgId, 'Warehouse', n.warehouse);
    const lot = await rawRecord(orgId, 'StockLot', n.lot);
    const loc = await rawRecord(orgId, 'StorageLocation', n.location);
    const where = [lot && `lot ${lot.name}`, loc?.name, wh?.name].filter(Boolean).join(', ');
    out.push(`${product!.name}: ${round3(Math.max(0, have))} in stock${where ? ` (${where})` : ''}, ${round3(n.qty)} needed`);
  }
  return out.length ? `Not enough stock. ${out.slice(0, 5).join('; ')}${out.length > 5 ? `; and ${out.length - 5} more` : ''}.` : null;
}

/** The shortage, when this workspace refuses to go below zero. */
export async function refuseShort(cu: CU, needs: Need[]): Promise<string | null> {
  return engineContext().sample || belowZero(cu) !== 'block' ? null : shortage(cu, needs);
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
  // What can't be found stays on the first piece (only where going below zero is allowed).
  if (left > 1e-9) pieces[0].take = round3(pieces[0].take + left);
  const [first, ...rest] = pieces;
  const moveGroup = rest.length ? str(d.moveGroup) || move.id : undefined;
  await patchData(cu.org.id, move.id, { moveGroup, quantity: first.take, location: first.q.location || undefined, lot: first.q.lot || undefined });
  const { saveRecord } = await import('@/lib/data/records');
  for (const p of rest) {
    const copy: Values = { ...d, moveGroup, quantity: p.take, location: p.q.location || undefined, lot: p.q.lot || undefined };
    delete copy.pairedMove;
    delete copy.splitFrom;
    await asEngine({ skipAllocate: true }, () => saveRecord(cu, 'StockMove', null, clean(copy), { quiet: true, skipDuplicateCheck: true }));
  }
}

export const clean = (v: Values) => Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== undefined && x !== null && x !== '' && !['name', 'signedQty', 'value', 'signedValue'].includes(k)));

/* ------------------------------------------------------------------ */
/* Rules around a movement                                             */
/* ------------------------------------------------------------------ */

/** What a Done movement says about stock and its value; only notes and the like may change after. */
const FIXED_WHEN_DONE = [
  'product', 'warehouse', 'location', 'lot', 'moveType', 'quantity', 'unit', 'unitCost', 'moveDate', 'batchNo', 'toWarehouse', 'toLocation', 'pairedMove', 'splitFrom', 'moveGroup',
  'purchaseOrder', 'salesOrder', 'workOrder', 'returnOrder', 'unbuildOrder', 'repairOrder', 'rental', 'reference', 'scrapReason',
];
const differs = (a: unknown, b: unknown) => JSON.stringify(a === undefined || a === '' ? null : a) !== JSON.stringify(b === undefined || b === '' ? null : b);

/** Everything that was one movement: the pieces it was split into, and the other side of each transfer. */
async function wholeMovement(orgId: string, id: string): Promise<RawRecord[]> {
  const found = new Map<string, RawRecord>();
  const todo = [id];
  const add = (r: RawRecord | null) => {
    if (r && !found.has(r.id)) {
      found.set(r.id, r);
      todo.push(r.id);
    }
  };
  add(await rawRecord(orgId, 'StockMove', id));
  const groups = new Set<string>();
  while (todo.length) {
    const r = found.get(todo.pop()!);
    if (!r) continue;
    if (isId(r.data.pairedMove)) add(await rawRecord(orgId, 'StockMove', r.data.pairedMove));
    if (isId(r.data.splitFrom)) add(await rawRecord(orgId, 'StockMove', r.data.splitFrom));
    for (const m of await rawRecords(orgId, 'StockMove', eqData('splitFrom', r.id), 1000)) add(m);
    const g = str(r.data.moveGroup);
    if (!g || groups.has(g)) continue;
    groups.add(g);
    for (const m of await rawRecords(orgId, 'StockMove', eqData('moveGroup', g), 5000)) add(m);
  }
  return [...found.values()];
}

/** Before a movement is saved: Done is final, enough stock, putaway location and lot for goods coming in. */
export async function stockMoveBeforeSave(cu: CU, id: string | null, obj: { byApi: Record<string, { label: string }> }, next: Values, before: Values | null, errors: Record<string, string>) {
  const orgId = cu.org.id;
  const ctx = engineContext();
  if (before?.status === 'Done') {
    for (const k of FIXED_WHEN_DONE) if (obj.byApi[k] && differs(next[k], before[k])) errors[k] ||= `${obj.byApi[k].label} can't change: this movement is done. Cancel it and record the right one.`;
    if (next.status !== 'Done' && next.status !== 'Cancelled') errors.status ||= "A done movement can't go back. Cancel it and record the right one.";
    // Goods that came in and have since gone out can't be taken back.
    if (id && next.status === 'Cancelled' && !ctx.cancelling && !ctx.sample && belowZero(cu) === 'block') {
      const back = (await wholeMovement(orgId, id)).filter((m) => m.data.status === 'Done');
      const net = new Map<string, Need>();
      for (const m of back) {
        const key = [m.data.product, m.data.warehouse, str(m.data.location), str(m.data.lot)].join('|');
        const n = net.get(key) ?? { product: m.data.product, warehouse: m.data.warehouse, location: m.data.location, lot: m.data.lot, qty: 0 };
        n.qty += sign(m.data.moveType) * num(m.data.quantity);
        net.set(key, n);
      }
      const short = await shortage(cu, [...net.values()].filter((n) => n.qty > 1e-9));
      if (short) errors.status ||= `These goods have already moved on. ${short}`;
    }
    return;
  }
  if (before?.status === 'Cancelled' && next.status !== 'Cancelled') {
    errors.status ||= 'A cancelled movement stays cancelled. Record a new one.';
    return;
  }
  if (next.status !== 'Done') return;
  const product = await rawRecord(orgId, 'Product', next.product);
  if (!product) return;
  // Pieces of a movement already checked, and what a count found missing, go through.
  if (isOutward(next.moveType) && !ctx.skipAllocate) {
    const short = await refuseShort(cu, [{ product: product.id, warehouse: next.warehouse, location: next.location, lot: next.lot, qty: num(next.quantity) }]);
    if (short) {
      errors.quantity ||= short;
      return;
    }
  }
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
  // One by one, so the next new number sees the one just made.
  const names: string[] = [];
  const ids: string[] = [];
  for (let i = 0; i < qty; i++) {
    names.push(typed[i] ?? (await nextLotName(cu.org.id, product, day, true)));
    ids.push(await lotFor(cu, product, names[i], { moveDate: day, vendor, serial: true }));
  }
  const moveGroup = ids.length > 1 ? str(d.moveGroup) || move.id : undefined;
  await patchData(cu.org.id, move.id, { moveGroup, quantity: 1, lot: ids[0], batchNo: names[0] });
  const { saveRecord } = await import('@/lib/data/records');
  for (let i = 1; i < ids.length; i++) {
    await asEngine({ skipAllocate: true }, () => saveRecord(cu, 'StockMove', null, clean({ ...d, moveGroup, quantity: 1, lot: ids[i], batchNo: names[i] }), { quiet: true, skipDuplicateCheck: true }));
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
  let gone: RawRecord[] = [];
  if (doneNow) {
    let move = await rawRecord(orgId, 'StockMove', id);
    if (!move) return;
    if (!ctx.skipAllocate && !ctx.sample && isOutward(move.data.moveType) && belowZero(cu) === 'warn') await warnShort(cu, move, product);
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
    // The other pieces and the other side of a transfer go with it; the last step values them together.
    if (ctx.cancelling) return recount(cu, saved);
    gone = await wholeMovement(orgId, id);
    const { saveRecord } = await import('@/lib/data/records');
    for (const m of gone) {
      if (m.data.status === 'Done') await asEngine({ skipAllocate: true, cancelling: true }, () => saveRecord(cu, 'StockMove', m.id, { status: 'Cancelled' }, { quiet: true, skipDuplicateCheck: true }));
    }
  }
  await revalue(cu, product.id, gone);
  await recount(cu, saved);
}

/** Goods went out that the stock does not show: a to-do for whoever runs the warehouse. */
async function warnShort(cu: CU, move: RawRecord, product: RawRecord) {
  const d = move.data;
  const short = await shortage(cu, [{ product: product.id, warehouse: d.warehouse, location: d.location, lot: d.lot, qty: num(d.quantity) }], move.id);
  if (!short) return;
  const wh = await rawRecord(cu.org.id, 'Warehouse', d.warehouse);
  const { isRefusal, saveRecord } = await import('@/lib/data/records');
  await saveRecord(
    cu,
    'FollowUp',
    null,
    { name: `${product.name} went below zero (${move.name}). ${short}`.slice(0, 255), type: 'To-do', status: 'Open', priority: 'High', dueDate: isoDay(), relatedObject: 'StockMove', relatedId: move.id, ownerId: isId(wh?.data.manager) ? wh!.data.manager : cu.user.id },
    { quiet: true, skipDuplicateCheck: true },
  ).catch((e) => {
    if (!isRefusal(e)) throw e;
    reportError('inventory', e, `below zero to-do ${move.name}`);
  });
}

async function recount(cu: CU, saved: Values) {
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
 * Valued At, the product's valuation cost and stock value, and brings the ledgers in line (when
 * perpetual valuation is on): an entry for each new movement, and one for what this changes in the value
 * of movements already in the books (a back-dated receipt, a landed cost, a new cost price).
 * `gone` are movements just cancelled.
 */
export async function revalue(cu: CU, productId: string, gone: RawRecord[] = []) {
  return withStock(cu.org.id, [productId], () => revalueNow(cu, productId, gone));
}

async function revalueNow(cu: CU, productId: string, gone: RawRecord[]) {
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
  const from = str(cu.org.settings?.inventory?.perpetualFrom);
  // The value of the stock in rupees and paise: each movement adds or takes its rounded amount, so the
  // total is always the sum of what the movements are worth.
  let total = 0;
  const worthOf = new Map<string, number>();
  // What only stock below zero leaves over: sold at one cost, then received at another.
  let variance = 0;
  for (const m of moves) {
    const d = m.data;
    const was = qty;
    const q = num(d.quantity);
    let cost: number;
    if (sign(d.moveType) > 0) {
      if (method === 'Standard Cost') cost = std;
      else if (str(d.moveType) === 'Transfer In' && costOf.has(str(d.pairedMove))) cost = costOf.get(str(d.pairedMove))!;
      else if (str(d.moveType) === 'Customer Return' || !(num(d.unitCost) > 0)) cost = (qty > 0 ? avg : 0) || num(d.unitCost) || std;
      else cost = num(d.unitCost);
      if (method !== 'Standard Cost' && str(d.moveType) !== 'Transfer In') cost += num(d.landedUnitCost);
      cost = round6(cost);
      const pairWorth = str(d.moveType) === 'Transfer In' ? worthOf.get(str(d.pairedMove)) : undefined;
      const worth = pairWorth ?? round2(q * cost);
      worthOf.set(m.id, worth);
      total = round2(total + worth);
      qty += q;
      if (was < -1e-9) {
        const real = round2(qty * cost);
        if (!from || str(d.moveDate) >= from) variance = round2(variance + real - total);
        total = real;
      }
      if (qty > 1e-9) avg = was > 1e-9 ? total / qty : cost;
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
      // The last of the stock takes all that is left of its value.
      const worth = Math.abs(qty) <= 1e-9 && was > 1e-9 ? total : round2(q * cost);
      worthOf.set(m.id, worth);
      total = round2(total - worth);
      if (Math.abs(qty) <= 1e-9) qty = 0;
      if (qty <= 1e-9) avg = qty < -1e-9 ? avg : 0;
    }
    cost = round6(cost);
    costOf.set(m.id, cost);
    if (num(d.valuationCost) !== cost || d.valuationCost === undefined) await patchData(orgId, m.id, { valuationCost: cost });
    d.valuationCost = cost;
  }
  const unit = method === 'Standard Cost' ? std : qty > 1e-9 ? total / qty : avg;
  await patchData(orgId, productId, { averageCost: round6(unit), stockValue: qty > 1e-9 ? total : 0 });
  if (!engineContext().skipPost) await postMoves(cu, product, moves, worthOf, gone.filter((m) => m.data.product === productId), variance);
}

/** What the ledgers already hold for a movement: its own entry, and with later changes of its value. */
async function bookedFor(orgId: string, m: RawRecord): Promise<{ entry: number; value: number }> {
  if (m.data.bookedValue !== undefined) return { entry: num(m.data.bookedEntry), value: num(m.data.bookedValue) };
  // Posted before these amounts were kept: read them from the entry. Its landed cost had an entry of its own.
  const { entryForSource } = await import('@/lib/finance/posting');
  const e = await entryForSource(orgId, `StockMove:${m.id}`);
  if (!e || e.data.status !== 'Posted') return { entry: 0, value: 0 };
  const lines = await rawRecords(orgId, 'JournalLine', eqData('journalEntry', e.id), 10);
  const entry = round2(lines.reduce((s, l) => s + num(l.data.debit), 0));
  let landed = 0;
  if (num(m.data.landedUnitCost) && isId(m.data.purchaseOrder)) {
    for (const c of await rawRecords(orgId, 'LandedCost', eqData('purchaseOrder', m.data.purchaseOrder), 200)) {
      const own = await entryForSource(orgId, `LandedCost:${c.id}`);
      if (own?.data.status === 'Posted') landed = round2(num(m.data.quantity) * num(m.data.landedUnitCost));
    }
  }
  return { entry, value: round2(entry + landed) };
}

/** Journal entries for movements, when perpetual valuation is on and the chart of accounts is loaded. */
async function postMoves(cu: CU, product: RawRecord, moves: RawRecord[], worthOf: Map<string, number>, gone: RawRecord[], variance: number) {
  const inv = cu.org.settings?.inventory;
  if (!inv?.perpetual || engineContext().sample) return;
  const orgId = cu.org.id;
  const from = str(inv.perpetualFrom);
  const { post, unpost } = await import('@/lib/finance/posting');
  const { isSample } = await import('@/lib/finance/issued');
  const { ACCOUNT } = await import('@/lib/finance/chart');
  const { isRefusal } = await import('@/lib/data/records');
  // Books closed for the day of an old movement don't stop today's work: its entry waits for them to open.
  // Anything else going wrong undoes the movement with its entry.
  const refused = (what: string, name: string) => (e: unknown) => {
    if (!isRefusal(e)) throw e;
    reportError('inventory', e, `${what} ${name}`);
    return null;
  };
  const actor = (await adminContext(orgId)) ?? cu;
  const paired = new Set(moves.map((m) => str(m.data.pairedMove)).filter(Boolean));
  const accountsOf = (m: RawRecord): [string, string] | null => {
    const d = m.data;
    if (!str(d.moveType).startsWith('Transfer')) return postingAccounts(str(d.moveType), ACCOUNT);
    // A transfer recorded with one side only takes goods off the books, or puts them on.
    if (isId(d.pairedMove) || paired.has(m.id) || isId(d.toWarehouse) || isId(d.toLocation)) return null;
    return d.moveType === 'Transfer In' ? [ACCOUNT.inventory, ACCOUNT.stockAdjust] : [ACCOUNT.stockAdjust, ACCOUNT.inventory];
  };
  // Changes to the value of stock, by the ledger on the other side.
  const changes = new Map<string, number>();
  const change = (account: string, amount: number) => changes.set(account, round2((changes.get(account) ?? 0) + amount));
  const other = (a: [string, string]) => (a[0] === ACCOUNT.inventory ? a[1] : a[0]);
  const marks: [string, Record<string, unknown>][] = [];

  for (const m of gone) {
    const accounts = accountsOf(m);
    if (!accounts) continue;
    const booked = await bookedFor(orgId, m);
    await unpost(orgId, `StockMove:${m.id}`);
    if (booked.value !== booked.entry) change(other(accounts), -sign(m.data.moveType) * round2(booked.value - booked.entry));
    if (booked.value || booked.entry) marks.push([m.id, { bookedEntry: 0, bookedValue: 0 }]);
  }
  for (const m of moves) {
    const d = m.data;
    if ((from && str(d.moveDate) < from) || isSample(cu, m.id)) continue;
    const accounts = accountsOf(m);
    const amount = worthOf.get(m.id) ?? 0;
    if (!accounts) continue;
    const booked = await bookedFor(orgId, m);
    const known = d.bookedValue !== undefined;
    // A piece moved to another package shares the entry of the movement it came from.
    if (booked.entry || known || isId(d.splitFrom)) {
      if (booked.value !== amount) change(other(accounts), sign(d.moveType) * round2(amount - booked.value));
      if (booked.value !== amount || !known) marks.push([m.id, { bookedEntry: booked.entry, bookedValue: amount }]);
      continue;
    }
    if (amount <= 0) continue;
    const posted = await post(actor, {
      source: `StockMove:${m.id}`,
      entryDate: str(d.moveDate) || isoDay(),
      journal: 'General',
      reference: m.name,
      narration: `Stock valuation: ${str(d.moveType)} ${m.name}${str(d.reference) ? ` (${str(d.reference)})` : ''}`,
      lines: [
        { account: accounts[0], debit: amount },
        { account: accounts[1], credit: amount },
      ],
    }).catch(refused('[inventory] posting', m.name));
    if (posted) await patchData(orgId, m.id, { bookedEntry: amount, bookedValue: amount });
  }

  const known = num(product.data.bookedVariance);
  if (variance !== known) change(ACCOUNT.stockAdjust, round2(variance - known));
  const lines = [...changes.entries()].filter(([, v]) => v !== 0);
  if (lines.length) {
    const sum = round2(lines.reduce((s, [, v]) => s + v, 0));
    const posted = await post(actor, {
      source: `StockValue:${product.id}:${crypto.randomUUID()}`,
      entryDate: isoDay(),
      journal: 'General',
      reference: product.name.slice(0, 200),
      narration: `Stock revalued: ${product.name}`,
      lines: [
        ...(sum ? [sum > 0 ? { account: ACCOUNT.inventory, debit: sum } : { account: ACCOUNT.inventory, credit: -sum }] : []),
        ...lines.map(([account, v]) => (v > 0 ? { account, credit: v } : { account, debit: -v })),
      ],
    }).catch(refused('[inventory] revaluation', product.name));
    // Not in the books: the next movement tries again.
    if (!posted) return;
  }
  for (const [id, patch] of marks) await patchData(orgId, id, patch);
  if (variance !== known) await patchData(orgId, product.id, { bookedVariance: variance });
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
