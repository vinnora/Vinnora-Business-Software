/**
 * The manufacturing engine: confirming a work order (components from the bill of materials,
 * operations from the routing, sub-assembly work orders, component availability, planned cost and
 * schedule), producing (consuming components, the finished goods with their lot and cost), changing
 * what was consumed after the fact, unbuilding, repairs and engineering changes. Server-only.
 */
import { isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { unitInfo } from '@/lib/sales/fulfil';
import { withLock } from '@/lib/db/lock';
import { asEngine, eqData, onHand, refuseShort, revalue, round3, round6, withStock, type Values } from '@/lib/inventory/stock';

export const OPEN_WO = ['Confirmed', 'Materials Issued', 'In Progress'];
const MAKE_TYPES = ['Manufacture', 'Job Work (Subcontract)', ''];

/** Values without blanks (keeps the name, unlike the stock helper). */
export const keep = (v: Values) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null && x !== ''));

/** Saves as the engine: manufacturing rules leave the record alone. */
export async function engineSave(cu: CU, object: string, id: string | null, v: Values) {
  const { saveRecord } = await import('@/lib/data/records');
  return asEngine({ mfg: true }, () => saveRecord(cu, object, id, keep(v), { quiet: true, skipDuplicateCheck: true }));
}
/** Saves with the usual rules (stock movements, so the stock engine runs). */
async function save(cu: CU, object: string, id: string | null, v: Values) {
  const { saveRecord } = await import('@/lib/data/records');
  return saveRecord(cu, object, id, keep(v), { quiet: true, skipDuplicateCheck: true });
}

export const costOf = (p: RawRecord | null) => num(p?.data.averageCost) || num(p?.data.costPrice);

async function firstWarehouse(orgId: string) {
  return (await rawRecords(orgId, 'Warehouse', undefined, 50)).find((w) => w.data.isActive !== false)?.id ?? '';
}

/** The bill of materials to make a product with: the one given, else its active manufacturing BOM of the latest version. */
export async function bomFor(orgId: string, productId: unknown, bomId?: unknown): Promise<RawRecord | null> {
  if (isId(bomId)) return rawRecord(orgId, 'BillOfMaterials', bomId);
  if (!isId(productId)) return null;
  const boms = (await rawRecords(orgId, 'BillOfMaterials', eqData('product', productId), 50)).filter((b) => b.data.isActive !== false && MAKE_TYPES.includes(str(b.data.bomType)));
  return boms.sort((a, b) => (num(b.data.version) || 1) - (num(a.data.version) || 1))[0] ?? null;
}

export interface Need {
  product: RawRecord;
  qty: number; // in the component's stock unit
  operationSeq: number;
  line: RawRecord;
}

/** Components to make `qty` of a product with a BOM, in their stock units, scrap allowance included; variant-only lines filtered. */
export async function explode(orgId: string, bom: RawRecord, qty: number, product?: RawRecord | null): Promise<Need[]> {
  const batch = num(bom.data.batchQty) || 1;
  const variant = str(product?.data.variantValues).toLowerCase();
  const out: Need[] = [];
  for (const l of (await rawRecords(orgId, 'BomLine', eqData('bom', bom.id), 500)).sort((a, b) => num(a.data.operationSeq) - num(b.data.operationSeq) || a.name.localeCompare(b.name))) {
    const only = str(l.data.forVariant).toLowerCase().trim();
    if (only && !variant.includes(only)) continue;
    const comp = await rawRecord(orgId, 'Product', l.data.component);
    if (!comp) continue;
    const { per } = await unitInfo(orgId, comp, l.data.unit);
    out.push({ product: comp, qty: round3(num(l.data.quantity) * (1 + num(l.data.scrapPct) / 100) * (qty / batch) * per), operationSeq: num(l.data.operationSeq), line: l });
  }
  return out;
}

export const components = async (orgId: string, woId: string) => (await rawRecords(orgId, 'WorkOrderComponent', eqData('workOrder', woId), 1000)).sort((a, b) => a.name.localeCompare(b.name));
export const operations = async (orgId: string, woId: string) => (await rawRecords(orgId, 'MfgOperation', eqData('workOrder', woId), 200)).sort((a, b) => num(a.data.sequence) - num(b.data.sequence) || a.name.localeCompare(b.name));

/** Minutes an operation takes for a quantity at a work center: fixed + setup + cleanup + per unit, slowed by the efficiency. */
export function operationMinutes(ro: RawRecord, wc: RawRecord | null, qty: number) {
  const eff = num(wc?.data.efficiency) || 100;
  return Math.max(1, Math.ceil(num(ro.data.fixedMinutes) + num(wc?.data.setupMinutes) + num(wc?.data.cleanupMinutes) + (num(ro.data.minutesPerUnit) * qty * 100) / eff));
}

