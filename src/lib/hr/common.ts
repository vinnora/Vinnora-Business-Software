/**
 * Shared people helpers: who is HR, who manages whom, employees of users, working schedules, holidays
 * and blocked days, working days between dates, signed links for pages opened without signing in.
 * Server-only.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getSecret } from '@/lib/auth/session';
import { objectAccess } from '@/lib/data/access';
import { adminContext, isId, isoDay, num, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { addDays, asEngine, eqData } from '@/lib/inventory/stock';

export type Values = Record<string, unknown>;

/** HR managers and administrators: they see pay and private notes and approve at the HR stage. */
export const isHr = (cu: CU) => objectAccess(cu, 'Payslip').read && objectAccess(cu, 'Employee').edit;

export const keep = (v: Values) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== ''));

const admins = new Map<string, { cu: CU; at: number }>();
/**
 * Who the people engine saves as. Its callers have already checked the person may do this (their own
 * attendance, a shift they take, a follow-up record for their leave…), but HR-private records such
 * as attendance and payslip inputs can't be written with an employee's own access: the workspace
 * administrator's access is used, and the record stays owned by the person who acted.
 */
async function actor(cu: CU): Promise<CU> {
  if (cu.profile?.name === 'Administrator') return cu;
  const hit = admins.get(cu.org.id);
  if (hit && Date.now() - hit.at < 60000) return hit.cu;
  const admin = await adminContext(cu.org.id);
  if (admin) admins.set(cu.org.id, { cu: admin, at: Date.now() });
  return admin ?? cu;
}
const owned = (cu: CU, id: string | null, v: Values) => (id || v.ownerId !== undefined ? keep(v) : { ...keep(v), ownerId: cu.user.id });

/** Saves as the people engine: the HR rules leave the record alone. */
export async function hrSave(cu: CU, object: string, id: string | null, v: Values) {
  const { saveRecord } = await import('@/lib/data/records');
  const as = await actor(cu);
  return asEngine({ hr: true }, () => saveRecord(as, object, id, owned(cu, id, v), { quiet: true, skipDuplicateCheck: true }));
}
/**
 * Saves as the person, rules and all, with the administrator's record access: for changes the caller
 * has already allowed (an approver deciding on a team member's request they don't own).
 */
export async function personSave(cu: CU, object: string, id: string | null, v: Values) {
  const { saveRecord } = await import('@/lib/data/records');
  return saveRecord(cu, object, id, keep(v), { quiet: true, skipDuplicateCheck: true, accessAs: await actor(cu) });
}
/** Saves with the usual rules running (as the administrator: see `actor`). */
export async function ruleSave(cu: CU, object: string, id: string | null, v: Values) {
  const { saveRecord } = await import('@/lib/data/records');
  return saveRecord(await actor(cu), object, id, owned(cu, id, v), { quiet: true, skipDuplicateCheck: true });
}

/** The Employee record of a user. */
export async function employeeOfUser(orgId: string, userId: string): Promise<RawRecord | null> {
  const [e] = await rawRecords(orgId, 'Employee', eqData('user', userId), 1);
  return e ?? null;
}
export const ACTIVE_STATUSES = ['Active', 'On Probation', 'On Notice'];
export const isCurrent = (e: RawRecord, day = isoDay()) =>
  ACTIVE_STATUSES.includes(str(e.data.status) || 'Active') || (Boolean(str(e.data.lastWorkingDay)) && str(e.data.lastWorkingDay) >= day && !['Terminated'].includes(str(e.data.status)));

export async function employees(orgId: string): Promise<RawRecord[]> {
  return (await rawRecords(orgId, 'Employee', undefined, 20000)).sort((a, b) => a.name.localeCompare(b.name));
}

/** The user of an employee's manager. */
export async function managerUserOf(orgId: string, emp: RawRecord | null): Promise<string | null> {
  if (!emp || !isId(emp.data.manager)) return null;
  const m = await rawRecord(orgId, 'Employee', emp.data.manager);
  return isId(m?.data.user) ? m.data.user : null;
}

/** Whether the user is somewhere above the employee in the reporting line. */
export async function managesEmployee(orgId: string, userId: string, emp: RawRecord | null): Promise<boolean> {
  let cur = emp;
  for (let i = 0; i < 12 && cur && isId(cur.data.manager); i++) {
    cur = await rawRecord(orgId, 'Employee', cur.data.manager);
    if (cur?.data.user === userId) return true;
  }
  return false;
}

