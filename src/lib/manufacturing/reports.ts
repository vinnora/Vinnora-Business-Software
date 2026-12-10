/**
 * Manufacturing reports: the to-do list, work center load, overall equipment effectiveness (OEE)
 * with its losses, cost analysis of work orders, upstream traceability of what went into a lot,
 * maintenance statistics (MTBF, MTTR), the multi-level structure of a bill of materials and
 * bills of materials compared side by side. Server-only.
 */
import { isId, isoDay, num, rawRecord, rawRecords, round2, str, type RawRecord } from '@/lib/finance/system';
import { addDays, daysBetween, eqData, onHand, round3 } from '@/lib/inventory/stock';
import { LOG_TYPES } from '@/lib/metadata/manufacturing-objects';
import { bomFor, costOf, explode, OPEN_WO } from './engine';
import { currentLoad, dayCapacity, isWorkingDay, localOf } from './schedule';

const LOSSES = LOG_TYPES.filter((t) => t !== 'Productive' && t !== 'Setup');

/* ------------------------------------------------------------------ */
/* To do                                                               */
/* ------------------------------------------------------------------ */

export async function mfgTodo(orgId: string, today = isoDay()) {
  const wos = (await rawRecords(orgId, 'WorkOrder', undefined, 5000)).filter((w) => OPEN_WO.includes(str(w.data.status)) || w.data.status === 'Draft');
  const ops = (await rawRecords(orgId, 'MfgOperation', undefined, 20000)).filter((o) => ['Ready', 'In Progress', 'Paused'].includes(str(o.data.status)));
  const checks = (await rawRecords(orgId, 'QualityCheck', eqData('result', 'Pending'), 1000)).filter((q) => isId(q.data.workOrder));
  const requests = (await rawRecords(orgId, 'MaintenanceRequest', undefined, 2000)).filter((r) => !['Repaired', 'Scrapped'].includes(str(r.data.stage)));
  const ecos = (await rawRecords(orgId, 'EngineeringChange', undefined, 1000)).filter((e) => ['Draft', 'In Review', 'Approved'].includes(str(e.data.stage)));
  const centers = await rawRecords(orgId, 'WorkCenter', undefined, 500);
  const repairs = (await rawRecords(orgId, 'RepairOrder', undefined, 2000)).filter((r) => ['New', 'Quoted', 'Confirmed', 'Under Repair'].includes(str(r.data.status)));
  return {
    drafts: wos.filter((w) => w.data.status === 'Draft'),
    late: wos.filter((w) => w.data.status !== 'Draft' && str(w.data.plannedEnd) && str(w.data.plannedEnd) < today),
    waiting: wos.filter((w) => OPEN_WO.includes(str(w.data.status)) && ['Not Available', 'Partly Available'].includes(str(w.data.componentStatus))),
    ready: wos.filter((w) => w.data.status === 'Confirmed' && w.data.componentStatus === 'All Available'),
    running: ops.filter((o) => o.data.status === 'In Progress'),
    paused: ops.filter((o) => o.data.status === 'Paused'),
    queued: ops.filter((o) => o.data.status === 'Ready'),
    checks,
    breakdowns: requests.filter((r) => r.data.maintenanceType !== 'Preventive'),
    preventive: requests.filter((r) => r.data.maintenanceType === 'Preventive'),
    blocked: centers.filter((c) => c.data.isBlocked === true),
    ecos,
    repairs,
  };
}

/* ------------------------------------------------------------------ */
/* Load                                                                */
/* ------------------------------------------------------------------ */