/* ------------------------------------------------------------------ */
/* Confirm                                                             */
/* ------------------------------------------------------------------ */

/**
 * A work order confirmed: components to use from its BOM, operations from its routing (the work
 * order's own, else the BOM's), sub-assembly work orders for components short of stock that are
 * made in-house, availability, planned cost and its place in the schedule.
 */
export async function confirmWorkOrder(cu: CU, woId: string) {
  const orgId = cu.org.id;
  const wo = await rawRecord(orgId, 'WorkOrder', woId);
  if (!wo) return;
  const product = await rawRecord(orgId, 'Product', wo.data.product);
  const bom = await bomFor(orgId, wo.data.product, wo.data.bom);
  const qty = num(wo.data.quantity);
  const patch: Values = {};
  if (bom && !isId(wo.data.bom)) patch.bom = bom.id;
  if (bom) patch.bomRevision = `${str(bom.data.revision) || 'A'}${num(bom.data.version) > 1 ? ` (version ${num(bom.data.version)})` : ''}`;
  if (!isId(wo.data.warehouse)) patch.warehouse = (await firstWarehouse(orgId)) || undefined;

  let plannedMaterial = 0;
  const existing = await components(orgId, woId);
  if (!existing.length && bom) {
    for (const n of await explode(orgId, bom, qty, product)) {
      await engineSave(cu, 'WorkOrderComponent', null, { workOrder: woId, product: n.product.id, plannedQty: n.qty, consumedQty: 0, unit: n.product.data.unit, operationSeq: n.operationSeq || undefined, unitCost: round2(costOf(n.product)) });
      plannedMaterial += n.qty * costOf(n.product);
    }
  } else for (const c of existing) plannedMaterial += num(c.data.plannedQty) * (num(c.data.unitCost) || costOf(await rawRecord(orgId, 'Product', c.data.product)));

  let plannedOps = 0;
  const ops = await operations(orgId, woId);
  const routingId = isId(wo.data.routing) ? wo.data.routing : bom?.data.routing;
  if (!ops.length && isId(routingId)) {
    const ros = (await rawRecords(orgId, 'RoutingOperation', eqData('routing', routingId), 100)).sort((a, b) => num(a.data.sequence) - num(b.data.sequence));
    for (const [i, ro] of ros.entries()) {
      const wc = await rawRecord(orgId, 'WorkCenter', ro.data.workCenter);
      const minutes = operationMinutes(ro, wc, qty);
      const wait = ro.data.waitForPrevious !== false;
      await engineSave(cu, 'MfgOperation', null, {
        name: ro.name,
        workOrder: woId,
        sequence: num(ro.data.sequence) || (i + 1) * 10,
        workCenter: ro.data.workCenter,
        routingOperation: ro.id,
        status: i === 0 || !wait ? 'Ready' : 'Waiting',
        qtyToDo: qty,
        qtyDone: 0,
        plannedMinutes: minutes,
        costPerHour: num(wc?.data.costPerHour) || undefined,
        waitForPrevious: wait,
        worksheetUrl: ro.data.worksheetUrl || bom?.data.documentUrl,
        instructions: ro.data.instructions,
        steps: ro.data.steps,
        stepsDone: 0,
      });
      plannedOps += (minutes / 60) * num(wc?.data.costPerHour);
    }
  } else if (ops.length) for (const o of ops) plannedOps += (num(o.data.plannedMinutes) / 60) * num(o.data.costPerHour);
  else if (bom) plannedOps = (num(bom.data.labourCost) * qty) / (num(bom.data.batchQty) || 1);

  patch.plannedMaterialCost = round2(plannedMaterial);
  patch.plannedOperationCost = round2(plannedOps);
  await patchData(orgId, woId, patch);
  await subAssemblies(cu, woId);
  await checkComponents(cu, woId);
  const { scheduleWorkOrder } = await import('./schedule');
  await scheduleWorkOrder(cu, woId);
}

/** Products made further up the chain of work orders this one is for (to stop a loop). */
async function ancestors(orgId: string, wo: RawRecord) {
  const out = new Set<string>([str(wo.data.product)]);
  let cur: RawRecord | null = wo;
  for (let i = 0; i < 20 && cur && isId(cur.data.parentWorkOrder); i++) {
    cur = await rawRecord(orgId, 'WorkOrder', cur.data.parentWorkOrder);
    if (cur) out.add(str(cur.data.product));
  }
  return out;
}

