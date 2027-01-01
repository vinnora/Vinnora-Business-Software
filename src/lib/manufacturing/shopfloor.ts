/**
 * The shop floor: starting, pausing (with the reason, for OEE) and finishing operations with their
 * time logs, recording quantities as they are done (continuous production: the next operation is
 * released at once and the last one produces), steps, breakdowns that block a work center and call
 * maintenance, quality checks due at a work center, and running hours that trigger preventive
 * maintenance. Server-only.
 */
import { isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { eqData, round3 } from '@/lib/inventory/stock';
import { LOG_TYPES } from '@/lib/metadata/manufacturing-objects';
import { withLock } from '@/lib/db/lock';
import { componentsShort, engineSave, operations, produce } from './engine';
import { pointFields, teamFor } from './quality';

type Result = { ok: true; message: string } | { ok: false; error: string };
const now = () => new Date().toISOString();
const COSTED = ['Productive', 'Setup'];

/** The work center's equipment: its Main Equipment, or else equipment that names this work center. */
export async function equipmentOf(orgId: string, wc: RawRecord | null) {
  if (!wc) return null;
  const own = await rawRecord(orgId, 'Equipment', wc.data.equipment);
  if (own) return own;
  return (await rawRecords(orgId, 'Equipment', eqData('workCenter', wc.id), 20)).find((e) => e.data.status !== 'Retired') ?? null;
}

const openLogs = async (orgId: string, opId: string) => (await rawRecords(orgId, 'WorkLog', eqData('operation', opId), 500)).filter((l) => !str(l.data.endedAt));

/** Closes the running time logs of an operation; running hours go onto the work center's equipment. */
async function closeLogs(cu: CU, op: RawRecord) {
  const orgId = cu.org.id;
  const end = now();
  let hours = 0;
  for (const l of await openLogs(orgId, op.id)) {
    const minutes = Math.max(0, Math.round(((Date.parse(end) - Date.parse(str(l.data.startedAt))) / 60000) * 10) / 10);
    await patchData(orgId, l.id, { endedAt: end, minutes });
    if (COSTED.includes(str(l.data.logType))) hours += minutes / 60;
  }
  if (hours > 0) await addRunHours(cu, str(op.data.workCenter), hours);
  await recount(cu, op.id);
}

/** Actual minutes of an operation (all time logged on it) and its work order's operation cost. */
export async function recount(cu: CU, opId: string) {
  const orgId = cu.org.id;
  const op = await rawRecord(orgId, 'MfgOperation', opId);
  if (!op) return;
  const logs = await rawRecords(orgId, 'WorkLog', eqData('operation', opId), 2000);
  const minutes = Math.round(logs.reduce((s, l) => s + num(l.data.minutes), 0));
  if (num(op.data.actualMinutes) !== minutes) await patchData(orgId, opId, { actualMinutes: minutes });
  const ops = await operations(orgId, str(op.data.workOrder));
  const cost = round2(ops.reduce((s, o) => s + ((o.id === opId ? minutes : num(o.data.actualMinutes)) / 60) * num(o.data.costPerHour), 0));
  await patchData(orgId, str(op.data.workOrder), { operationCost: cost });
}

/** Running hours on the work center's equipment; preventive maintenance when they reach its interval. */
async function addRunHours(cu: CU, wcId: string, hours: number) {
  const orgId = cu.org.id;
  const wc = await rawRecord(orgId, 'WorkCenter', wcId);
  const eq = await equipmentOf(orgId, wc);
  if (!eq) return;
  const run = Math.round((num(eq.data.runHours) + hours) * 10) / 10;
  await patchData(orgId, eq.id, { runHours: run });
  const every = num(eq.data.maintenanceEveryHours);
  if (every > 0 && run >= every) await preventiveRequest(cu, eq, `after ${run} running hours`, wcId);
}

/** Units made at the work center count on its equipment; preventive maintenance when they reach its interval. */
async function addUnits(cu: CU, wcId: string, units: number) {
  const orgId = cu.org.id;
  const eq = await equipmentOf(orgId, await rawRecord(orgId, 'WorkCenter', wcId));
  if (!eq || !(units > 0)) return;
  const made = round3(num(eq.data.unitsSinceMaintenance) + units);
  await patchData(orgId, eq.id, { unitsSinceMaintenance: made });
  const every = num(eq.data.maintenanceEveryUnits);
  if (every > 0 && made >= every) await preventiveRequest(cu, eq, `after ${made} units made`, wcId);
}

/** A preventive maintenance request for equipment, unless one is already open. */
export async function preventiveRequest(cu: CU, eq: RawRecord, why: string, workCenter?: string, scheduledDate?: string) {
  const open = (await rawRecords(cu.org.id, 'MaintenanceRequest', eqData('equipment', eq.id), 200)).some((r) => r.data.maintenanceType === 'Preventive' && !['Repaired', 'Scrapped'].includes(str(r.data.stage)));
  if (open) return false;
  const wc = workCenter || (await rawRecords(cu.org.id, 'WorkCenter', eqData('equipment', eq.id), 1))[0]?.id;
  await engineSave(cu, 'MaintenanceRequest', null, { name: `Preventive maintenance: ${eq.name} (${why})`, equipment: eq.id, maintenanceType: 'Preventive', priority: 'Normal', stage: 'New', requestDate: isoDay(), scheduledDate: scheduledDate || isoDay(), technician: eq.data.responsible, workCenter: wc });
  return true;
}

const nextOf = (ops: RawRecord[], op: RawRecord) => ops.filter((o) => num(o.data.sequence) > num(op.data.sequence) && !['Done', 'Cancelled'].includes(str(o.data.status)));
const prevOf = (ops: RawRecord[], op: RawRecord) => ops.filter((o) => num(o.data.sequence) < num(op.data.sequence) && o.data.status !== 'Cancelled').at(-1);

/** The operations after one that wait for it become Ready. */
async function release(cu: CU, op: RawRecord) {
  const ops = await operations(cu.org.id, str(op.data.workOrder));
  const next = nextOf(ops, op)[0];
  if (next && next.data.status === 'Waiting') await engineSave(cu, 'MfgOperation', next.id, { status: 'Ready' });
}

/** Quality checks due when an operation starts at a work center (control points “At: Work Center Operation”). */
async function qualityDue(cu: CU, op: RawRecord, wo: RawRecord) {
  const orgId = cu.org.id;
  const product = await rawRecord(orgId, 'Product', wo.data.product);
  for (const p of await rawRecords(orgId, 'QualityPoint', undefined, 500)) {
    if (p.data.isActive === false || p.data.operation !== 'Work Center Operation') continue;
    if (isId(p.data.workCenter) && p.data.workCenter !== op.data.workCenter) continue;
    if (isId(p.data.product) && p.data.product !== wo.data.product) continue;
    if (str(p.data.productCategory) && p.data.productCategory !== product?.data.category) continue;
    await engineSave(cu, 'QualityCheck', null, {
      checkType: p.data.checkType || 'In-process',
      product: wo.data.product,
      workOrder: wo.id,
      operation: op.id,
      workCenter: op.data.workCenter,
      qualityPoint: p.id,
      checkDate: isoDay(),
      result: 'Pending',
      inspector: p.data.inspector,
      sampleSize: p.data.sampleSize,
      normMin: p.data.normMin,
      normMax: p.data.normMax,
      measureUnit: p.data.measureUnit,
      measurements: p.data.instructions,
      ...pointFields(p),
      team: isId(p.data.team) ? p.data.team : ((await teamFor(orgId, { product: wo.data.product })) ?? undefined),
    });
    await patchData(orgId, p.id, { lastCheck: isoDay() });
  }
}

export async function startOperation(cu: CU, opId: string): Promise<Result> {
  const orgId = cu.org.id;
  const op = await rawRecord(orgId, 'MfgOperation', opId);
  if (!op) return { ok: false, error: 'Operation not found' };
  const status = str(op.data.status);
  if (['Done', 'Cancelled'].includes(status)) return { ok: false, error: `This operation is ${status.toLowerCase()}` };
  if (status === 'In Progress') return { ok: false, error: 'Already running' };
  const wo = await rawRecord(orgId, 'WorkOrder', op.data.workOrder);
  if (!wo || !['Confirmed', 'Materials Issued', 'In Progress'].includes(str(wo.data.status))) return { ok: false, error: 'The work order is not confirmed' };
  if (status === 'Waiting') {
    const prev = prevOf(await operations(orgId, wo.id), op);
    if (prev && prev.data.status !== 'Done' && !(num(prev.data.qtyDone) > 0)) return { ok: false, error: `Waiting for “${prev.name}” to release some quantity` };
  }
  const wc = await rawRecord(orgId, 'WorkCenter', op.data.workCenter);
  if (wc?.data.isBlocked === true) return { ok: false, error: `${wc.name} is blocked${str(wc.data.blockedReason) ? `: ${str(wc.data.blockedReason)}` : ''}` };
  await closeLogs(cu, op); // a downtime log left running by a pause
  const first = !str(op.data.startedAt);
  await engineSave(cu, 'MfgOperation', opId, { status: 'In Progress', startedAt: str(op.data.startedAt) || now(), operator: isId(op.data.operator) ? op.data.operator : cu.user.id });
  await engineSave(cu, 'WorkLog', null, { operation: opId, workOrder: wo.id, workCenter: op.data.workCenter, user: cu.user.id, logType: first && num(wc?.data.setupMinutes) > 0 ? 'Setup' : 'Productive', startedAt: now() });
  if (wo.data.status !== 'In Progress') {
    await engineSave(cu, 'WorkOrder', wo.id, { status: 'In Progress' });
    await patchData(orgId, wo.id, { startedOn: str(wo.data.startedOn) || isoDay() });
  }
  if (first) await qualityDue(cu, op, wo);
  return { ok: true, message: `Started ${op.name}` };
}

/** Pauses an operation. A reason other than productive time starts a downtime log, closed when it starts again. */
export async function pauseOperation(cu: CU, opId: string, reason = ''): Promise<Result> {
  const orgId = cu.org.id;
  const op = await rawRecord(orgId, 'MfgOperation', opId);
  if (!op) return { ok: false, error: 'Operation not found' };
  if (op.data.status !== 'In Progress') return { ok: false, error: 'It is not running' };
  await closeLogs(cu, op);
  await engineSave(cu, 'MfgOperation', opId, { status: 'Paused' });
  if (LOG_TYPES.includes(reason) && !COSTED.includes(reason)) await engineSave(cu, 'WorkLog', null, { operation: opId, workOrder: op.data.workOrder, workCenter: op.data.workCenter, user: cu.user.id, logType: reason, startedAt: now() });
  return { ok: true, message: reason && !COSTED.includes(reason) ? `Paused: ${reason}` : 'Paused' };
}

/**
 * Quantity done on an operation (and rejected). The next operation is released straight away;
 * on the last operation the good quantity is produced (components consumed, finished goods in).
 */
export async function recordQuantity(cu: CU, opId: string, qty: number, rejected = 0, lots: Record<string, string> = {}): Promise<Result> {
  // One at a time: two operators each add to what the other recorded.
  return withLock(`operation:${cu.org.id}:${opId}`, () => recordNow(cu, opId, qty, rejected, lots));
}

async function recordNow(cu: CU, opId: string, qty: number, rejected: number, lots: Record<string, string>): Promise<Result> {
  const orgId = cu.org.id;
  const op = await rawRecord(orgId, 'MfgOperation', opId);
  if (!op) return { ok: false, error: 'Operation not found' };
  if (!['In Progress', 'Paused', 'Ready'].includes(str(op.data.status))) return { ok: false, error: 'Start the operation first' };
  const good = round3(Math.max(0, num(qty)));
  const bad = round3(Math.max(0, num(rejected)));
  if (good + bad <= 0) return { ok: false, error: 'Enter the quantity done' };
  const done = round3(num(op.data.qtyDone) + good);
  // The last operation makes the goods: nothing is recorded when its components are not there.
  const lotError = await setComponentLots(cu, str(op.data.workOrder), lots);
  if (lotError) return { ok: false, error: lotError };
  if (good > 0 && nextOf(await operations(orgId, str(op.data.workOrder)), op).length === 0) {
    const wo = await rawRecord(orgId, 'WorkOrder', op.data.workOrder);
    const short = wo ? await componentsShort(cu, wo.id, wo.data, good) : null;
    if (short) return { ok: false, error: short };
  }
  await engineSave(cu, 'MfgOperation', opId, { qtyDone: done, qtyRejected: round3(num(op.data.qtyRejected) + bad) });
  const log = (await openLogs(orgId, opId)).find((l) => l.data.logType === 'Productive');
  if (log) await patchData(orgId, log.id, { qtyDone: round3(num(log.data.qtyDone) + good) });
  else if (good > 0) await engineSave(cu, 'WorkLog', null, { operation: opId, workOrder: op.data.workOrder, workCenter: op.data.workCenter, user: cu.user.id, logType: 'Productive', startedAt: now(), endedAt: now(), minutes: 0, qtyDone: good });
  if (bad > 0) {
    const wo = await rawRecord(orgId, 'WorkOrder', op.data.workOrder);
    if (wo) await patchData(orgId, wo.id, { rejectedQty: round3(num(wo.data.rejectedQty) + bad) });
  }
  if (good > 0) await release(cu, op);
  if (good + bad > 0) await addUnits(cu, str(op.data.workCenter), good + bad);
  const ops = await operations(orgId, str(op.data.workOrder));
  const isLast = nextOf(ops, op).length === 0;
  let msg = `Recorded ${good}${bad ? ` (+${bad} rejected)` : ''} on ${op.name}`;
  if (isLast && good > 0) {
    const r = await produce(cu, str(op.data.workOrder), { qty: good });
    if (!r.ok) return r;
    msg = `${msg}. ${r.message}`;
  }
  const fresh = await rawRecord(orgId, 'MfgOperation', opId);
  if (fresh && !['Done', 'Cancelled'].includes(str(fresh.data.status)) && done + 1e-9 >= num(op.data.qtyToDo) && num(op.data.qtyToDo) > 0) await closeOperation(cu, opId, 'Done');
  return { ok: true, message: msg };
}

/** Finishes an operation; finishing the last one produces what is left of the work order. */
export async function finishOperation(cu: CU, opId: string): Promise<Result> {
  const orgId = cu.org.id;
  const op = await rawRecord(orgId, 'MfgOperation', opId);
  if (!op) return { ok: false, error: 'Operation not found' };
  if (['Done', 'Cancelled', 'Waiting'].includes(str(op.data.status))) return { ok: false, error: op.data.status === 'Waiting' ? 'Start the operation first' : `This operation is ${str(op.data.status).toLowerCase()}` };
  const ops = await operations(orgId, str(op.data.workOrder));
  const isLast = nextOf(ops, op).length === 0;
  const left = round3(num(op.data.qtyToDo) - num(op.data.qtyDone));
  if (isLast) {
    const wo = await rawRecord(orgId, 'WorkOrder', op.data.workOrder);
    const short = wo && wo.data.status !== 'Done' ? await componentsShort(cu, wo.id, wo.data) : null;
    if (short) return { ok: false, error: short };
  }
  await closeOperation(cu, opId, 'Done');
  if (left > 0) await engineSave(cu, 'MfgOperation', opId, { qtyDone: num(op.data.qtyToDo) });
  if (left > 0) await addUnits(cu, str(op.data.workCenter), left);
  if (isLast) {
    const wo = await rawRecord(orgId, 'WorkOrder', op.data.workOrder);
    const toMake = round3(num(wo?.data.quantity) - num(wo?.data.producedQty));
    if (wo && toMake > 0 && wo.data.status !== 'Done') {
      const r = await produce(cu, wo.id, { qty: toMake });
      return r.ok ? { ok: true, message: `Finished ${op.name}. ${r.message}` } : r;
    }
  }
  return { ok: true, message: `Finished ${op.name}` };
}

/** Closes an operation as Done or Cancelled, its time logs stopped and the next one released. */
export async function closeOperation(cu: CU, opId: string, status: 'Done' | 'Cancelled') {
  const op = await rawRecord(cu.org.id, 'MfgOperation', opId);
  if (!op) return;
  await closeLogs(cu, op);
  await engineSave(cu, 'MfgOperation', opId, { status, ...(status === 'Done' ? { finishedAt: now() } : {}) });
  if (status === 'Done') await release(cu, op);
}

/** Steps of an operation ticked off. */
export async function setStepsDone(cu: CU, opId: string, n: number): Promise<Result> {
  const op = await rawRecord(cu.org.id, 'MfgOperation', opId);
  if (!op) return { ok: false, error: 'Operation not found' };
  const steps = str(op.data.steps).split('\n').filter((s) => s.trim()).length;
  await patchData(cu.org.id, opId, { stepsDone: Math.max(0, Math.min(steps, Math.round(n))) });
  return { ok: true, message: 'Saved' };
}

/**
 * A breakdown reported from the shop floor: a corrective maintenance request for the work center's
 * equipment, the work center blocked and its running operations paused as Machine Breakdown.
 */
export async function reportBreakdown(cu: CU, wcId: string, description: string, opId?: string): Promise<Result> {
  const orgId = cu.org.id;
  const wc = await rawRecord(orgId, 'WorkCenter', wcId);
  if (!wc) return { ok: false, error: 'Work center not found' };
  const eq = await equipmentOf(orgId, wc);
  if (!eq) return { ok: false, error: `Link ${wc.name} to its equipment first (Main Equipment, or the equipment's Work Center)` };
  const op = opId ? await rawRecord(orgId, 'MfgOperation', opId) : null;
  const text = description.trim().slice(0, 2000) || 'Breakdown reported from the shop floor';
  await engineSave(cu, 'MaintenanceRequest', null, {
    name: `Breakdown: ${wc.name}`,
    equipment: eq.id,
    workCenter: wc.id,
    workOrder: op?.data.workOrder,
    maintenanceType: 'Corrective (Breakdown)',
    priority: 'Urgent',
    stage: 'New',
    machineStopped: true,
    requestDate: isoDay(),
    scheduledDate: isoDay(),
    technician: eq.data.responsible,
    description: text,
  });
  await patchData(orgId, wc.id, { isBlocked: true, blockedReason: text.slice(0, 200) });
  await engineSave(cu, 'Equipment', eq.id, { status: 'Broken Down' }).catch(() => undefined);
  for (const o of await rawRecords(orgId, 'MfgOperation', eqData('workCenter', wc.id), 500)) if (o.data.status === 'In Progress') await pauseOperation(cu, o.id, 'Machine Breakdown');
  return { ok: true, message: `Maintenance called; ${wc.name} is blocked until it is repaired` };
}

/** A maintenance request repaired: its work center is unblocked and the equipment's running hours start again. */
export async function maintenanceDone(cu: CU, requestId: string) {
  const orgId = cu.org.id;
  const r = await rawRecord(orgId, 'MaintenanceRequest', requestId);
  if (!r) return;
  const eqWc = (await rawRecord(orgId, 'Equipment', r.data.equipment))?.data.workCenter;
  const wcs = isId(r.data.workCenter) ? [r.data.workCenter as string] : [...(await rawRecords(orgId, 'WorkCenter', eqData('equipment', str(r.data.equipment)), 20)).map((w) => w.id), ...(isId(eqWc) ? [eqWc as string] : [])];
  for (const id of wcs) {
    const wc = await rawRecord(orgId, 'WorkCenter', id);
    if (wc?.data.isBlocked === true) await patchData(orgId, id, { isBlocked: false, blockedReason: null });
  }
  if (isId(r.data.equipment)) await patchData(orgId, r.data.equipment as string, { runHours: 0, unitsSinceMaintenance: 0 });
}

/** A quality check done from the shop floor: pass, fail or a measurement. */
export async function recordCheck(cu: CU, checkId: string, input: { result?: string; measured?: number | null; notes?: string }): Promise<Result> {
  const qc = await rawRecord(cu.org.id, 'QualityCheck', checkId);
  if (!qc) return { ok: false, error: 'Quality check not found' };
  const v: Record<string, unknown> = { inspector: isId(qc.data.inspector) ? qc.data.inspector : cu.user.id, checkDate: isoDay() };
  if (input.measured !== null && input.measured !== undefined && Number.isFinite(Number(input.measured))) v.measuredValue = Number(input.measured);
  else if (['Pass', 'Fail', 'Pass with Deviation'].includes(str(input.result))) v.result = input.result;
  else return { ok: false, error: 'Choose pass or fail, or enter the measurement' };
  if (str(input.notes)) v.measurements = [str(qc.data.measurements), str(input.notes)].filter(Boolean).join('\n');
  const { saveRecord } = await import('@/lib/data/records');
  await saveRecord(cu, 'QualityCheck', checkId, v, { quiet: true, skipDuplicateCheck: true });
  const after = await rawRecord(cu.org.id, 'QualityCheck', checkId);
  return { ok: true, message: `Check ${str(after?.data.result).toLowerCase() || 'saved'}` };
}

/**
 * Lots scanned for components at the shop floor: by lot id or lot / serial number (of that
 * component). Set on the component lines, so the consumption that follows takes them.
 */
export async function setComponentLots(cu: CU, woId: string, lots: Record<string, string>): Promise<string | null> {
  const orgId = cu.org.id;
  const entries = Object.entries(lots ?? {}).filter(([k, v]) => isId(k) && str(v).trim());
  if (!entries.length) return null;
  const lines = await rawRecords(orgId, 'WorkOrderComponent', eqData('workOrder', woId), 1000);
  for (const [lineId, raw] of entries) {
    const line = lines.find((l) => l.id === lineId);
    if (!line) continue;
    const code = str(raw).trim();
    const wanted = code.toLowerCase();
    const lot = (isId(code) ? await rawRecord(orgId, 'StockLot', code) : null) ?? (await rawRecords(orgId, 'StockLot', eqData('product', str(line.data.product)), 2000)).find((l) => l.name.toLowerCase() === wanted);
    if (!lot || lot.data.product !== line.data.product) return `No lot “${code}” of ${(await rawRecord(orgId, 'Product', str(line.data.product)))?.name ?? line.name}`;
    if (line.data.lot !== lot.id) await engineSave(cu, 'WorkOrderComponent', lineId, { lot: lot.id });
  }
  return null;
}
