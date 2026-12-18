/**
 * Fleet rules run when records are saved (see src/lib/crm/hooks.ts): trips take their driver, route
 * and opening odometer from the vehicle, fuel works out its amount, service schedules and tyres
 * follow the vehicle's odometer, and a workshop job card moves the vehicle in and out of service,
 * restarts the services done and logs its bill once. Records the fleet engine saves itself are left
 * alone. Server-only.
 */
import type { ObjectDef } from '@/lib/metadata/describe';
import { isId, isoDay, num, rawRecord, rawRecords, round2, str, type CU } from '@/lib/finance/system';
import { engineContext, eqData } from '@/lib/inventory/stock';
import type { Values } from '@/lib/hr/common';
import { fleetSave, metersMoved, vehicleLogAfterSave, vehicleLogBeforeSave } from './core';

export const FLEET_RULES = new Set(['Vehicle', 'VehicleLog', 'FleetTrip', 'ServiceSchedule', 'VehicleTyre', 'WorkshopJob', 'WorkshopJobLine']);

const blank = (v: unknown) => v === undefined || v === null || v === '';

export async function fleetBeforeSave(cu: CU, obj: ObjectDef, id: string | null, next: Values, isNew: boolean, errors: Record<string, string>) {
  if (engineContext().hr) return;
  const orgId = cu.org.id;
  const vehicle = obj.apiName !== 'Vehicle' && isId(next.vehicle) ? await rawRecord(orgId, 'Vehicle', next.vehicle) : null;
  switch (obj.apiName) {
    case 'VehicleLog':
      return vehicleLogBeforeSave(cu, next, errors);
    case 'FleetTrip': {
      if (!isId(next.driver) && isId(vehicle?.data.driver)) next.driver = vehicle.data.driver;
      next.actingDriver = isId(next.driver) && isId(vehicle?.data.driver) && next.driver !== vehicle.data.driver;
      if (!isId(next.route) && isNew && isId(vehicle?.data.route)) next.route = vehicle.data.route;
      const route = isId(next.route) ? await rawRecord(orgId, 'FleetRoute', next.route) : null;
      if (route) {
        if (blank(next.fromPlace)) next.fromPlace = route.data.fromPlace;
        if (blank(next.toPlace)) next.toPlace = route.data.toPlace;
        if (isNew && (blank(next.loads) || num(next.loads) === 1) && num(route.data.tripsPerDay) > 1 && blank(next.closingOdometer)) next.loads = num(route.data.tripsPerDay);
      }
      if (isNew && blank(next.openingOdometer) && num(vehicle?.data.odometer) > 0) next.openingOdometer = num(vehicle?.data.odometer);
      // A route's distance fills the closing reading: the day's km for the trips made.
      if (route && !blank(next.openingOdometer) && blank(next.closingOdometer) && num(route.data.distanceKm) > 0) next.closingOdometer = Math.round(num(next.openingOdometer) + num(route.data.distanceKm) * Math.max(1, num(next.loads)));
      if (!blank(next.openingOdometer) && !blank(next.closingOdometer) && num(next.closingOdometer) < num(next.openingOdometer)) errors.closingOdometer ||= 'The closing odometer is below the opening one';
      return;
    }
    case 'ServiceSchedule': {
      if (vehicle) {
        const same = (await rawRecords(orgId, 'ServiceSchedule', eqData('vehicle', vehicle.id), 500)).find((s) => s.id !== id && s.data.serviceType === next.serviceType);
        if (same) errors.serviceType ||= `${vehicle.name} already has a schedule for ${str(next.serviceType)} (${same.name}): update that one`;
        next.currentOdometer = num(vehicle.data.odometer);
        next.currentHours = num(vehicle.data.hourMeter);
      }
      return;
    }
    case 'VehicleTyre': {
      if (vehicle) {
        if (isNew && blank(next.fittedOdometer) && num(vehicle.data.odometer) > 0) next.fittedOdometer = num(vehicle.data.odometer);
        if (blank(next.removedOn)) next.currentOdometer = num(vehicle.data.odometer);
      }
      if (str(next.removedOn) && str(next.fittedOn) && str(next.removedOn) < str(next.fittedOn)) errors.removedOn ||= 'Removed before it was fitted';
      return;
    }
    case 'WorkshopJob': {
      if (isNew && !isId(next.driver) && isId(vehicle?.data.driver)) next.driver = vehicle.data.driver;
      if (isNew && blank(next.odometer) && num(vehicle?.data.odometer) > 0) next.odometer = num(vehicle?.data.odometer);
      if (next.status === 'Closed' && blank(next.dateOut)) next.dateOut = isoDay();
      if (str(next.dateOut) && str(next.dateIn) && str(next.dateOut) < str(next.dateIn)) errors.dateOut ||= 'Out before it went in';
      return;
    }
  }
}