/** Still to consume by other open work orders, per product. */
async function committed(orgId: string, exceptWo: string) {
  const out = new Map<string, number>();
  for (const w of await rawRecords(orgId, 'WorkOrder', undefined, 5000)) {
    if (w.id === exceptWo || !OPEN_WO.includes(str(w.data.status))) continue;
    for (const c of await components(orgId, w.id)) out.set(str(c.data.product), (out.get(str(c.data.product)) ?? 0) + Math.max(0, num(c.data.plannedQty) - num(c.data.consumedQty)));
  }
  return out;
}

/** Multi-level bills of materials: a sub-assembly short of stock with its own BOM gets a work order of its own, due when this one starts. */
async function subAssemblies(cu: CU, woId: string) {
  const orgId = cu.org.id;
  const wo = await rawRecord(orgId, 'WorkOrder', woId);
  if (!wo) return;
  const chain = await ancestors(orgId, wo);
  const wh = str(wo.data.componentWarehouse) || str(wo.data.warehouse);
  const lines = await components(orgId, woId);
  if (!lines.length) return;
  const children = await rawRecords(orgId, 'WorkOrder', eqData('parentWorkOrder', woId), 100);
  const others = await committed(orgId, woId);
  for (const c of lines) {
    const pid = str(c.data.product);
    if (chain.has(pid) || children.some((w) => w.data.product === pid)) continue;
    const sub = await bomFor(orgId, pid);
    if (!sub || str(sub.data.bomType) === 'Kit / Assembly') continue;
    const need = Math.max(0, num(c.data.plannedQty) - num(c.data.consumedQty));
    const free = (await onHand(orgId, pid, wh || undefined)) - (others.get(pid) ?? 0);
    const short = round3(need - Math.max(0, free));
    if (short <= 0) continue;
    const { saveRecord } = await import('@/lib/data/records');
    await saveRecord(
      cu,
      'WorkOrder',
      null,
      keep({
        product: pid,
        bom: sub.id,
        quantity: short,
        warehouse: wh || undefined,
        parentWorkOrder: woId,
        salesOrder: wo.data.salesOrder,
        priority: wo.data.priority,
        plannedEnd: wo.data.plannedStart,
        origin: `Work order ${wo.name}`,
        status: 'Confirmed',
      }),
      { quiet: true, skipDuplicateCheck: true },
    );
  }
}

/** Whether the components still to consume are in stock: All, Partly or Not Available. */
export async function checkComponents(cu: CU, woId: string) {
  const orgId = cu.org.id;
  const wo = await rawRecord(orgId, 'WorkOrder', woId);
  if (!wo) return null;
  const wh = str(wo.data.componentWarehouse) || str(wo.data.warehouse);
  let all = true;
  let some = false;
  let any = false;
  for (const c of await components(orgId, woId)) {
    const left = num(c.data.plannedQty) - num(c.data.consumedQty);
    if (left <= 1e-9) continue;
    any = true;
    const have = await onHand(orgId, str(c.data.product), wh || undefined);
    if (have + 1e-9 >= left) some = true;
    else {
      all = false;
      if (have > 0) some = true;
    }
  }
  const status = !any || all ? 'All Available' : some ? 'Partly Available' : 'Not Available';
  if (wo.data.componentStatus !== status) await patchData(orgId, woId, { componentStatus: status });
  return status;
}

/* ------------------------------------------------------------------ */
/* Produce                                                             */
/* ------------------------------------------------------------------ */

/** Value of the components a work order has consumed (less what was given back). */
async function materialValue(orgId: string, woId: string) {
  let v = 0;
  for (const m of await rawRecords(orgId, 'StockMove', eqData('workOrder', woId), 5000)) {
    if (m.data.status !== 'Done') continue;
    const val = num(m.data.quantity) * (num(m.data.valuationCost) || num(m.data.unitCost));
    if (m.data.moveType === 'Used in Production') v += val;
    if (m.data.moveType === 'Adjustment (+)') v -= val;
  }
  return round2(v);
}

/** Cost of the time logged on a work order's operations (or the BOM's labour when it has none). */
async function operationValue(orgId: string, wo: RawRecord, producedQty: number) {
  const ops = await operations(orgId, wo.id);
  if (ops.length) return round2(ops.reduce((s, o) => s + (num(o.data.actualMinutes) / 60) * num(o.data.costPerHour), 0));
  const bom = await rawRecord(orgId, 'BillOfMaterials', wo.data.bom);
  return round2((num(bom?.data.labourCost) * producedQty) / (num(bom?.data.batchQty) || 1));
}

/** Value already put into stock as finished goods by a work order. */
async function outputValue(orgId: string, woId: string) {
  return round2(
    (await rawRecords(orgId, 'StockMove', eqData('workOrder', woId), 5000))
      .filter((m) => m.data.status === 'Done' && m.data.moveType === 'Production Output')
      .reduce((s, m) => s + num(m.data.quantity) * num(m.data.unitCost), 0),
  );
}

