/**
 * Fleet: odometer readings kept on the vehicle, handing a car to its next driver, fleet contracts
 * that expire, and costs by vehicle and month (services and contracts). Server-only.
 */
import { isId, isoDay, num, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { addDays } from '@/lib/inventory/stock';
import { addMonthsTo, hrSave, type Values } from './common';

type Result = { ok: true; message: string } | { ok: false; error: string };

export async function vehicleLogAfterSave(cu: CU, saved: Values) {
  if (!isId(saved.vehicle) || !(num(saved.odometer) > 0)) return;
  const v = await rawRecord(cu.org.id, 'Vehicle', saved.vehicle);
  if (v && num(saved.odometer) > num(v.data.odometer)) await hrSave(cu, 'Vehicle', v.id, { odometer: num(saved.odometer) });
}

export async function vehicleLogBeforeSave(cu: CU, next: Values, errors: Record<string, string>) {
  if (next.logType === 'Odometer' && !(num(next.odometer) > 0)) errors.odometer ||= 'Enter the odometer reading';
  if (next.logType === 'Odometer' && !num(next.amount)) next.amount = 0;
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
  await hrSave(cu, 'Vehicle', v.id, { driver: v.data.futureDriver, futureDriver: null, odometer: km > num(v.data.odometer) ? km : undefined, status: ['Requested', 'Ordered', 'Idle'].includes(str(v.data.status)) ? 'Active' : v.data.status });
  await hrSave(cu, 'VehicleLog', null, { vehicle: v.id, logType: km ? 'Odometer' : 'Other', logDate: isoDay(), odometer: km || undefined, amount: 0, driver: to?.id, description: `Handed over${from ? ` from ${from.name}` : ''} to ${to?.name ?? 'the next driver'}` });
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

/** Contracts past their end are expired; a to-do 30 days before one ends. */
export async function fleetDaily(cu: CU, day = isoDay()) {
  const { saveRecord } = await import('@/lib/data/records');
  for (const c of await rawRecords(cu.org.id, 'FleetContract', undefined, 10000)) {
    if (c.data.status !== 'Running' || !str(c.data.endDate)) continue;
    if (str(c.data.endDate) < day) await hrSave(cu, 'FleetContract', c.id, { status: 'Expired' });
    else if (str(c.data.endDate) === addDays(day, 30)) {
      const v = await rawRecord(cu.org.id, 'Vehicle', c.data.vehicle);
      await saveRecord(cu, 'FollowUp', null, { name: `${str(c.data.contractType)} ${c.name} for ${v?.name ?? 'a vehicle'} ends on ${str(c.data.endDate)}`.slice(0, 255), type: 'To-do', status: 'Open', priority: 'Normal', dueDate: day, relatedObject: 'FleetContract', relatedId: c.id }, { quiet: true, skipDuplicateCheck: true });
    }
  }
}

export const isCar = (v: RawRecord) => ['Car', 'Van / Pickup', ''].includes(str(v.data.vehicleType));
