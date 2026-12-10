/**
 * The scheduler: places the operations of work orders at their work centers, day by day, within
 * each work center's working days, hours and parallel capacity (finite capacity), using an
 * alternative work center when it is free sooner. Rescheduling by drag-and-drop moves an operation
 * or a work order and everything after it. Server-only.
 */
import { isId, isoDay, num, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { addDays } from '@/lib/inventory/stock';
import { OPEN_WO, operations } from './engine';

export const SHIFT_START = 9 * 60; // 09:00
const OPEN_OP = ['Waiting', 'Ready', 'In Progress', 'Paused'];
const PRIORITY_ORDER: Record<string, number> = { Urgent: 0, High: 1, Normal: 2, Low: 3 };

/** Minutes a work center can work in a day: hours × parallel capacity. */
export const dayCapacity = (wc: RawRecord | undefined) => Math.max(30, (num(wc?.data.hoursPerDay) || 8) * 60) * Math.max(1, Math.round(num(wc?.data.capacity)) || 1);
export function isWorkingDay(wc: RawRecord | undefined, day: string) {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  const week = str(wc?.data.workingWeek) || 'Monday to Saturday';
  if (week === 'Every Day') return true;
  if (week === 'Monday to Friday') return dow >= 1 && dow <= 5;
  return dow !== 0;
}

/* Time zones: planned times are stored as instants; the schedule works in the workspace's days. */
function tzOffset(ts: number, tz: string) {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
        .formatToParts(new Date(ts))
        .map((p) => [p.type, p.value]),
    );
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - ts;
  } catch {
    return 0;
  }
}
/** The instant of a minute of a day in a time zone. */
export function zonedISO(day: string, minuteOfDay: number, tz: string) {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, Math.round(minuteOfDay));
  return new Date(guess - tzOffset(guess, tz)).toISOString();
}
/** The day and minute of an instant in a time zone. */
export function localOf(iso: unknown, tz: string): { day: string; minute: number } | null {
  const ts = Date.parse(str(iso));
  if (!Number.isFinite(ts)) return null;
  const local = new Date(ts + tzOffset(ts, tz));
  return { day: local.toISOString().slice(0, 10), minute: local.getUTCHours() * 60 + local.getUTCMinutes() };
}

export interface Booking {
  startDay: string;
  startMin: number; // minutes into the day's capacity
  endDay: string;
  endMin: number;
}

/** Minutes booked at each work center on each day. */
export class Load {
  used = new Map<string, Map<string, number>>();
  constructor(public centers: Map<string, RawRecord>) {}
  get(wc: string, day: string) {
    return this.used.get(wc)?.get(day) ?? 0;
  }
  /** Books `minutes` at a work center from a day (and a point in that day's capacity); commit=false only looks. */
  book(wc: string, fromDay: string, fromMin: number, minutes: number, commit = true): Booking {
    const center = this.centers.get(wc);
    const cap = dayCapacity(center);
    let left = Math.max(1, minutes);
    let day = fromDay;
    let start: { day: string; min: number } | null = null;
    let end = { day: fromDay, min: fromMin };
    for (let i = 0; i < 730 && left > 0; i++, day = addDays(day, 1)) {
      if (!isWorkingDay(center, day)) continue;
      const offset = Math.max(this.get(wc, day), day === fromDay ? fromMin : 0);
      const free = cap - offset;
      if (free <= 0) continue;
      const take = Math.min(left, free);
      if (!start) start = { day, min: offset };
      if (commit) {
        if (!this.used.has(wc)) this.used.set(wc, new Map());
        this.used.get(wc)!.set(day, offset + take);
      }
      left -= take;
      end = { day, min: offset + take };
    }
    start ??= { day: fromDay, min: fromMin };
    return { startDay: start.day, startMin: start.min, endDay: end.day, endMin: end.min };
  }
  /** The clock time of a point in a day's capacity (parallel capacity runs side by side). */
  clock(wc: string, min: number) {
    const par = Math.max(1, Math.round(num(this.centers.get(wc)?.data.capacity)) || 1);
    return SHIFT_START + min / par;
  }
}

export async function workCenters(orgId: string) {
  return new Map((await rawRecords(orgId, 'WorkCenter', undefined, 500)).map((w) => [w.id, w]));
}

/** Open operations of open work orders, with their work orders. */
export async function openOperations(orgId: string) {
  const wos = new Map((await rawRecords(orgId, 'WorkOrder', undefined, 5000)).filter((w) => OPEN_WO.includes(str(w.data.status))).map((w) => [w.id, w]));
  const ops = (await rawRecords(orgId, 'MfgOperation', undefined, 20000)).filter((o) => OPEN_OP.includes(str(o.data.status)) && wos.has(str(o.data.workOrder)));
  return { wos, ops };
}

const remaining = (o: RawRecord) => Math.max(1, Math.round(num(o.data.plannedMinutes) - num(o.data.actualMinutes)));

/** The load of every planned open operation except those of some work orders, in the order they start. */
export async function currentLoad(orgId: string, tz: string, exceptWo: Set<string> = new Set()) {
  const load = new Load(await workCenters(orgId));
  const { ops } = await openOperations(orgId);
  const planned = ops
    .filter((o) => !exceptWo.has(str(o.data.workOrder)) && localOf(o.data.plannedStart, tz))
    .map((o) => ({ o, at: localOf(o.data.plannedStart, tz)! }))
    .sort((a, b) => a.at.day.localeCompare(b.at.day) || a.at.minute - b.at.minute);
  for (const { o, at } of planned) {
    const par = Math.max(1, Math.round(num(load.centers.get(str(o.data.workCenter))?.data.capacity)) || 1);
    load.book(str(o.data.workCenter), at.day, Math.max(0, (at.minute - SHIFT_START) * par), remaining(o));
  }
  return load;
}