export interface ProduceInput {
  qty: number;
  lot?: string;
  /** Quantities to consume per component line instead of the proportional share. */
  consume?: Record<string, number>;
}

/**
 * Records production: components consumed (their share of the quantity, or what is entered), the
 * finished goods into stock at the cost of the material and time so far, with their lot or serial
 * numbers. Done when the whole quantity is made.
 */
export async function produce(cu: CU, woId: string, input: ProduceInput, force = false): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  // One at a time: two people recording the same order each add to what the other made.
  return withLock(`work-order:${cu.org.id}:${woId}`, async () => {
    const wo = await rawRecord(cu.org.id, 'WorkOrder', woId);
    const used = (await components(cu.org.id, woId)).map((c) => c.data.product);
    return withStock(cu.org.id, [wo?.data.product, ...used], () => produceNow(cu, woId, input, force));
  });
}

/** What making this quantity takes from each component line: what is entered, else its share. */
function shareOf(c: RawRecord, made: number, total: number, given?: number) {
  return given !== undefined ? round3(Math.max(0, num(given))) : Math.max(0, round3((num(c.data.plannedQty) * Math.min(made, total)) / total - num(c.data.consumedQty)));
}

/** Why this much of a work order (the rest of it, unless told) can't be made from what is in stock; null when it can. */
export async function componentsShort(cu: CU, woId: string, wo: Values, qty?: number) {
  const total = num(wo.quantity);
  const warehouse = str(wo.componentWarehouse) || str(wo.warehouse) || (await firstWarehouse(cu.org.id));
  if (!(total > 0)) return null;
  const made = qty === undefined ? total : num(wo.producedQty) + qty;
  return refuseShort(cu, (await components(cu.org.id, woId)).map((c) => ({ product: c.data.product, warehouse, lot: c.data.lot, qty: shareOf(c, made, total) })));
}

async function produceNow(cu: CU, woId: string, input: ProduceInput, force: boolean): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const orgId = cu.org.id;
  const wo = await rawRecord(orgId, 'WorkOrder', woId);
  if (!wo) return { ok: false, error: 'Work order not found' };
  if (!force && !OPEN_WO.includes(str(wo.data.status))) return { ok: false, error: `A ${str(wo.data.status).toLowerCase() || 'draft'} work order can't produce; confirm it first` };
  // Closed by hand: what is still left now, whatever was left when the button was pressed.
  const qty = round3(force ? Math.min(num(input.qty), num(wo.data.quantity) - num(wo.data.producedQty)) : num(input.qty));
  if (!(qty > 0)) return force ? { ok: true, message: 'Everything is already made' } : { ok: false, error: 'Enter the quantity made' };
  const product = await rawRecord(orgId, 'Product', wo.data.product);
  if (!product) return { ok: false, error: 'The product is missing' };
  const total = num(wo.data.quantity) || qty;
  const produced = num(wo.data.producedQty);
  const fgWh = str(wo.data.warehouse) || (await firstWarehouse(orgId));
  if (!fgWh) return { ok: false, error: 'Add a warehouse first' };
  const compWh = str(wo.data.componentWarehouse) || fgWh;
  const day = isoDay();

  const use = (await components(orgId, woId)).map((c) => ({ c, q: shareOf(c, produced + qty, total, input.consume?.[c.id]) })).filter((x) => x.q > 0);
  // Every component is there, or nothing is taken.
  const short = await refuseShort(cu, use.map(({ c, q }) => ({ product: c.data.product, warehouse: compWh, lot: c.data.lot, qty: q })));
  if (short) return { ok: false, error: short };

  for (const { c, q } of use) {
    await save(cu, 'StockMove', null, { product: c.data.product, warehouse: compWh, moveType: 'Used in Production', quantity: q, unit: c.data.unit, lot: c.data.lot, moveDate: day, status: 'Done', workOrder: woId, reference: wo.name });
    const value = (await rawRecords(orgId, 'StockMove', eqData('workOrder', woId), 5000)).filter((m) => m.data.status === 'Done' && m.data.moveType === 'Used in Production' && m.data.product === c.data.product);
    const vq = value.reduce((s, m) => s + num(m.data.quantity), 0);
    const vv = value.reduce((s, m) => s + num(m.data.quantity) * num(m.data.valuationCost), 0);
    await patchData(orgId, c.id, { consumedQty: round3(num(c.data.consumedQty) + q), unitCost: vq > 0 ? round6(vv / vq) : c.data.unitCost });
  }

  const newProduced = round3(produced + qty);
  const material = await materialValue(orgId, woId);
  const ops = await operationValue(orgId, wo, newProduced);
  const cost = Math.max(0, material + ops - (await outputValue(orgId, woId)));

  // Lot or serial numbers for tracked products.
  const tracking = str(product.data.tracking);
  let batchNo = str(input.lot).trim() || str(wo.data.lotNumber).trim();
  if (!batchNo && tracking === 'Lot') batchNo = wo.name;
  if (tracking === 'Serial Number' && !batchNo.includes(',')) {
    const base = batchNo || wo.name;
    const n = Math.round(qty);
    batchNo = Array.from({ length: n }, (_, i) => `${base}-${String(Math.round(produced) + i + 1).padStart(3, '0')}`).join(',');
  }
  const { id: moveId } = await save(cu, 'StockMove', null, {
    product: product.id,
    warehouse: fgWh,
    moveType: 'Production Output',
    quantity: qty,
    unit: product.data.unit,
    unitCost: round6(cost / qty) || undefined,
    batchNo: tracking === 'Lot' || tracking === 'Serial Number' ? batchNo : undefined,
    moveDate: day,
    status: 'Done',
    workOrder: woId,
    reference: wo.name,
  });
  const out = await rawRecord(orgId, 'StockMove', moveId);
  const done = newProduced + 1e-9 >= total;
  await engineSave(cu, 'WorkOrder', woId, { producedQty: newProduced, status: done ? 'Done' : 'In Progress', ...(done ? { actualEnd: day } : {}) });
  await patchData(orgId, woId, { materialCost: material, operationCost: ops, costBooked: ops, startedOn: str(wo.data.startedOn) || day, finishedLot: isId(wo.data.finishedLot) ? undefined : isId(out?.data.lot) ? out!.data.lot : undefined });
  if (done) {
    const { closeOperation } = await import('./shopfloor');
    for (const o of await operations(orgId, woId)) if (!['Done', 'Cancelled'].includes(str(o.data.status))) await closeOperation(cu, o.id, 'Done');
  }
  if (isId(wo.data.parentWorkOrder)) await checkComponents(cu, wo.data.parentWorkOrder);
  return { ok: true, message: done ? `Made ${newProduced} ${str(product.data.unit)}: work order done` : `Made ${qty} more (${newProduced} of ${total})` };
}

