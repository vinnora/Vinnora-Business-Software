/**
 * Fleet: odometer and hour-meter readings kept on the vehicle (and copied to its service schedules
 * and tyres), handing a car to its next driver, fleet contracts that expire, renewal to-dos, and
 * costs by vehicle and month (logs and contracts). Server-only.
 */
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { addDays, eqData } from '@/lib/inventory/stock';
import { firstTime, tasks } from '@/lib/ops/tasks';
import { addMonthsTo, hrSave, type Values } from '@/lib/hr/common';
import { DOC_WARN_DAYS, VEHICLE_DOCUMENTS } from '@/lib/metadata/fleet-objects';

/** Saves as the fleet engine: the fleet and people rules leave the record alone. */
export const fleetSave = hrSave;

/**
 * A vehicle's meters moved (a trip closed, fuel filled, a workshop visit): the vehicle keeps the
 * highest reading, and its service schedules and fitted tyres get a copy so "km left" stays right.
 */
export async function metersMoved(cu: CU, vehicleId: unknown, odometer: unknown, hours?: unknown) {
  const v = await rawRecord(cu.org.id, 'Vehicle', vehicleId);
  if (!v) return;
  const km = Math.max(num(odometer), num(v.data.odometer));
  const hrs = Math.max(num(hours), num(v.data.hourMeter));
  if (km > num(v.data.odometer) || hrs > num(v.data.hourMeter)) await fleetSave(cu, 'Vehicle', v.id, { odometer: km > num(v.data.odometer) ? km : undefined, hourMeter: hrs > num(v.data.hourMeter) ? hrs : undefined });
  await copyMeters(cu.org.id, v.id, km, hrs);
}

/** The vehicle's readings on its service schedules and fitted tyres (system fields: no rules run). */
export async function copyMeters(orgId: string, vehicleId: string, km: number, hrs: number) {
  for (const s of await rawRecords(orgId, 'ServiceSchedule', eqData('vehicle', vehicleId), 500)) {
    if (num(s.data.currentOdometer) !== km || num(s.data.currentHours) !== hrs) await patchData(orgId, s.id, { currentOdometer: km, currentHours: hrs });
  }
  for (const t of await rawRecords(orgId, 'VehicleTyre', eqData('vehicle', vehicleId), 500)) {
    if (!str(t.data.removedOn) && num(t.data.currentOdometer) !== km) await patchData(orgId, t.id, { currentOdometer: km });
  }
}

type Result = { ok: true; message: string } | { ok: false; error: string };

export async function vehicleLogAfterSave(cu: CU, saved: Values) {
  if (isId(saved.vehicle) && num(saved.odometer) > 0) await metersMoved(cu, saved.vehicle, saved.odometer);
}

export async function vehicleLogBeforeSave(cu: CU, next: Values, errors: Record<string, string>) {
  if (next.logType === 'Odometer' && !(num(next.odometer) > 0)) errors.odometer ||= 'Enter the odometer reading';
  if (next.logType === 'Odometer' && !num(next.amount)) next.amount = 0;
  // Fuel: the amount from litres and rate when it is left blank.
  if (next.logType === 'Fuel' && !num(next.amount) && num(next.litres) > 0 && num(next.ratePerLitre) > 0) next.amount = round2(num(next.litres) * num(next.ratePerLitre));
  if (!isId(next.driver) && isId(next.vehicle)) {
    const v = await rawRecord(cu.org.id, 'Vehicle', next.vehicle);
    if (isId(v?.data.driver)) next.driver = v.data.driver;
  }
}

/** The next driver takes the car: logged with the odometer reading. */
export async function handOver(cu: CU, vehicleId: string, input: { odometer?: number }): Promise<Result> {
  const v = await rawRecord(cu.org.id, 'Vehicle', vehicleId);
  if (!v) return { ok: false, error: 'Vehicle not found' };
  if (!isId(v.data.futureDriver)) return { ok: false, error: 'Set the next driver first' };
  const from = isId(v.data.driver) ? await rawRecord(cu.org.id, 'Employee', v.data.driver) : null;
  const to = await rawRecord(cu.org.id, 'Employee', v.data.futureDriver);
  const km = num(input.odometer) || num(v.data.odometer);
  await fleetSave(cu, 'Vehicle', v.id, { driver: v.data.futureDriver, futureDriver: null, odometer: km > num(v.data.odometer) ? km : undefined, status: v.data.status === 'Idle' ? 'Active' : v.data.status });
  await fleetSave(cu, 'VehicleLog', null, { vehicle: v.id, logType: km ? 'Odometer' : 'Other', logDate: isoDay(), odometer: km || undefined, amount: 0, driver: to?.id, description: `Handed over${from ? ` from ${from.name}` : ''} to ${to?.name ?? 'the next driver'}` });
  return { ok: true, message: `${v.name} handed over to ${to?.name ?? 'the next driver'}` };
}

const MONTHS_PER = { Month: 1, Quarter: 3, Year: 12 } as Record<string, number>;