export async function fleetAfterSave(cu: CU, obj: ObjectDef, id: string, saved: Values, isNew: boolean, before: Values | null) {
  if (engineContext().hr) return;
  const orgId = cu.org.id;
  switch (obj.apiName) {
    case 'Vehicle':
      // A reading corrected by hand reaches the schedules and tyres too.
      if (!isNew && (num(saved.odometer) !== num(before?.odometer) || num(saved.hourMeter) !== num(before?.hourMeter))) await (await import('./core')).copyMeters(orgId, id, num(saved.odometer), num(saved.hourMeter));
      return;
    case 'VehicleLog':
      return vehicleLogAfterSave(cu, saved);
    case 'FleetTrip':
      if (num(saved.closingOdometer) > 0 || num(saved.closingHours) > 0) await metersMoved(cu, saved.vehicle, saved.closingOdometer, saved.closingHours);
      return;
    case 'WorkshopJob': {
      const vehicle = await rawRecord(orgId, 'Vehicle', saved.vehicle);
      if (!vehicle) return;
      const status = str(saved.status);
      const was = str(before?.status);
      if (status === 'In Workshop' && was !== 'In Workshop' && ['Active', 'Idle', ''].includes(str(vehicle.data.status))) await fleetSave(cu, 'Vehicle', vehicle.id, { status: 'In Service' });
      if (status !== 'In Workshop' && (isNew || was === 'In Workshop') && vehicle.data.status === 'In Service') {
        const others = (await rawRecords(orgId, 'WorkshopJob', eqData('vehicle', vehicle.id), 500)).some((j) => j.id !== id && j.data.status === 'In Workshop');
        if (!others) await fleetSave(cu, 'Vehicle', vehicle.id, { status: 'Active' });
      }
      if (status === 'Closed' && was !== 'Closed') {
        const done = Array.isArray(saved.servicesDone) ? (saved.servicesDone as string[]) : [];
        for (const s of await rawRecords(orgId, 'ServiceSchedule', eqData('vehicle', vehicle.id), 500)) {
          if (!done.includes(str(s.data.serviceType))) continue;
          await fleetSave(cu, 'ServiceSchedule', s.id, { lastDoneDate: str(saved.dateOut) || isoDay(), lastDoneOdometer: num(saved.odometer) || undefined, lastDoneHours: num(saved.hourMeter) || undefined });
        }
        if (num(saved.odometer) > 0 || num(saved.hourMeter) > 0) await metersMoved(cu, vehicle.id, saved.odometer, saved.hourMeter);
      }
      if (status === 'Closed') await logJobBill(cu, obj, id, saved);
      return;
    }
    case 'WorkshopJobLine': {
      // Parts added to a card that is already closed change its logged bill.
      const job = await rawRecord(orgId, 'WorkshopJob', saved.workshopJob);
      if (job?.data.status !== 'Closed') return;
      const { describeObject } = await import('@/lib/metadata/describe');
      const jobObj = await describeObject(orgId, 'WorkshopJob');
      if (jobObj) await logJobBill(cu, jobObj, job.id, job.data);
      return;
    }
  }
}

/**
 * A closed job card's final bill as one vehicle log (Service when services were done, else Repair),
 * so the cost reaches the vehicle once. Paying it is Finance's: link the vendor bill on the card.
 */
async function logJobBill(cu: CU, jobObj: ObjectDef, jobId: string, job: Values) {
  const { calculatedValues } = await import('@/lib/data/records');
  const bill = round2(num((await calculatedValues(cu, jobObj, jobId, job)).finalBill));
  const [log] = await rawRecords(cu.org.id, 'VehicleLog', eqData('workshopJob', jobId), 1);
  if (!log && bill <= 0) return;
  const services = Array.isArray(job.servicesDone) ? (job.servicesDone as string[]) : [];
  await fleetSave(cu, 'VehicleLog', log?.id ?? null, {
    vehicle: job.vehicle,
    workshopJob: jobId,
    logType: services.length ? 'Service' : 'Repair',
    logDate: str(job.dateOut) || isoDay(),
    odometer: num(job.odometer) || undefined,
    amount: bill,
    driver: isId(job.driver) ? job.driver : undefined,
    vendor: isId(job.workshop) ? job.workshop : undefined,
    vendorBill: isId(job.vendorBill) ? job.vendorBill : undefined,
    billNumber: str(job.billNumber) || undefined,
    description: (services.join(', ') || str(job.problem)).slice(0, 255) || undefined,
  });
}