/**
 * A component line changed by hand on a work order in progress or done (or added to it): the
 * difference is consumed or given back, and a finished work order's goods take the new cost.
 */
export async function componentChanged(cu: CU, lineId: string, saved: Values, before: Values | null) {
  const orgId = cu.org.id;
  const wo = await rawRecord(orgId, 'WorkOrder', saved.workOrder);
  if (!wo || !['In Progress', 'Done', 'Materials Issued'].includes(str(wo.data.status))) return;
  const delta = round3(num(saved.consumedQty) - num(before?.consumedQty));
  if (Math.abs(delta) < 1e-9) return;
  const wh = str(wo.data.componentWarehouse) || str(wo.data.warehouse) || (await firstWarehouse(orgId));
  const product = await rawRecord(orgId, 'Product', saved.product);
  const day = isoDay();
  const before$ = await materialValue(orgId, wo.id);
  if (delta > 0) await save(cu, 'StockMove', null, { product: saved.product, warehouse: wh, moveType: 'Used in Production', quantity: delta, unit: saved.unit || product?.data.unit, lot: saved.lot, moveDate: day, status: 'Done', workOrder: wo.id, reference: wo.name });
  else await save(cu, 'StockMove', null, { product: saved.product, warehouse: wh, moveType: 'Adjustment (+)', quantity: -delta, unit: saved.unit || product?.data.unit, unitCost: num(saved.unitCost) || costOf(product) || undefined, lot: saved.lot, moveDate: day, status: 'Done', workOrder: wo.id, reference: `${wo.name}: unused, back to stock` });
  if (!num(saved.unitCost)) await patchData(orgId, lineId, { unitCost: round6(costOf(product)) });
  const after = await materialValue(orgId, wo.id);
  await patchData(orgId, wo.id, { materialCost: after });
  // Finished goods already made take the difference in their cost.
  const diff = round2(after - before$);
  const outs = (await rawRecords(orgId, 'StockMove', eqData('workOrder', wo.id), 5000)).filter((m) => m.data.status === 'Done' && m.data.moveType === 'Production Output');
  const last = outs.sort((a, b) => b.name.localeCompare(a.name))[0];
  if (last && Math.abs(diff) > 0.001) {
    await patchData(orgId, last.id, { unitCost: round6(Math.max(0, num(last.data.unitCost) + diff / num(last.data.quantity))) });
    await revalue(cu, str(last.data.product));
  }
  await checkComponents(cu, wo.id);
}

/** Cancelled: open operations are cancelled with their running time logs closed. */
export async function cancelWorkOrder(cu: CU, woId: string) {
  const { closeOperation } = await import('./shopfloor');
  for (const o of await operations(cu.org.id, woId)) if (!['Done', 'Cancelled'].includes(str(o.data.status))) await closeOperation(cu, o.id, 'Cancelled');
}

