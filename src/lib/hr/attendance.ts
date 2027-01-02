/**
 * Attendance: hours and overtime of each check-in, checking in and out (from home in the browser, or
 * at the kiosk with an employee ID or badge and a PIN), and payslips marked for recomputing when
 * attendance changes. Server-only.
 */
import { isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { eqData } from '@/lib/inventory/stock';
import { employeeOfUser, hrSave, isHr, personSave, pinHash, scheduleOf, weekday, type Schedule, type Values } from './common';

type Result = { ok: true; message: string; state?: 'in' | 'out' } | { ok: false; error: string };

/** The calendar day of a moment in a time zone. */
export const dayIn = (iso: string, tz = 'Asia/Kolkata') => !Number.isFinite(Date.parse(iso)) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

/** The day a shift counts for: the day it starts, where the employee works. A night shift stays on that day. */
export const shiftDay = (cu: CU, s: Schedule, checkIn: unknown) => dayIn(str(checkIn), s.timezone || cu.org.timezone || 'Asia/Kolkata');

export async function attendanceBeforeSave(cu: CU, next: Values, isNew: boolean, errors: Record<string, string>) {
  const orgId = cu.org.id;
  if (!isId(next.employee) && isNew) next.employee = (await employeeOfUser(orgId, cu.user.id))?.id;
  const a = Date.parse(str(next.checkIn));
  const b = Date.parse(str(next.checkOut));
  if (!Number.isFinite(a)) return;
  if (Number.isFinite(b) && b < a) {
    errors.checkOut ||= 'Check-out is before check-in';
    return;
  }
  if (!Number.isFinite(b)) {
    next.workedHours = null;
    next.overtimeHours = null;
    return;
  }
  const hours = round2((b - a) / 3600000);
  if (hours > 24) errors.checkOut ||= 'More than 24 hours: check the dates';
  next.workedHours = hours;
  const emp = isId(next.employee) ? await rawRecord(orgId, 'Employee', next.employee) : null;
  const s = await scheduleOf(orgId, emp);
  const day = shiftDay(cu, s, next.checkIn);
  // Overtime: beyond the day's scheduled hours (all of it on a day off), counting the day's other entries.
  const others = isId(next.employee)
    ? (await rawRecords(orgId, 'Attendance', eqData('employee', str(next.employee)), 3000)).filter((x) => x.data.checkIn !== next.checkIn && shiftDay(cu, s, x.data.checkIn) === day && num(x.data.workedHours) > 0)
    : [];
  const before = others.filter((x) => str(x.data.checkIn) < str(next.checkIn)).reduce((t, x) => t + num(x.data.workedHours), 0);
  const scheduled = s.flexible ? 24 : s.hours[weekday(day)];
  next.overtimeHours = round2(Math.max(0, before + hours - Math.max(scheduled, before)));
}

/** Draft payslips covering the day need recomputing. */
export async function attendanceAfterSave(cu: CU, saved: Values) {
  const orgId = cu.org.id;
  if (!isId(saved.employee)) return;
  const day = shiftDay(cu, await scheduleOf(orgId, await rawRecord(orgId, 'Employee', saved.employee)), saved.checkIn);
  for (const p of await rawRecords(orgId, 'Payslip', eqData('employee', saved.employee), 200)) {
    if (p.data.status !== 'Draft' || p.data.outdated === true) continue;
    const run = isId(p.data.payrollRun) ? await rawRecord(orgId, 'PayrollRun', p.data.payrollRun) : null;
    if (run && str(run.data.periodStart) <= day && str(run.data.periodEnd) >= day) await hrSave(cu, 'Payslip', p.id, { outdated: true });
  }
}

export async function openEntry(orgId: string, employeeId: string): Promise<RawRecord | null> {
  const list = (await rawRecords(orgId, 'Attendance', eqData('employee', employeeId), 5000)).filter((a) => !str(a.data.checkOut)).sort((a, b) => str(b.data.checkIn).localeCompare(str(a.data.checkIn)));
  return list[0] ?? null;
}

/** Checks in, or out when already in. */
export async function punch(cu: CU, emp: RawRecord, mode: string, location?: string): Promise<Result> {
  const open = await openEntry(cu.org.id, emp.id);
  const now = new Date().toISOString();
  if (open && Date.now() - Date.parse(str(open.data.checkIn)) < 20 * 3600000) {
    await personSave(cu, 'Attendance', open.id, { checkOut: now });
    const done = await rawRecord(cu.org.id, 'Attendance', open.id);
    return { ok: true, state: 'out', message: `${emp.name} checked out: ${num(done?.data.workedHours)} h${num(done?.data.overtimeHours) ? ` (${num(done?.data.overtimeHours)} h overtime)` : ''}` };
  }
  await personSave(cu, 'Attendance', null, { employee: emp.id, checkIn: now, mode, location: str(location).slice(0, 200) || undefined });
  return { ok: true, state: 'in', message: `${emp.name} checked in${mode === 'Home' ? ' from home' : ''}` };
}

/** Kiosk: employee ID or badge, and their PIN. */
export async function kioskPunch(cu: CU, code: string, pin: string): Promise<Result> {
  const c = str(code).toLowerCase();
  if (!c || !/^\d{4,6}$/.test(str(pin))) return { ok: false, error: 'Enter your employee ID or badge and your PIN' };
  const all = await rawRecords(cu.org.id, 'Employee', undefined, 20000);
  const emp = all.find((e) => str(e.data.employeeCode).toLowerCase() === c || str(e.data.badgeId).toLowerCase() === c);
  if (!emp || str(emp.data.kioskPin) !== pinHash(cu.org.id, emp.id, str(pin))) return { ok: false, error: 'ID or PIN not recognised' };
  return punch(cu, emp, 'Kiosk');
}

/** HR, or the employee themselves, sets the kiosk PIN (kept hashed, never shown). */
export async function setPin(cu: CU, employeeId: string, pin: string): Promise<Result> {
  const emp = await rawRecord(cu.org.id, 'Employee', employeeId);
  if (!emp) return { ok: false, error: 'Employee not found' };
  if (!isHr(cu) && emp.data.user !== cu.user.id) return { ok: false, error: 'Only HR or the employee can set the PIN' };
  if (!/^\d{4,6}$/.test(str(pin))) return { ok: false, error: 'The PIN is 4 to 6 digits' };
  if (!str(emp.data.employeeCode) && !str(emp.data.badgeId)) return { ok: false, error: 'Give the employee an employee ID or badge first' };
  await patchData(cu.org.id, emp.id, { kioskPin: pinHash(cu.org.id, emp.id, str(pin)) });
  return { ok: true, message: `Kiosk PIN set for ${emp.name}` };
}

export const todayIn = (cu: CU) => dayIn(new Date().toISOString(), cu.org.timezone || 'Asia/Kolkata') || isoDay();