/** Costs by vehicle and month: services and other logs as they happened, contracts as they fall due. */
export async function fleetCosts(orgId: string, months = 12) {
  const end = isoDay().slice(0, 7);
  const list = Array.from({ length: months }, (_, i) => addMonthsTo(end, i - months + 1));
  const [vehicles, logs, contracts] = await Promise.all([rawRecords(orgId, 'Vehicle', undefined, 2000), rawRecords(orgId, 'VehicleLog', undefined, 100000), rawRecords(orgId, 'FleetContract', undefined, 10000)]);
  const rows = vehicles
    .map((v) => {
      const byMonth = new Map<string, { service: number; contract: number }>(list.map((m) => [m, { service: 0, contract: 0 }]));
      const byType = new Map<string, number>();
      for (const l of logs.filter((x) => x.data.vehicle === v.id)) {
        const m = str(l.data.logDate).slice(0, 7);
        const cell = byMonth.get(m);
        if (!cell) continue;
        cell.service += num(l.data.amount);
        byType.set(str(l.data.logType) || 'Other', (byType.get(str(l.data.logType) || 'Other') ?? 0) + num(l.data.amount));
      }
      for (const c of contracts.filter((x) => x.data.vehicle === v.id)) {
        const start = str(c.data.startDate).slice(0, 7);
        const stop = str(c.data.endDate).slice(0, 7) || '9999-12';
        const every = MONTHS_PER[str(c.data.frequency)] ?? 0;
        for (const m of list) {
          const cell = byMonth.get(m)!;
          if (m === start) cell.contract += num(c.data.activationCost);
          if (m < start || m > stop) continue;
          const since = (Number(m.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(m.slice(5)) - Number(start.slice(5));
          if (every ? since % every === 0 : m === start) cell.contract += num(c.data.recurringCost);
        }
      }
      const total = [...byMonth.values()].reduce((s, x) => s + x.service + x.contract, 0);
      return { v, byMonth, byType, total: round2(total), contracts: round2([...byMonth.values()].reduce((s, x) => s + x.contract, 0)), services: round2([...byMonth.values()].reduce((s, x) => s + x.service, 0)) };
    })
    .sort((a, b) => b.total - a.total);
  return { months: list, rows };
}

/**
 * The daily fleet run: contracts past their end are expired, and a to-do is raised the warning days
 * before a contract ends, a vehicle document (insurance, FC, permit, road tax, PUC) expires or a
 * driver's or conductor's licence runs out. `since`: the last day this was done, so no warning is missed.
 */
export async function fleetDaily(cu: CU, day = isoDay(), since = addDays(day, -1)) {
  const orgId = cu.org.id;
  const work = tasks('fleet daily', orgId);
  const { saveRecord } = await import('@/lib/data/records');
  const [after, upTo] = [addDays(since, DOC_WARN_DAYS), addDays(day, DOC_WARN_DAYS)];
  const due = (date: string) => date > after && date <= upTo;
  const todo = (name: string, relatedObject: string, relatedId: string, key: string) =>
    firstTime(orgId, `${relatedId}:${key}`, () => saveRecord(cu, 'FollowUp', null, { name: name.slice(0, 255), type: 'To-do', status: 'Open', priority: 'High', dueDate: day, relatedObject, relatedId }, { quiet: true, skipDuplicateCheck: true }));
  const vehicles = await rawRecords(cu.org.id, 'Vehicle', undefined, 5000);
  const vehicleName = (id: unknown) => vehicles.find((v) => v.id === id)?.name ?? 'a vehicle';
  await work.each('contracts', await rawRecords(orgId, 'FleetContract', undefined, 10000), async (c) => {
    const end = str(c.data.endDate);
    if (c.data.status !== 'Running' || !end) return;
    if (end < day) await fleetSave(cu, 'FleetContract', c.id, { status: 'Expired' });
    else if (due(end)) await todo(`${str(c.data.contractType)} ${c.name} for ${vehicleName(c.data.vehicle)} ends on ${end}`, 'FleetContract', c.id, `end:${end}`);
  });
  await work.each('vehicle documents', vehicles.filter((v) => VEHICLE_DOCUMENTS.some(([f]) => due(str(v.data[f])))), async (v) => {
    for (const [field, label] of VEHICLE_DOCUMENTS) {
      const end = str(v.data[field]);
      if (due(end)) await todo(`${label} of ${v.name} expires on ${end}: renew it`, 'Vehicle', v.id, `${field}:${end}`);
    }
  });
  await work.each('licences', await rawRecords(orgId, 'Employee', sql`${records.data}->>'licenceExpiry' > ${after} and ${records.data}->>'licenceExpiry' <= ${upTo}`, 5000), async (e) => {
    const end = str(e.data.licenceExpiry);
    if (!['Resigned', 'Terminated'].includes(str(e.data.status))) await todo(`Licence of ${e.name} expires on ${end}: renew it`, 'Employee', e.id, `licence:${end}`);
  });
  work.end();
}

export const isCar = (v: RawRecord) => ['Car', 'Van / Pickup', ''].includes(str(v.data.vehicleType));