/** Quantity changed before anything was made: components and operation times follow. */
export async function rescale(cu: CU, woId: string, from: number, to: number) {
  const orgId = cu.org.id;
  if (!(from > 0) || !(to > 0) || from === to) return;
  const f = to / from;
  for (const c of await components(orgId, woId)) await patchData(orgId, c.id, { plannedQty: round3(num(c.data.plannedQty) * f) });
  for (const o of await operations(orgId, woId)) {
    const ro = await rawRecord(orgId, 'RoutingOperation', o.data.routingOperation);
    const wc = await rawRecord(orgId, 'WorkCenter', o.data.workCenter);
    await patchData(orgId, o.id, { qtyToDo: to, plannedMinutes: ro ? operationMinutes(ro, wc, to) : Math.ceil(num(o.data.plannedMinutes) * f) });
  }
  const wo = await rawRecord(orgId, 'WorkOrder', woId);
  await patchData(orgId, woId, { plannedMaterialCost: round2(num(wo?.data.plannedMaterialCost) * f), plannedOperationCost: round2(num(wo?.data.plannedOperationCost) * f) });
  await checkComponents(cu, woId);
  const { scheduleWorkOrder } = await import('./schedule');
  await scheduleWorkOrder(cu, woId);
}

/* ------------------------------------------------------------------ */
/* Unbuild                                                             */
/* ------------------------------------------------------------------ */

/** Takes products apart: the product out of stock, its components back in at its value, split by their cost. */
export async function unbuild(cu: CU, id: string) {
  const orgId = cu.org.id;
  const ub = await rawRecord(orgId, 'UnbuildOrder', id);
  if (!ub) return;
  const product = await rawRecord(orgId, 'Product', ub.data.product);
  if (!product) return;
  const qty = num(ub.data.quantity);
  const wh = str(ub.data.warehouse);
  const day = isoDay();
  await save(cu, 'StockMove', null, { product: product.id, warehouse: wh, moveType: 'Used in Production', quantity: qty, unit: product.data.unit, lot: ub.data.lot, moveDate: day, status: 'Done', unbuildOrder: id, reference: ub.name });
  const value = (await rawRecords(orgId, 'StockMove', eqData('unbuildOrder', id), 500)).filter((m) => m.data.moveType === 'Used in Production').reduce((s, m) => s + num(m.data.quantity) * num(m.data.valuationCost), 0);
  // What comes back: what the work order consumed per unit made, else the BOM.
  const parts: { product: RawRecord; qty: number }[] = [];
  const wo = await rawRecord(orgId, 'WorkOrder', ub.data.workOrder);
  if (wo && num(wo.data.producedQty) > 0) {
    for (const c of await components(orgId, wo.id)) {
      const p = await rawRecord(orgId, 'Product', c.data.product);
      if (p && num(c.data.consumedQty) > 0) parts.push({ product: p, qty: round3((num(c.data.consumedQty) / num(wo.data.producedQty)) * qty) });
    }
  } else {
    const bom = await bomFor(orgId, product.id, ub.data.bom);
    if (bom) for (const n of await explode(orgId, bom, qty, product)) parts.push({ product: n.product, qty: n.qty });
  }
  const weights = parts.map((p) => p.qty * (costOf(p.product) || 1));
  const sum = weights.reduce((s, w) => s + w, 0) || 1;
  for (const [i, p] of parts.entries()) {
    if (p.qty <= 0) continue;
    const tracking = str(p.product.data.tracking);
    await save(cu, 'StockMove', null, {
      product: p.product.id,
      warehouse: wh,
      moveType: 'Production Output',
      quantity: p.qty,
      unit: p.product.data.unit,
      unitCost: round6((value * weights[i]) / sum / p.qty) || undefined,
      batchNo: tracking === 'Lot' ? ub.name : tracking === 'Serial Number' ? Array.from({ length: Math.round(p.qty) }, (_, k) => `${ub.name}-${p.product.name.slice(0, 12)}-${k + 1}`).join(',') : undefined,
      moveDate: day,
      status: 'Done',
      unbuildOrder: id,
      reference: ub.name,
    });
  }
  await patchData(orgId, id, { unbuildDate: str(ub.data.unbuildDate) || day });
}

/* ------------------------------------------------------------------ */
/* Repairs                                                             */
/* ------------------------------------------------------------------ */

/** The parts a repair takes out of stock. */
export async function repairNeeds(orgId: string, id: string, ro: Values) {
  const warehouse = str(ro.warehouse) || (await firstWarehouse(orgId));
  return (await rawRecords(orgId, 'RepairLine', eqData('repairOrder', id), 500))
    .filter((l) => l.data.stockDone !== true && l.data.lineType !== 'Remove (Part Taken Out)')
    .map((l) => ({ product: l.data.product, warehouse, lot: l.data.lot, qty: num(l.data.quantity) }));
}

