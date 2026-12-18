/**
 * The Fleet home: how things stand first, as red / amber / green bars (renewals of insurance, FC,
 * permit, road tax and licences; services and tyres; vehicles), then this month's running (km, mileage, revenue, expenses, profit), six months of
 * profit, and what needs attention (services and tyres due, documents and licences expiring,
 * vehicles drinking more diesel than their kind, vehicles in the workshop). Server-only.
 */
import { sql } from 'drizzle-orm';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { num, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { dateFromToday, formatDateIN, formatINRShort, formatNumberIN } from '@/lib/india';
import { addDays, daysBetween } from '@/lib/inventory/stock';
import { addMonthsTo, monthLabel } from '@/lib/hr/common';
import type { AppHomeData, HomeHealth, HomeList, HomeMetric, HomeRow, HomeTrend } from '@/lib/home/app-home';
import { resolvePeriod } from './period';
import { DOC_WARN_DAYS, SERVICE_WARN_DAYS, SERVICE_WARN_HOURS, SERVICE_WARN_KM, TYRE_WARN_KM, VEHICLE_DOCUMENTS } from '@/lib/metadata/fleet-objects';

/** A vehicle whose km/L is this far below the average of its type is flagged. */
export const LOW_MILEAGE = 0.2;
/** Km a vehicle runs a day when it has no route: only to rank km-based services against dated ones. */
const KM_A_DAY = 120;

const since = (field: string, from: string) => sql`${records.data}->>${field} >= ${from}`;
/** First day of the Indian financial year (1 April) a date falls in. */
export const fyStart = (d: string) => (Number(d.slice(5, 7)) >= 4 ? `${d.slice(0, 4)}-04-01` : `${Number(d.slice(0, 4)) - 1}-04-01`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface Running {
  km: number;
  loads: number;
  litres: number;
  fuelCost: number;
  otherCost: number;
  revenue: number;
}
/** Km, loads, diesel, costs and revenue of some trips and logs. */
export function running(trips: RawRecord[], logs: RawRecord[]): Running {
  const r: Running = { km: 0, loads: 0, litres: 0, fuelCost: 0, otherCost: 0, revenue: 0 };
  for (const t of trips) {
    r.km += Math.max(0, num(t.data.closingOdometer) && num(t.data.openingOdometer) ? num(t.data.closingOdometer) - num(t.data.openingOdometer) : 0);
    r.loads += num(t.data.loads);
    r.revenue += num(t.data.revenue);
  }
  for (const l of logs) {
    if (l.data.logType === 'Fuel') {
      r.litres += num(l.data.litres);
      r.fuelCost += num(l.data.amount);
    } else r.otherCost += num(l.data.amount);
  }
  return r;
}
export const expenses = (r: Running) => r.fuelCost + r.otherCost;
export const mileage = (r: Running) => (r.litres > 0 ? r.km / r.litres : null);

export interface Due {
  id: string;
  object: 'ServiceSchedule' | 'VehicleTyre';
  vehicle: string;
  what: string;
  left: string;
  overdue: boolean;
  /** Days until due (estimated from km for km-based items): lower is more urgent. */
  rank: number;
}
/** Services and tyres that are overdue or inside their warning, most urgent first. */
export function dueItems(vehicles: RawRecord[], schedules: RawRecord[], tyres: RawRecord[], today: string): Due[] {
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  const out: Due[] = [];
  for (const s of schedules) {
    const v = byId.get(str(s.data.vehicle));
    if (!v) continue;
    const km = num(s.data.intervalKm) > 0 && s.data.lastDoneOdometer != null ? num(s.data.lastDoneOdometer) + num(s.data.intervalKm) - num(v.data.odometer) : null;
    const days = num(s.data.intervalDays) > 0 && str(s.data.lastDoneDate) ? daysBetween(today, addDays(str(s.data.lastDoneDate), num(s.data.intervalDays))) : null;
    const hrs = num(s.data.intervalHours) > 0 && s.data.lastDoneHours != null ? num(s.data.lastDoneHours) + num(s.data.intervalHours) - num(v.data.hourMeter) : null;
    const overdue = (km !== null && km <= 0) || (days !== null && days <= 0) || (hrs !== null && hrs <= 0);
    const soon = (km !== null && km <= SERVICE_WARN_KM) || (days !== null && days <= SERVICE_WARN_DAYS) || (hrs !== null && hrs <= SERVICE_WARN_HOURS);
    if (!overdue && !soon) continue;
    const left = [km !== null ? `${formatNumberIN(km)} km` : '', days !== null ? `${days} days` : '', hrs !== null ? `${formatNumberIN(hrs)} hrs` : ''].filter(Boolean).join(' · ');
    out.push({ id: s.id, object: 'ServiceSchedule', vehicle: v.name, what: str(s.data.serviceType), left, overdue, rank: Math.min(days ?? 1e9, km !== null ? km / KM_A_DAY : 1e9, hrs !== null ? hrs / 8 : 1e9) });
  }
  for (const t of tyres) {
    const v = byId.get(str(t.data.vehicle));
    if (!v || str(t.data.removedOn) || !(num(t.data.lifeKm) > 0) || t.data.fittedOdometer == null) continue;
    const km = num(t.data.lifeKm) - Math.max(0, num(v.data.odometer) - num(t.data.fittedOdometer));
    if (km > TYRE_WARN_KM) continue;
    out.push({ id: t.id, object: 'VehicleTyre', vehicle: v.name, what: `Tyre, ${str(t.data.position)}`, left: `${formatNumberIN(km)} km`, overdue: km <= 0, rank: km / KM_A_DAY });
  }
  return out.sort((a, b) => a.rank - b.rank);
}

export interface Expiry {
  id: string;
  object: 'Vehicle' | 'Employee' | 'FleetContract';
  name: string;
  document: string;
  expiry: string;
  days: number;
}
/** Vehicle documents, crew licences and contracts with an end date, soonest first. */
export function expiries(vehicles: RawRecord[], employees: RawRecord[], contracts: RawRecord[], today: string): Expiry[] {
  const out: Expiry[] = [];
  const add = (object: Expiry['object'], id: string, name: string, document: string, expiry: string) => expiry && out.push({ id, object, name, document, expiry, days: daysBetween(today, expiry) });
  for (const v of vehicles) for (const [field, label] of VEHICLE_DOCUMENTS) add('Vehicle', v.id, v.name, label, str(v.data[field]));
  for (const e of employees) if (!['Resigned', 'Terminated'].includes(str(e.data.status))) add('Employee', e.id, e.name, 'Licence', str(e.data.licenceExpiry));
  for (const c of contracts) if (c.data.status === 'Running') add('FleetContract', c.id, vehicles.find((v) => v.id === c.data.vehicle)?.name ?? c.name, str(c.data.contractType) || 'Contract', str(c.data.endDate));
  return out.sort((a, b) => a.expiry.localeCompare(b.expiry));
}

/** Vehicles whose km/L is LOW_MILEAGE below the average of their type, worst first. */
export function lowMileage(vehicles: RawRecord[], trips: RawRecord[], logs: RawRecord[]) {
  const rows = vehicles.map((v) => ({ v, r: running(trips.filter((t) => t.data.vehicle === v.id), logs.filter((l) => l.data.vehicle === v.id)) })).filter((x) => mileage(x.r) !== null);
  const byType = new Map<string, { km: number; litres: number }>();
  for (const { v, r } of rows) {
    const t = byType.get(str(v.data.vehicleType)) ?? { km: 0, litres: 0 };
    byType.set(str(v.data.vehicleType), { km: t.km + r.km, litres: t.litres + r.litres });
  }
  return rows
    .map(({ v, r }) => {
      const t = byType.get(str(v.data.vehicleType))!;
      return { v, kmpl: mileage(r)!, typeAvg: t.litres > 0 ? t.km / t.litres : 0 };
    })
    .filter((x) => x.typeAvg > 0 && x.kmpl < x.typeAvg * (1 - LOW_MILEAGE))
    .sort((a, b) => a.kmpl / a.typeAvg - b.kmpl / b.typeAvg);
}

export async function fleetHome(cu: CU, base: string, filter: { period?: unknown; from?: unknown; to?: unknown } = {}): Promise<AppHomeData | null> {
  if (!objectAccess(cu, 'Vehicle').read) return null;
  const orgId = cu.org.id;
  const today = dateFromToday(cu.org.timezone, 0);
  const p = resolvePeriod(filter, today);
  const fy = fyStart(today);
  // The chart: the months of the period, at least six and at most twelve, ending with its last month so far.
  const lastMonth = (p.to < today ? p.to : today < p.from ? p.from : today).slice(0, 7);
  const months: string[] = [];
  for (let m = lastMonth; months.length < 12 && (months.length < 6 || m >= p.from.slice(0, 7)); m = addMonthsTo(m, -1)) months.unshift(m);
  const from = [fy, `${months[0]}-01`, p.from, p.prevFrom].sort()[0];
  const can = (api: string) => objectAccess(cu, api).read;
  const [vehicles, trips, logs, schedules, tyres, jobs, contracts, employees] = await Promise.all([
    rawRecords(orgId, 'Vehicle', undefined, 5000),
    can('FleetTrip') ? rawRecords(orgId, 'FleetTrip', since('tripDate', from), 200000) : [],
    can('VehicleLog') ? rawRecords(orgId, 'VehicleLog', since('logDate', from), 200000) : [],
    can('ServiceSchedule') ? rawRecords(orgId, 'ServiceSchedule', undefined, 20000) : [],
    can('VehicleTyre') ? rawRecords(orgId, 'VehicleTyre', undefined, 50000) : [],
    can('WorkshopJob') ? rawRecords(orgId, 'WorkshopJob', sql`${records.data}->>'status' = 'In Workshop'`, 500) : [],
    can('FleetContract') ? rawRecords(orgId, 'FleetContract', undefined, 10000) : [],
    can('Employee') ? rawRecords(orgId, 'Employee', sql`coalesce(${records.data}->>'licenceExpiry', '') <> ''`, 5000) : [],
  ]);
  const inMonth = (m: string) => running(trips.filter((t) => str(t.data.tripDate).startsWith(m)), logs.filter((l) => str(l.data.logDate).startsWith(m)));
  const between = (a: string, b: string) => running(trips.filter((t) => str(t.data.tripDate) >= a && str(t.data.tripDate) <= b), logs.filter((l) => str(l.data.logDate) >= a && str(l.data.logDate) <= b));
  const now = between(p.from, p.to);
  const before = between(p.prevFrom, p.prevTo);
  const vs = (a: number, b: number) => (b > 0 ? `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}% vs ${p.previous}` : undefined);
  const active = vehicles.filter((v) => (str(v.data.status) || 'Active') === 'Active');
  const inService = vehicles.filter((v) => v.data.status === 'In Service').length;
  const kmpl = mileage(now);
  const spent = expenses(now);
  const profit = now.revenue - spent;

  const due = dueItems(vehicles, schedules, tyres, today);
  const expiring = expiries(vehicles, employees, contracts, today).filter((e) => e.days <= DOC_WARN_DAYS);
  const expired = expiring.filter((e) => e.days < 0).length;
  const overdue = due.filter((d) => d.overdue).length;

  // How things stand, in the colours everyone knows: red expired or overdue, amber due soon, green in order.
  const tracked = expiries(vehicles, employees, contracts, today).length;
  const watched = schedules.length + tyres.filter((t) => !str(t.data.removedOn)).length;
  const health: HomeHealth[] = [
    {
      key: 'renewals',
      title: 'Insurance, FC, permit, tax and licences',
      href: `${base}/fleet?view=renewals`,
      segments: [
        { label: 'Expired', value: expired, tone: 'red' },
        { label: `Due in ${DOC_WARN_DAYS} days`, value: expiring.length - expired, tone: 'amber' },
        { label: 'Valid', value: Math.max(0, tracked - expiring.length), tone: 'green' },
      ],
    },
    {
      key: 'services',
      title: 'Services and tyres',
      href: `${base}/ServiceSchedule`,
      segments: [
        { label: 'Overdue', value: overdue, tone: 'red' },
        { label: 'Due soon', value: due.length - overdue, tone: 'amber' },
        { label: 'OK', value: Math.max(0, watched - due.length), tone: 'green' },
      ],
    },
    {
      key: 'vehicles',
      title: 'Vehicles',
      href: `${base}/Vehicle`,
      segments: [
        { label: 'Running', value: active.length, tone: 'green' },
        { label: 'In service', value: inService, tone: 'amber' },
        { label: 'Idle', value: vehicles.length - active.length - inService, tone: 'grey' },
      ],
    },
  ];

  const margin = now.revenue > 0 ? Math.round((profit / now.revenue) * 100) : null;
  const metrics: HomeMetric[] = [
    { key: 'km', label: `Km run ${p.phrase}`, value: `${formatNumberIN(now.km)} km`, sub: [plural(now.loads, 'load / trip', 'loads / trips'), vs(now.km, before.km)].filter(Boolean).join(' · '), tone: 'blue', icon: 'gauge', href: `${base}/FleetTrip` },
    { key: 'kmpl', label: `Mileage ${p.phrase}`, value: kmpl === null ? '—' : `${kmpl.toFixed(2)} km/L`, sub: `${formatNumberIN(now.litres)} litres of diesel`, tone: 'blue', icon: 'fuel', href: `${base}/VehicleLog` },
    { key: 'revenue', label: `Revenue ${p.phrase}`, value: formatINRShort(now.revenue), sub: vs(now.revenue, before.revenue), tone: 'green', icon: 'rupee', href: `${base}/FleetTrip` },
    { key: 'cost', label: `Expenses ${p.phrase}`, value: formatINRShort(spent), sub: `Diesel ${formatINRShort(now.fuelCost)} · other ${formatINRShort(now.otherCost)}`, tone: 'grey', icon: 'wallet', href: `${base}/VehicleLog` },
    { key: 'profit', label: `Net profit ${p.phrase}`, value: formatINRShort(profit), sub: margin === null ? undefined : `${margin}% margin`, alert: profit < 0, tone: profit < 0 ? 'red' : 'green', icon: profit < 0 ? 'down' : 'up', href: `${base}/fleet?view=summary` },
    { key: 'perkm', label: `Cost per km ${p.phrase}`, value: now.km > 0 ? `₹${(spent / now.km).toFixed(2)}` : '—', sub: now.km > 0 ? `Earns ₹${(now.revenue / now.km).toFixed(2)} a km` : undefined, alert: now.km > 0 && spent > now.revenue, tone: now.km > 0 && spent > now.revenue ? 'red' : 'blue', icon: 'road', href: `${base}/fleet?view=summary` },
  ];

  const points = [];
  for (const m of months) {
    const r = inMonth(m);
    points.push({ label: monthLabel(m), actual: Math.round(r.revenue - expenses(r)), forecast: null });
  }
  const trend: HomeTrend = { title: 'Net profit by month', note: 'Trip revenue less diesel and every other vehicle expense.', kind: 'currency', points };

  const thirsty = lowMileage(vehicles, trips.filter((t) => str(t.data.tripDate) >= fy), logs.filter((l) => str(l.data.logDate) >= fy));
  const vehicleName = (id: unknown) => vehicles.find((v) => v.id === id)?.name ?? '';
  const row = (r: HomeRow) => r;
  const lists: HomeList[] = [
    {
      key: 'renewals',
      title: `Insurance, FC, permit, tax and licences due in ${DOC_WARN_DAYS} days`,
      icon: 'alert',
      href: `${base}/fleet?view=renewals`,
      empty: 'Nothing expires in the next 30 days.',
      total: expiring.length,
      rows: expiring.slice(0, 12).map((e) => row({ id: `${e.id}-${e.document}`, href: `${base}/${e.object}/${e.id}`, name: `${e.name} · ${e.document}`, detail: e.days < 0 ? `Expired ${-e.days} days ago` : e.days === 0 ? 'Expires today' : `${e.days} days left`, right: formatDateIN(e.expiry), tone: e.days < 0 ? 'red' : 'amber' })),
    },
    {
      key: 'service',
      title: 'Services and tyres due',
      icon: 'alert',
      href: `${base}/ServiceSchedule`,
      empty: 'No service or tyre change is due.',
      total: due.length,
      rows: due.slice(0, 8).map((d) => row({ id: d.id, href: `${base}/${d.object}/${d.id}`, name: `${d.vehicle} · ${d.what}`, detail: d.overdue ? 'Overdue' : 'Due soon', right: d.left, tone: d.overdue ? 'red' : 'amber' })),
    },
    {
      key: 'mileage',
      title: 'Low mileage this financial year',
      icon: 'trend',
      href: `${base}/fleet`,
      empty: 'Every vehicle is close to the mileage of its type.',
      total: thirsty.length,
      rows: thirsty.slice(0, 6).map((x) => row({ id: x.v.id, href: `${base}/Vehicle/${x.v.id}`, name: x.v.name, detail: `${str(x.v.data.vehicleType)} average ${x.typeAvg.toFixed(2)} km/L`, right: `${x.kmpl.toFixed(2)} km/L`, tone: 'amber' })),
    },
    {
      key: 'workshop',
      title: 'In the workshop',
      icon: 'clock',
      href: `${base}/WorkshopJob`,
      empty: 'No vehicle is in a workshop.',
      total: jobs.length,
      rows: jobs.slice(0, 6).map((j) => {
        const late = Boolean(str(j.data.promisedDate)) && str(j.data.promisedDate) < today;
        return row({ id: j.id, href: `${base}/WorkshopJob/${j.id}`, name: `${vehicleName(j.data.vehicle)} · ${j.name}`, detail: `In since ${formatDateIN(str(j.data.dateIn))}`, right: str(j.data.promisedDate) ? `Promised ${formatDateIN(str(j.data.promisedDate))}` : 'In workshop', tone: late ? 'red' : 'amber' });
      }),
    },
  ];
  return { summary: `${formatDateIN(p.from)} to ${formatDateIN(p.to)}: what the fleet ran, earned and cost, and what needs attention now.`, period: { key: p.key, from: p.from, to: p.to }, health, metrics, trend, lists };
}