/** Everyone below an employee in the reporting line. */
export function teamBelow(all: RawRecord[], managerId: string): RawRecord[] {
  const out: RawRecord[] = [];
  const seen = new Set([managerId]);
  let level = [managerId];
  for (let i = 0; i < 12 && level.length; i++) {
    const next = all.filter((e) => level.includes(str(e.data.manager)) && !seen.has(e.id));
    next.forEach((e) => seen.add(e.id));
    out.push(...next);
    level = next.map((e) => e.id);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Schedules, holidays, working days                                   */
/* ------------------------------------------------------------------ */

export interface Schedule {
  id: string | null;
  name: string;
  /** Hours by weekday, Monday first. */
  hours: number[];
  hoursPerDay: number;
  flexible: boolean;
  /** Blank: the workspace's. */
  timezone: string;
}
const DAY_KEYS = ['monHours', 'tueHours', 'wedHours', 'thuHours', 'friHours', 'satHours', 'sunHours'];
export const DEFAULT_SCHEDULE: Schedule = { id: null, name: 'Monday to Friday, 9 hours', hours: [9, 9, 9, 9, 9, 0, 0], hoursPerDay: 9, flexible: false, timezone: '' };

export function scheduleFrom(r: RawRecord | null): Schedule {
  if (!r) return DEFAULT_SCHEDULE;
  const hours = DAY_KEYS.map((k) => num(r.data[k]));
  return { id: r.id, name: r.name, hours, hoursPerDay: num(r.data.hoursPerDay) || Math.max(...hours) || 8, flexible: r.data.flexible === true, timezone: str(r.data.timezone) };
}

/** The schedule an employee works to: the contract's, else their own, else Monday to Friday. */
export async function scheduleOf(orgId: string, emp: RawRecord | null, contract?: RawRecord | null): Promise<Schedule> {
  const id = isId(contract?.data.workSchedule) ? contract.data.workSchedule : isId(emp?.data.workSchedule) ? emp.data.workSchedule : null;
  return scheduleFrom(id ? await rawRecord(orgId, 'WorkSchedule', id) : null);
}

/** Monday = 0 … Sunday = 6. */
export const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
export function* eachDay(from: string, to: string) {
  for (let d = from, i = 0; d <= to && i < 800; d = addDays(d, 1), i++) yield d;
}
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
export const monthEnd = (day: string) => addDays(`${addMonthsTo(day.slice(0, 7), 1)}-01`, -1);
/** "2026-11" plus n months. */
export function addMonthsTo(ym: string, n: number) {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
export const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export interface DayOff {
  name: string;
  type: string;
  department: string | null;
}
/** Holidays and blocked days by date, between two dates. */
export async function holidayDays(orgId: string, from: string, to: string): Promise<Map<string, DayOff[]>> {
  const out = new Map<string, DayOff[]>();
  for (const h of await rawRecords(orgId, 'PublicHoliday', undefined, 5000)) {
    const a = str(h.data.holidayDate);
    const b = str(h.data.toDate) && str(h.data.toDate) >= a ? str(h.data.toDate) : a;
    if (!a || b < from || a > to) continue;
    for (const d of eachDay(a < from ? from : a, b > to ? to : b)) {
      const list = out.get(d) ?? [];
      list.push({ name: h.name, type: str(h.data.dayType) || 'Public Holiday', department: isId(h.data.department) ? h.data.department : null });
      out.set(d, list);
    }
  }
  return out;
}
const appliesTo = (h: DayOff, department: unknown) => !h.department || h.department === department;
export const publicHoliday = (days: Map<string, DayOff[]>, day: string, department: unknown) => days.get(day)?.find((h) => h.type === 'Public Holiday' && appliesTo(h, department)) ?? null;
export const blockedDay = (days: Map<string, DayOff[]>, day: string, department: unknown) => days.get(day)?.find((h) => h.type === 'No Time Off Day' && appliesTo(h, department)) ?? null;

/** Working days of an employee between two dates: scheduled days that are not public holidays. */
export async function workingDays(orgId: string, emp: RawRecord | null, from: string, to: string, schedule?: Schedule): Promise<string[]> {
  if (!from || !to || to < from) return [];
  const s = schedule ?? (await scheduleOf(orgId, emp));
  const hol = await holidayDays(orgId, from, to);
  return [...eachDay(from, to)].filter((d) => s.hours[weekday(d)] > 0 && !publicHoliday(hol, d, emp?.data.department));
}

/* ------------------------------------------------------------------ */
/* Signed links                                                        */
/* ------------------------------------------------------------------ */

const sign = (kind: string, id: string) => createHmac('sha256', getSecret()).update(`vinnora-hr-${kind}:${id}`).digest('base64url').slice(0, 24);

/** A token for a page opened without signing in: <id>.<signature>. */
export const hrToken = (kind: string, id: string) => `${id}.${sign(kind, id)}`;

/** The id behind a token, when the signature is right. */
export function openHrToken(kind: string, token: string): string | null {
  const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{24})$/.exec(token);
  if (!m) return null;
  const want = Buffer.from(sign(kind, m[1]));
  const given = Buffer.from(m[2]);
  return want.length === given.length && timingSafeEqual(want, given) ? m[1] : null;
}

/** Org-wide links (careers page, attendance kiosk): the org id signed. */
export const orgToken = (kind: string, orgId: string) => hrToken(kind, orgId);

/** Kiosk PINs are kept hashed on the employee (not a field, so never shown). */
export const pinHash = (orgId: string, employeeId: string, pin: string) => createHmac('sha256', getSecret()).update(`vinnora-pin:${orgId}:${employeeId}:${pin}`).digest('hex');