/** A repair done: parts fitted come out of stock, parts taken out go back to stock when so chosen. */
export async function repairStock(cu: CU, id: string) {
  const orgId = cu.org.id;
  const ro = await rawRecord(orgId, 'RepairOrder', id);
  if (!ro) return;
  const wh = str(ro.data.warehouse) || (await firstWarehouse(orgId));
  const day = isoDay();
  for (const l of await rawRecords(orgId, 'RepairLine', eqData('repairOrder', id), 500)) {
    if (l.data.stockDone === true) continue;
    const p = await rawRecord(orgId, 'Product', l.data.product);
    if (!p || !wh) continue;
    const { isStocked } = await import('@/lib/inventory/stock');
    if (!isStocked(p)) continue;
    if (l.data.lineType === 'Remove (Part Taken Out)') {
      if (l.data.removedTo === 'Back to Stock') await save(cu, 'StockMove', null, { product: p.id, warehouse: wh, moveType: 'Adjustment (+)', quantity: num(l.data.quantity), unit: p.data.unit, unitCost: round6(costOf(p)) || undefined, lot: l.data.lot, moveDate: day, status: 'Done', repairOrder: id, reference: `${ro.name}: part taken out` });
    } else await save(cu, 'StockMove', null, { product: p.id, warehouse: wh, moveType: 'Used in Production', quantity: num(l.data.quantity), unit: p.data.unit, lot: l.data.lot, moveDate: day, status: 'Done', repairOrder: id, reference: `${ro.name}: part fitted` });
    await patchData(orgId, l.id, { stockDone: true });
  }
  const patch: Values = { repairedDate: str(ro.data.repairedDate) || day };
  if (!isId(ro.data.warehouse) && wh) patch.warehouse = wh;
  await patchData(orgId, id, patch);
  const ip = await rawRecord(orgId, 'InstalledProduct', ro.data.installedProduct);
  if (ip && ip.data.status === 'Under Repair') await patchData(orgId, ip.id, { status: 'Installed' });
}

/** A draft invoice for a repair: the parts fitted and the labour. */
export async function repairInvoice(cu: CU, id: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const orgId = cu.org.id;
  const ro = await rawRecord(orgId, 'RepairOrder', id);
  if (!ro) return { ok: false, error: 'Repair order not found' };
  if (ro.data.underWarranty === true) return { ok: false, error: 'A repair under warranty is not charged' };
  if (isId(ro.data.invoice)) return { ok: false, error: 'This repair is already invoiced' };
  const lines: Values[] = [];
  for (const l of await rawRecords(orgId, 'RepairLine', eqData('repairOrder', id), 500)) {
    if (l.data.lineType === 'Remove (Part Taken Out)' || !(num(l.data.unitPrice) > 0)) continue;
    lines.push({ product: l.data.product, quantity: num(l.data.quantity), unitPrice: num(l.data.unitPrice), description: `Part fitted (${ro.name})` });
  }
  if (num(ro.data.labourHours) > 0 && num(ro.data.labourRate) > 0) {
    let labour = (await rawRecords(orgId, 'Product', eqData('name', 'Repair Labour'), 1))[0];
    if (!labour) {
      const { id: pid } = await save(cu, 'Product', null, { name: 'Repair Labour', productType: 'Service', unit: 'Hour', listPrice: num(ro.data.labourRate), gstRate: '18', hsnCode: '998719', isActive: true });
      labour = (await rawRecord(orgId, 'Product', pid))!;
    }
    lines.push({ product: labour.id, quantity: num(ro.data.labourHours), unit: 'Hour', unitPrice: num(ro.data.labourRate), description: `Labour (${ro.name})` });
  }
  if (!lines.length) return { ok: false, error: 'Nothing to charge: add priced parts or labour' };
  const day = isoDay();
  const { saveRecord } = await import('@/lib/data/records');
  const { id: invId } = await saveRecord(cu, 'Invoice', null, keep({ customer: ro.data.customer, invoiceDate: day, dueDate: day, salesOrder: ro.data.salesOrder, status: 'Draft' }), { skipDuplicateCheck: true });
  for (const l of lines) await saveRecord(cu, 'InvoiceLine', null, keep({ invoice: invId, ...l }), { quiet: true, skipDuplicateCheck: true });
  await patchData(orgId, id, { invoice: invId });
  return { ok: true, id: invId };
}

/* ------------------------------------------------------------------ */
/* Engineering changes                                                 */
/* ------------------------------------------------------------------ */