/** Minutes planned at each work center on each of the coming days, against its capacity. */
export async function workCenterLoad(orgId: string, tz: string, from: string, days: number) {
  const load = await currentLoad(orgId, tz);
  const out: { wc: RawRecord; cap: number; days: { day: string; used: number; cap: number }[] }[] = [];
  for (const wc of [...load.centers.values()].filter((w) => w.data.isActive !== false).sort((a, b) => a.name.localeCompare(b.name))) {
    const row = [];
    for (let i = 0; i < days; i++) {
      const day = addDays(from, i);
      row.push({ day, used: Math.round(load.get(wc.id, day)), cap: isWorkingDay(wc, day) ? dayCapacity(wc) : 0 });
    }
    out.push({ wc, cap: dayCapacity(wc), days: row });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* OEE                                                                 */
/* ------------------------------------------------------------------ */

export interface OeeRow {
  wc: RawRecord;
  logged: number;
  productive: number;
  setup: number;
  losses: Record<string, number>;
  ideal: number;
  good: number;
  rejected: number;
  availability: number;
  performance: number;
  quality: number;
  oee: number;
  capacity: number;
  utilisation: number;
}

/**
 * OEE per work center from its time logs between two days: availability (productive time of all
 * time logged), performance (standard minutes for the quantity done ÷ productive time) and quality
 * (good ÷ good and rejected). Utilisation is the time logged of the time available.
 */
export async function oee(orgId: string, tz: string, from: string, to: string): Promise<OeeRow[]> {
  const centers = (await rawRecords(orgId, 'WorkCenter', undefined, 500)).filter((w) => w.data.isActive !== false);
  const logs = (await rawRecords(orgId, 'WorkLog', undefined, 50000)).filter((l) => {
    const at = localOf(l.data.startedAt, tz);
    return at && at.day >= from && at.day <= to;
  });
  const ops = new Map<string, RawRecord | null>();
  const routing = new Map<string, RawRecord | null>();
  const op = async (id: string) => {
    if (!ops.has(id)) ops.set(id, await rawRecord(orgId, 'MfgOperation', id));
    return ops.get(id)!;
  };
  const ro = async (id: unknown) => {
    const k = str(id);
    if (!routing.has(k)) routing.set(k, isId(k) ? await rawRecord(orgId, 'RoutingOperation', k) : null);
    return routing.get(k)!;
  };
  const out: OeeRow[] = [];
  const span = Math.max(1, daysBetween(from, to) + 1);
  for (const wc of centers) {
    const mine = logs.filter((l) => l.data.workCenter === wc.id);
    const losses: Record<string, number> = Object.fromEntries(LOSSES.map((t) => [t, 0]));
    let productive = 0;
    let setup = 0;
    let ideal = 0;
    let good = 0;
    const opIds = new Set<string>();
    for (const l of mine) {
      const m = num(l.data.minutes);
      const t = str(l.data.logType) || 'Productive';
      if (t === 'Productive') productive += m;
      else if (t === 'Setup') setup += m;
      else losses[t] = (losses[t] ?? 0) + m;
      const q = num(l.data.qtyDone);
      good += q;
      if (isId(l.data.operation)) {
        opIds.add(l.data.operation);
        const o = await op(l.data.operation);
        const r = await ro(o?.data.routingOperation);
        if (r) ideal += num(r.data.minutesPerUnit) * q;
      }
    }
    let rejected = 0;
    for (const id of opIds) rejected += num((await op(id))?.data.qtyRejected);
    const lost = Object.values(losses).reduce((s, x) => s + x, 0);
    const logged = productive + setup + lost;
    let capacity = 0;
    for (let i = 0; i < span; i++) if (isWorkingDay(wc, addDays(from, i))) capacity += dayCapacity(wc);
    const availability = logged > 0 ? productive / logged : 0;
    const performance = productive > 0 ? Math.min(1, ideal / productive) : 0;
    const quality = good + rejected > 0 ? good / (good + rejected) : 0;
    out.push({ wc, logged: Math.round(logged), productive: Math.round(productive), setup: Math.round(setup), losses, ideal: Math.round(ideal), good: round3(good), rejected: round3(rejected), availability, performance, quality, oee: availability * performance * quality, capacity, utilisation: capacity > 0 ? logged / capacity : 0 });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Costs                                                               */
/* ------------------------------------------------------------------ */

/** Planned against actual cost of work orders that made something, finished between two days (or still running). */
export async function costAnalysis(orgId: string, from: string, to: string) {
  const rows = [];
  for (const w of await rawRecords(orgId, 'WorkOrder', undefined, 5000)) {
    const made = num(w.data.producedQty);
    if (!(made > 0)) continue;
    const end = str(w.data.actualEnd);
    if (w.data.status === 'Done' && (end < from || end > to)) continue;
    const qty = num(w.data.quantity) || made;
    const plannedMat = (num(w.data.plannedMaterialCost) * made) / qty;
    const plannedOps = (num(w.data.plannedOperationCost) * made) / qty;
    const mat = num(w.data.materialCost);
    const ops = num(w.data.operationCost);
    rows.push({
      wo: w,
      product: await rawRecord(orgId, 'Product', w.data.product),
      made,
      plannedMat: round2(plannedMat),
      plannedOps: round2(plannedOps),
      mat,
      ops,
      total: round2(mat + ops),
      unit: round2((mat + ops) / made),
      plannedUnit: round2((plannedMat + plannedOps) / made),
      variance: round2(mat + ops - plannedMat - plannedOps),
    });
  }
  return rows.sort((a, b) => str(b.wo.data.actualEnd).localeCompare(str(a.wo.data.actualEnd)) || b.wo.name.localeCompare(a.wo.name));
}

/* ------------------------------------------------------------------ */
/* Traceability                                                        */
/* ------------------------------------------------------------------ */

export interface TraceNode {
  depth: number;
  product: RawRecord | null;
  lot: RawRecord | null;
  qty: number;
  source: { object: string; record: RawRecord; label: string } | null;
}

/**
 * Upstream traceability: the work order that made a lot (or the work order given), the components
 * and lots it consumed, and for each of those the work order that made it or the purchase it came
 * from — down to raw materials.
 */
export async function upstreamTrace(orgId: string, start: { lot?: string; workOrder?: string }): Promise<TraceNode[]> {
  const out: TraceNode[] = [];
  const seen = new Set<string>();
  const madeBy = async (lotId: string) => (await rawRecords(orgId, 'StockMove', eqData('lot', lotId), 500)).find((m) => m.data.status === 'Done' && m.data.moveType === 'Production Output' && isId(m.data.workOrder));
  const cameFrom = async (lotId: string) => (await rawRecords(orgId, 'StockMove', eqData('lot', lotId), 500)).find((m) => m.data.status === 'Done' && m.data.moveType === 'Goods Receipt');
  const walkWo = async (woId: string, depth: number) => {
    if (seen.has(woId) || depth > 8) return;
    seen.add(woId);
    const moves = (await rawRecords(orgId, 'StockMove', eqData('workOrder', woId), 5000)).filter((m) => m.data.status === 'Done' && m.data.moveType === 'Used in Production');
    for (const m of moves.sort((a, b) => a.name.localeCompare(b.name))) {
      const lot = isId(m.data.lot) ? await rawRecord(orgId, 'StockLot', m.data.lot) : null;
      const product = await rawRecord(orgId, 'Product', m.data.product);
      let source: TraceNode['source'] = null;
      const made = lot ? await madeBy(lot.id) : null;
      if (made) {
        const w = await rawRecord(orgId, 'WorkOrder', made.data.workOrder);
        if (w) source = { object: 'WorkOrder', record: w, label: `Made by ${w.name}` };
      } else if (lot) {
        const r = await cameFrom(lot.id);
        const po = r ? await rawRecord(orgId, 'PurchaseOrder', r.data.purchaseOrder) : null;
        const vendor = po ? await rawRecord(orgId, 'Vendor', po.data.vendor) : null;
        if (po) source = { object: 'PurchaseOrder', record: po, label: `Bought on ${po.name}${vendor ? ` from ${vendor.name}` : ''}` };
      }
      out.push({ depth, product, lot, qty: num(m.data.quantity), source });
      if (source?.object === 'WorkOrder') await walkWo(source.record.id, depth + 1);
    }
  };
  if (isId(start.workOrder)) {
    const wo = await rawRecord(orgId, 'WorkOrder', start.workOrder);
    if (!wo) return out;
    out.push({ depth: 0, product: await rawRecord(orgId, 'Product', wo.data.product), lot: isId(wo.data.finishedLot) ? await rawRecord(orgId, 'StockLot', wo.data.finishedLot) : null, qty: num(wo.data.producedQty), source: { object: 'WorkOrder', record: wo, label: `Made by ${wo.name}` } });
    await walkWo(wo.id, 1);
  } else if (isId(start.lot)) {
    const lot = await rawRecord(orgId, 'StockLot', start.lot);
    if (!lot) return out;
    const made = await madeBy(lot.id);
    const wo = made ? await rawRecord(orgId, 'WorkOrder', made.data.workOrder) : null;
    out.push({ depth: 0, product: await rawRecord(orgId, 'Product', lot.data.product), lot, qty: num(made?.data.quantity), source: wo ? { object: 'WorkOrder', record: wo, label: `Made by ${wo.name}` } : null });
    if (wo) await walkWo(wo.id, 1);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Maintenance                                                         */
/* ------------------------------------------------------------------ */

/** Per equipment: breakdowns, mean time between failures and to repair, downtime, cost and preventive work. */
export async function maintenanceStats(orgId: string, from: string, to: string) {
  const reqs = (await rawRecords(orgId, 'MaintenanceRequest', undefined, 20000)).filter((r) => {
    const d = str(r.data.requestDate) || str(r.data.scheduledDate);
    return d >= from && d <= to;
  });
  const hours = Math.max(1, (daysBetween(from, to) + 1) * 24);
  const rows = [];
  for (const eq of (await rawRecords(orgId, 'Equipment', undefined, 2000)).filter((e) => e.data.status !== 'Retired')) {
    const mine = reqs.filter((r) => r.data.equipment === eq.id);
    const breakdowns = mine.filter((r) => r.data.maintenanceType !== 'Preventive');
    const fixed = breakdowns.filter((r) => r.data.stage === 'Repaired');
    const downtime = breakdowns.reduce((s, r) => s + num(r.data.downtimeHours), 0);
    const repairHours = fixed.reduce((s, r) => s + (num(r.data.durationHours) || num(r.data.downtimeHours)), 0);
    const every = num(eq.data.maintenanceEveryDays);
    const next = str(eq.data.lastMaintenance) && every > 0 ? addDays(str(eq.data.lastMaintenance), every) : '';
    rows.push({
      eq,
      breakdowns: breakdowns.length,
      preventive: mine.filter((r) => r.data.maintenanceType === 'Preventive').length,
      mtbf: breakdowns.length ? Math.round((hours - downtime) / breakdowns.length) : null,
      mttr: fixed.length ? Math.round((repairHours / fixed.length) * 10) / 10 : null,
      downtime: Math.round(downtime * 10) / 10,
      cost: round2(mine.reduce((s, r) => s + num(r.data.cost), 0)),
      next,
      runHours: num(eq.data.runHours),
      everyHours: num(eq.data.maintenanceEveryHours),
    });
  }
  return rows.sort((a, b) => b.breakdowns - a.breakdowns || a.eq.name.localeCompare(b.eq.name));
}

/** Maintenance requests scheduled in a month (for the calendar), with preventive work due from the equipment. */
export async function maintenanceCalendar(orgId: string, month: string) {
  const start = `${month}-01`;
  const end = addDays(addDays(start, 31).slice(0, 7) + '-01', -1);
  const items: { day: string; label: string; object: string; id: string; kind: 'breakdown' | 'preventive' | 'due' }[] = [];
  for (const r of await rawRecords(orgId, 'MaintenanceRequest', undefined, 20000)) {
    const d = str(r.data.scheduledDate) || str(r.data.requestDate);
    if (d < start || d > end || r.data.stage === 'Scrapped') continue;
    items.push({ day: d, label: `${r.name}${r.data.stage === 'Repaired' ? ' ✓' : ''}`, object: 'MaintenanceRequest', id: r.id, kind: r.data.maintenanceType === 'Preventive' ? 'preventive' : 'breakdown' });
  }
  for (const e of await rawRecords(orgId, 'Equipment', undefined, 2000)) {
    const every = num(e.data.maintenanceEveryDays);
    if (!(every > 0) || !str(e.data.lastMaintenance)) continue;
    for (let d = addDays(str(e.data.lastMaintenance), every), i = 0; d <= end && i < 60; d = addDays(d, every), i++) if (d >= start) items.push({ day: d, label: `Due: ${e.name}`, object: 'Equipment', id: e.id, kind: 'due' });
  }
  return { start, end, items };
}

/* ------------------------------------------------------------------ */
/* Bills of materials                                                  */
/* ------------------------------------------------------------------ */

export interface StructureRow {
  depth: number;
  product: RawRecord;
  qty: number;
  unitCost: number;
  cost: number;
  onHand: number;
  bom: RawRecord | null;
}

/** The multi-level structure of a BOM for a quantity: every component with its own sub-BOM expanded. */
export async function bomStructure(orgId: string, bom: RawRecord, qty = 1, depth = 0, seen = new Set<string>()): Promise<StructureRow[]> {
  const out: StructureRow[] = [];
  if (depth > 6 || seen.has(bom.id)) return out;
  seen.add(bom.id);
  const product = await rawRecord(orgId, 'Product', bom.data.product);
  for (const n of await explode(orgId, bom, qty, product)) {
    const sub = await bomFor(orgId, n.product.id);
    const useSub = sub && str(sub.data.bomType) !== 'Kit / Assembly' ? sub : null;
    const children = useSub ? await bomStructure(orgId, useSub, n.qty, depth + 1, new Set(seen)) : [];
    const cost = children.length ? children.filter((c) => c.depth === depth + 1).reduce((s, c) => s + c.cost, 0) + (num(useSub?.data.labourCost) * n.qty) / (num(useSub?.data.batchQty) || 1) : n.qty * costOf(n.product);
    out.push({ depth, product: n.product, qty: n.qty, unitCost: n.qty > 0 ? round2(cost / n.qty) : 0, cost: round2(cost), onHand: await onHand(orgId, n.product.id), bom: useSub });
    out.push(...children);
  }
  return out;
}

export interface CompareRow {
  product: RawRecord;
  qty: (number | null)[];
  cost: (number | null)[];
  change: 'same' | 'changed' | 'added' | 'removed' | 'mixed';
}

/** Bills of materials side by side: each component's quantity per unit made in each, and what changed against the first. */
export async function compareBoms(orgId: string, ids: string[]) {
  const boms = (await Promise.all(ids.filter(isId).slice(0, 4).map((id) => rawRecord(orgId, 'BillOfMaterials', id)))).filter((b): b is RawRecord => Boolean(b));
  const per = await Promise.all(boms.map(async (b) => new Map((await explode(orgId, b, 1)).map((n) => [n.product.id, n]))));
  const all = new Map<string, RawRecord>();
  for (const m of per) for (const n of m.values()) all.set(n.product.id, n.product);
  const rows: CompareRow[] = [];
  for (const [pid, product] of all) {
    const qty = per.map((m) => (m.has(pid) ? round3(m.get(pid)!.qty) : null));
    const cost = per.map((m) => (m.has(pid) ? round2(m.get(pid)!.qty * costOf(product)) : null));
    const first = qty[0];
    const others = qty.slice(1);
    const change: CompareRow['change'] =
      others.length === 0 ? 'same' : first === null ? 'added' : others.every((q) => q === null) ? 'removed' : others.every((q) => q === first) ? 'same' : others.some((q) => q === null) ? 'mixed' : 'changed';
    rows.push({ product, qty, cost, change });
  }
  rows.sort((a, b) => (a.change === 'same' ? 1 : 0) - (b.change === 'same' ? 1 : 0) || a.product.name.localeCompare(b.product.name));
  const ops = await Promise.all(
    boms.map(async (b) => (isId(b.data.routing) ? (await rawRecords(orgId, 'RoutingOperation', eqData('routing', b.data.routing), 100)).sort((x, y) => num(x.data.sequence) - num(y.data.sequence)) : [])),
  );
  const totals = boms.map((b, i) => round2(rows.reduce((s, r) => s + (r.cost[i] ?? 0), 0) + num(b.data.labourCost) / (num(b.data.batchQty) || 1)));
  return { boms, rows, ops, totals };
}