const later = (a: { day: string; min: number }, b: { day: string; min: number }) => a.day > b.day || (a.day === b.day && a.min > b.min);

/**
 * Schedules a work order's open operations in sequence from a day (its planned start, else today),
 * at the first free capacity of their work centers, or an alternative work center when sooner.
 * `fromSeq` keeps the operations before that sequence where they are.
 */
export async function scheduleWorkOrder(cu: CU, woId: string, opts: { from?: string; fromSeq?: number; load?: Load } = {}) {
  const orgId = cu.org.id;
  const tz = cu.org.timezone || 'Asia/Kolkata';
  const wo = await rawRecord(orgId, 'WorkOrder', woId);
  if (!wo) return;
  const today = isoDay();
  const load = opts.load ?? (await currentLoad(orgId, tz, new Set([woId])));
  const ops = (await operations(orgId, woId)).filter((o) => OPEN_OP.includes(str(o.data.status)));
  let day = opts.from || str(wo.data.plannedStart) || today;
  if (day < today) day = today;
  let cursor = { day, min: 0 };
  let first: string | null = null;
  let last: string | null = null;
  for (const o of ops) {
    if (opts.fromSeq !== undefined && num(o.data.sequence) < opts.fromSeq) {
      const end = localOf(o.data.plannedEnd, tz);
      if (end && later({ day: end.day, min: 0 }, cursor)) cursor = { day: end.day, min: 0 };
      continue;
    }
    let wc = str(o.data.workCenter);
    const center = load.centers.get(wc);
    const minutes = remaining(o);
    const startFrom = o.data.waitForPrevious === false && first ? { day: first, min: 0 } : cursor;
    let slot = load.book(wc, startFrom.day, startFrom.min, minutes, false);
    const alt = str(center?.data.alternative);
    const altCenter = load.centers.get(alt);
    if (isId(alt) && altCenter && altCenter.data.isBlocked !== true && altCenter.data.isActive !== false && o.data.status !== 'In Progress') {
      const other = load.book(alt, startFrom.day, startFrom.min, minutes, false);
      if (center?.data.isBlocked === true || later({ day: slot.endDay, min: slot.endMin }, { day: other.endDay, min: other.endMin })) {
        wc = alt;
        slot = other;
        await patchData(orgId, o.id, { workCenter: alt, costPerHour: num(altCenter.data.costPerHour) || undefined });
      }
    }
    slot = load.book(wc, startFrom.day, startFrom.min, minutes, true);
    await patchData(orgId, o.id, { plannedStart: zonedISO(slot.startDay, load.clock(wc, slot.startMin), tz), plannedEnd: zonedISO(slot.endDay, load.clock(wc, slot.endMin), tz) });
    first ??= slot.startDay;
    last = slot.endDay;
    // A start in the next day's capacity for the next operation; the same point within the day otherwise.
    const par = Math.max(1, Math.round(num(load.centers.get(wc)?.data.capacity)) || 1);
    cursor = { day: slot.endDay, min: slot.endMin / par };
  }
  const patch: Record<string, unknown> = {};
  if (first && (!str(wo.data.plannedStart) || opts.from || str(wo.data.plannedStart) < today)) patch.plannedStart = first;
  if (last) patch.plannedEnd = last;
  else if (!str(wo.data.plannedEnd) && (opts.from || str(wo.data.plannedStart))) patch.plannedEnd = opts.from || str(wo.data.plannedStart);
  if (Object.keys(patch).length) await patchData(orgId, woId, patch);
}

/**
 * The scheduler run: every open work order, most urgent and earliest due first, is planned again
 * from today against the capacity of the work centers. Returns the number scheduled.
 */
export async function runScheduler(cu: CU) {
  const orgId = cu.org.id;
  const { wos } = await openOperations(orgId);
  const load = new Load(await workCenters(orgId));
  const list = [...wos.values()].sort(
    (a, b) =>
      Number(b.data.status === 'In Progress') - Number(a.data.status === 'In Progress') ||
      (PRIORITY_ORDER[str(a.data.priority)] ?? 2) - (PRIORITY_ORDER[str(b.data.priority)] ?? 2) ||
      (str(a.data.plannedEnd) || '9999').localeCompare(str(b.data.plannedEnd) || '9999') ||
      a.name.localeCompare(b.name),
  );
  for (const w of list) await scheduleWorkOrder(cu, w.id, { load, from: isoDay() });
  return list.length;
}

/** Drag-and-drop: an operation moved to a day; it and the operations after it are planned from there. */
export async function moveOperation(cu: CU, opId: string, day: string) {
  const op = await rawRecord(cu.org.id, 'MfgOperation', opId);
  if (!op) return { ok: false as const, error: 'Operation not found' };
  if (['Done', 'Cancelled'].includes(str(op.data.status))) return { ok: false as const, error: `A ${str(op.data.status).toLowerCase()} operation can't be moved` };
  await scheduleWorkOrder(cu, str(op.data.workOrder), { from: day, fromSeq: num(op.data.sequence) });
  return { ok: true as const };
}

/** Drag-and-drop: a work order moved to start on a day. */
export async function moveWorkOrder(cu: CU, woId: string, day: string) {
  const wo = await rawRecord(cu.org.id, 'WorkOrder', woId);
  if (!wo) return { ok: false as const, error: 'Work order not found' };
  if (['Done', 'Cancelled'].includes(str(wo.data.status))) return { ok: false as const, error: `A ${str(wo.data.status).toLowerCase()} work order can't be moved` };
  await patchData(cu.org.id, woId, { plannedStart: day });
  await scheduleWorkOrder(cu, woId, { from: day });
  return { ok: true as const };
}