const nextRevision = (r: string) => (/^[A-Y]$/.test(r) ? String.fromCharCode(r.charCodeAt(0) + 1) : /^\d+$/.test(r) ? String(Number(r) + 1) : `${r || 'A'}1`);

/** Starts the new version of the change's BOM: a copy (inactive until released) to edit. */
export async function ecoNewVersion(cu: CU, ecoId: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const orgId = cu.org.id;
  const eco = await rawRecord(orgId, 'EngineeringChange', ecoId);
  if (!eco) return { ok: false, error: 'Engineering change not found' };
  if (isId(eco.data.newBom)) return { ok: false, error: 'The new version is already started' };
  const old = (await rawRecord(orgId, 'BillOfMaterials', eco.data.bom)) ?? (await bomFor(orgId, eco.data.product));
  if (!old) return { ok: false, error: 'Choose the bill of materials this change is for' };
  const version = (num(old.data.version) || 1) + 1;
  const revision = str(eco.data.toRevision) || nextRevision(str(old.data.revision) || 'A');
  const { saveRecord } = await import('@/lib/data/records');
  const copy: Values = { ...old.data, name: `${old.name.replace(/ \(v\d+\)$/, '')} (v${version})`, version, revision, previousVersion: old.id, engineeringChange: ecoId, isActive: false };
  for (const k of ['componentCount', 'materialCost', 'unitCost', 'ownerId']) delete copy[k];
  const { id } = await saveRecord(cu, 'BillOfMaterials', null, keep(copy), { quiet: true, skipDuplicateCheck: true });
  for (const l of await rawRecords(orgId, 'BomLine', eqData('bom', old.id), 500)) {
    const v: Values = { ...l.data, bom: id };
    delete v.lineCost;
    delete v.ownerId;
    await saveRecord(cu, 'BomLine', null, keep(v), { quiet: true, skipDuplicateCheck: true });
  }
  await patchData(orgId, ecoId, { newBom: id, bom: old.id, product: str(eco.data.product) || old.data.product, fromRevision: str(eco.data.fromRevision) || str(old.data.revision) || 'A', toRevision: revision });
  const { afterNewVersion } = await import('./plm');
  await afterNewVersion(cu, ecoId, old, id);
  return { ok: true, id };
}

/** Released: the new version becomes the BOM in use and the old one is retired. */
export async function ecoReleased(cu: CU, ecoId: string) {
  const orgId = cu.org.id;
  const eco = await rawRecord(orgId, 'EngineeringChange', ecoId);
  if (!eco) return;
  const day = isoDay();
  if (isId(eco.data.newBom)) {
    await engineSave(cu, 'BillOfMaterials', eco.data.newBom, { isActive: true });
    if (isId(eco.data.bom) && eco.data.bom !== eco.data.newBom) await engineSave(cu, 'BillOfMaterials', eco.data.bom, { isActive: false });
  }
  await patchData(orgId, ecoId, { releasedOn: day, effectiveDate: str(eco.data.effectiveDate) || day });
  const { afterRelease } = await import('./plm');
  await afterRelease(cu, eco);
}

/** Merges a change into another for the same BOM: its reasons and changes are added to the other. */
export async function ecoMerge(cu: CU, ecoId: string, intoId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const orgId = cu.org.id;
  const [a, b] = await Promise.all([rawRecord(orgId, 'EngineeringChange', ecoId), rawRecord(orgId, 'EngineeringChange', intoId)]);
  if (!a || !b || a.id === b.id) return { ok: false, error: 'Choose another engineering change' };
  if ((str(a.data.bom) || str(a.data.product)) !== (str(b.data.bom) || str(b.data.product))) return { ok: false, error: 'Only changes to the same bill of materials can be merged' };
  if (['Released', 'Rejected', 'Merged'].includes(str(b.data.stage))) return { ok: false, error: `${b.name} is ${str(b.data.stage).toLowerCase()}` };
  const join = (x: unknown, y: unknown) => [str(x), str(y) ? `From ${a.name}: ${str(y)}` : ''].filter(Boolean).join('\n\n');
  const impact = [...new Set([...(Array.isArray(b.data.impact) ? b.data.impact : []), ...(Array.isArray(a.data.impact) ? a.data.impact : [])].map(String))];
  await engineSave(cu, 'EngineeringChange', b.id, { reason: join(b.data.reason, a.data.reason), description: join(b.data.description, a.data.description), impact: impact.length ? impact : undefined });
  await engineSave(cu, 'EngineeringChange', a.id, { stage: 'Merged' });
  await patchData(orgId, a.id, { mergedInto: b.id });
  const { logComment } = await import('./plm');
  await logComment(cu, 'EngineeringChange', b.id, `${a.name} merged into this change.`);
  return { ok: true };
}
