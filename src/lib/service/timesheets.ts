/**
 * Timesheets: the timer (one running per person), the week grid, typed hours in any form, rounding,
 * lock dates, submitting and approving a week, reminders, and the figures for analysis: billable
 * share against target, planned vs worked, attendance vs timesheets. Server-only.
 */
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { deleteRecord, saveRecord } from '@/lib/data/records';
import { isId, num, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { dayIn } from '@/lib/hr/attendance';
import { employeeOfUser } from '@/lib/hr/common';
import { addDays, appOrigin, emailUsers, isDay, mondayOf, parseHours, roundHours, tsSettings, type Result, type Values } from './common';
import { istDay } from '@/lib/india';

const EDITABLE = ['Draft', 'Rejected', 'Running'];
const DAY_KEYS = ['sunHours', 'monHours', 'tueHours', 'wedHours', 'thuHours', 'friHours', 'satHours'];

/** Hours an employee is expected to work on `day` (their working schedule; 8, Monday to Saturday, if none). */
export function expectedHours(schedule: RawRecord | null | undefined, day: string): number {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  if (!schedule) return dow === 0 ? 0 : 8;
  return num(schedule.data[DAY_KEYS[dow]]);
}

export async function scheduleOf(orgId: string, emp: RawRecord | null) {
  return emp && isId(emp.data.workSchedule) ? rawRecord(orgId, 'WorkSchedule', emp.data.workSchedule) : null;
}

/* ------------------------------------------------------------------ */
/* Timer                                                               */
/* ------------------------------------------------------------------ */

export async function runningTimer(orgId: string, userId: string): Promise<RawRecord | null> {
  const [t] = await rawRecords(orgId, 'Timesheet', sql`${records.data}->>'user' = ${userId} and ${records.data}->>'status' = 'Running'`, 1);
  return t ?? null;
}

export async function startTimer(cu: CU, on: { task?: string; ticket?: string; project?: string; jobCard?: string; description?: string }): Promise<Result> {
  const orgId = cu.org.id;
  const emp = await employeeOfUser(orgId, cu.user.id);
  if (!emp) return { ok: false, error: 'You need an employee record (People app) to log time' };
  const running = await runningTimer(orgId, cu.user.id);
  let stopped = '';
  if (running) {
    const r = await stopTimer(cu);
    stopped = r.ok ? `${r.message}. ` : '';
  }
  const task = isId(on.task) ? await rawRecord(orgId, 'ProjectTask', on.task) : null;
  const ticket = isId(on.ticket) ? await rawRecord(orgId, 'Ticket', on.ticket) : null;
  const job = isId(on.jobCard) ? await rawRecord(orgId, 'JobCard', on.jobCard) : null;
  const project = isId(on.project) ? on.project : str(task?.data.project) || str(ticket?.data.project) || undefined;
  const what = task?.name || (ticket ? `${ticket.name} ${str(ticket.data.subject)}` : '') || job?.name || '';
  await saveRecord(cu, 'Timesheet', null, {
    employee: emp.id,
    user: cu.user.id,
    workDate: istDay(),
    project,
    task: task?.id,
    ticket: ticket?.id,
    jobCard: job?.id,
    hours: 0,
    status: 'Running',
    timerStartedAt: new Date().toISOString(),
    billable: ticket ? ticket.data.billable === true : undefined,
    description: str(on.description).slice(0, 255) || what.slice(0, 255) || undefined,
  });
  return { ok: true, message: `${stopped}Timer started${what ? `: ${what}` : ''}` };
}

export async function stopTimer(cu: CU, description?: string): Promise<Result> {
  const t = await runningTimer(cu.org.id, cu.user.id);
  if (!t) return { ok: false, error: 'No timer is running' };
  const s = tsSettings(cu.org.settings);
  const started = Date.parse(str(t.data.timerStartedAt));
  const raw = Number.isFinite(started) ? (Date.now() - started) / 3600000 : 0;
  const hours = Math.max(roundHours(raw, num(s.roundMinutes), Boolean(s.roundUp)), 0.01);
  await saveRecord(cu, 'Timesheet', t.id, { hours, status: 'Draft', timerStartedAt: null, ...(str(description) ? { description: str(description).slice(0, 255) } : {}) });
  const mins = Math.round(hours * 60);
  return { ok: true, message: `Logged ${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m${t.data.description ? ` on ${str(t.data.description)}` : ''}` };
}

/* ------------------------------------------------------------------ */
/* Rules                                                               */
/* ------------------------------------------------------------------ */

export async function timesheetBeforeSave(cu: CU, next: Values, isNew: boolean, before: Values | null, errors: Record<string, string>) {
  const orgId = cu.org.id;
  const s = tsSettings(cu.org.settings);
  const emp = isId(next.employee) ? await rawRecord(orgId, 'Employee', next.employee) : null;
  if (emp && isId(emp.data.user)) next.user = emp.data.user;
  const task = isId(next.task) ? await rawRecord(orgId, 'ProjectTask', next.task) : null;
  const ticket = isId(next.ticket) ? await rawRecord(orgId, 'Ticket', next.ticket) : null;
  if (!isId(next.project)) next.project = str(task?.data.project) || str(ticket?.data.project) || undefined;
  if (task && isId(next.project) && task.data.project !== next.project) errors.task ||= 'That task belongs to another project';
  if (!isId(next.salesOrderLine) && isId(task?.data.salesOrderLine)) next.salesOrderLine = task!.data.salesOrderLine;
  if (isNew && !num(next.hourlyRate) && isId(next.project)) {
    const p = await rawRecord(orgId, 'Project', next.project);
    if (num(p?.data.hourlyRate)) next.hourlyRate = p!.data.hourlyRate;
    if (str(p?.data.billing) === 'Non-billable' && next.billable === undefined) next.billable = false;
  }
  // Typed hours rounded the workspace's way (not a running timer).
  const status = str(next.status);
  if (status !== 'Running' && num(s.roundMinutes) > 0 && (isNew || num(next.hours) !== num(before?.hours)) && num(next.hours) > 0) next.hours = Math.max(0.01, roundHours(num(next.hours), num(s.roundMinutes), Boolean(s.roundUp)));
  if (num(next.hours) < 0) errors.hours ||= 'Hours can’t be negative';
  if (num(next.hours) > 24) errors.hours ||= 'More than 24 hours in a day';
  // Locks: nothing on or before the lock date, nor before the employee's last approved day.
  const day = str(next.workDate);
  const deciding = before && str(before.status) !== status && ['Approved', 'Rejected', 'Invoiced'].includes(status);
  const touched = isNew || ['hours', 'workDate', 'project', 'task', 'ticket', 'billable', 'hourlyRate', 'employee'].some((k) => str(before?.[k]) !== str(next[k]));
  if (touched && !deciding) {
    if (isDay(s.lockBefore) && isDay(day) && day <= s.lockBefore) errors.workDate ||= `Timesheets up to ${s.lockBefore} are locked`;
    if (!isNew && ['Approved', 'Invoiced'].includes(str(before?.status))) errors.hours ||= 'Approved hours can’t be changed: ask your approver to refuse them first';
    if (s.lockApproved && emp && isDay(day)) {
      const [last] = await rawRecords(orgId, 'Timesheet', sql`${records.data}->>'employee' = ${emp.id} and ${records.data}->>'status' in ('Approved', 'Invoiced') and ${records.data}->>'workDate' >= ${day}`, 1);
      if (last) errors.workDate ||= `Hours up to ${str(last.data.workDate)} are approved and locked`;
    }
  }
}

/* ------------------------------------------------------------------ */
/* The week grid                                                       */
/* ------------------------------------------------------------------ */

export interface GridRow {
  key: string;
  project?: { id: string; name: string };
  task?: { id: string; name: string; allocated: number; logged: number };
  ticket?: { id: string; name: string };
  days: { hours: number; ids: string[]; locked: boolean }[];
  total: number;
}

export async function weekGrid(orgId: string, employeeId: string, monday: string) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const sheets = await rawRecords(orgId, 'Timesheet', sql`${records.data}->>'employee' = ${employeeId} and ${records.data}->>'workDate' between ${days[0]} and ${days[6]}`, 2000);
  const rows = new Map<string, GridRow>();
  const keyOf = (s: RawRecord) => `${str(s.data.project)}|${str(s.data.task)}|${str(s.data.ticket)}`;
  for (const s of sheets) {
    const k = keyOf(s);
    const row = rows.get(k) ?? { key: k, days: days.map(() => ({ hours: 0, ids: [] as string[], locked: false })), total: 0 };
    const i = days.indexOf(str(s.data.workDate));
    if (i < 0) continue;
    row.days[i].hours = round2(row.days[i].hours + num(s.data.hours));
    row.days[i].ids.push(s.id);
    if (!EDITABLE.includes(str(s.data.status))) row.days[i].locked = true;
    row.total = round2(row.total + num(s.data.hours));
    rows.set(k, row);
  }
  const ids = (n: number) => [...rows.keys()].map((k) => k.split('|')[n]).filter(isId);
  const [projects, tasks, tickets] = await Promise.all([
    rawRecords(orgId, 'Project', sql`${records.id}::text = any(${`{${ids(0).join(',')}}`}::text[])`, 500),
    rawRecords(orgId, 'ProjectTask', sql`${records.id}::text = any(${`{${ids(1).join(',')}}`}::text[])`, 500),
    rawRecords(orgId, 'Ticket', sql`${records.id}::text = any(${`{${ids(2).join(',')}}`}::text[])`, 500),
  ]);
  const logged = new Map<string, number>();
  if (tasks.length) for (const s of await rawRecords(orgId, 'Timesheet', sql`${records.data}->>'task' = any(${`{${tasks.map((t) => t.id).join(',')}}`}::text[])`, 20000)) logged.set(str(s.data.task), (logged.get(str(s.data.task)) ?? 0) + num(s.data.hours));
  for (const r of rows.values()) {
    const [p, t, k] = r.key.split('|');
    const P = projects.find((x) => x.id === p);
    const T = tasks.find((x) => x.id === t);
    const K = tickets.find((x) => x.id === k);
    if (P) r.project = { id: P.id, name: P.name };
    if (T) r.task = { id: T.id, name: T.name, allocated: num(T.data.estimatedHours), logged: round2(logged.get(T.id) ?? 0) };
    if (K) r.ticket = { id: K.id, name: `${K.name} ${str(K.data.subject)}` };
  }
  const statuses = new Set(sheets.map((s) => str(s.data.status)));
  return { days, rows: [...rows.values()].sort((a, b) => (a.project?.name ?? '').localeCompare(b.project?.name ?? '') || (a.task?.name ?? '').localeCompare(b.task?.name ?? '')), statuses, sheets };
}

/** Sets the hours of one cell of the grid: the cell's editable timesheets are changed to the new total. */
export async function setGridHours(cu: CU, input: { employee: string; day: string; project?: string; task?: string; ticket?: string; hours: string }): Promise<Result> {
  const orgId = cu.org.id;
  const s = tsSettings(cu.org.settings);
  const emp = await rawRecord(orgId, 'Employee', input.employee);
  if (!emp || !isDay(input.day)) return { ok: false, error: 'Invalid request' };
  const sched = await scheduleOf(orgId, emp);
  const hoursPerDay = num(sched?.data.hoursPerDay) || 8;
  const h = str(input.hours) === '' ? 0 : parseHours(input.hours, s.unit ?? 'hours', hoursPerDay);
  if (h === null) return { ok: false, error: `“${input.hours}” isn’t a time: try 2, 1.5, 1:30, 90m${s.unit === 'days' ? ' or 0.5 (days)' : ' or 0.5d'}` };
  const cell = (await rawRecords(orgId, 'Timesheet', sql`${records.data}->>'employee' = ${emp.id} and ${records.data}->>'workDate' = ${input.day}`, 200)).filter(
    (x) => str(x.data.project) === str(input.project) && str(x.data.task) === str(input.task) && str(x.data.ticket) === str(input.ticket) && str(x.data.status) !== 'Running',
  );
  const fixed = cell.filter((x) => !EDITABLE.includes(str(x.data.status)));
  const fixedHours = fixed.reduce((a, x) => a + num(x.data.hours), 0);
  const editable = cell.filter((x) => EDITABLE.includes(str(x.data.status)));
  const want = round2(h - fixedHours);
  if (want < 0) return { ok: false, error: `${round2(fixedHours)} h of this day are already submitted or approved` };
  if (want === 0) {
    for (const x of editable) await deleteRecord(cu, 'Timesheet', x.id);
    return { ok: true, message: 'Cleared' };
  }
  const [first, ...rest] = editable;
  for (const x of rest) await deleteRecord(cu, 'Timesheet', x.id);
  if (first) await saveRecord(cu, 'Timesheet', first.id, { hours: want, status: str(first.data.status) === 'Rejected' ? 'Draft' : first.data.status });
  else await saveRecord(cu, 'Timesheet', null, { employee: emp.id, workDate: input.day, project: isId(input.project) ? input.project : undefined, task: isId(input.task) ? input.task : undefined, ticket: isId(input.ticket) ? input.ticket : undefined, hours: want, status: 'Draft' });
  return { ok: true, message: `${round2(h)} h on ${input.day}` };
}

/** Draft hours of a week → Submitted (their approver sees them). */
export async function submitWeek(cu: CU, employeeId: string, monday: string): Promise<Result> {
  const sheets = (await rawRecords(cu.org.id, 'Timesheet', sql`${records.data}->>'employee' = ${employeeId} and ${records.data}->>'workDate' between ${monday} and ${addDays(monday, 6)}`, 2000)).filter((s) => ['Draft', 'Rejected'].includes(str(s.data.status)) && num(s.data.hours) > 0);
  if (!sheets.length) return { ok: false, error: 'Nothing to submit this week' };
  for (const s of sheets) await saveRecord(cu, 'Timesheet', s.id, { status: 'Submitted' });
  const approvers = [...new Set(sheets.map((s) => s.data.approver).filter(isId))];
  await emailUsers(cu, approvers, `Timesheet to approve: ${cu.user.name}, week of ${monday}`, `${round2(sheets.reduce((a, s) => a + num(s.data.hours), 0))} hours.${appOrigin() ? `\n\n${appOrigin()}/app/crm/timesheets?view=team&week=${monday}` : ''}`);
  return { ok: true, message: `${sheets.length} entr${sheets.length === 1 ? 'y' : 'ies'} submitted` };
}

/** Approves (or refuses) every submitted entry of the employees given, for a week. */
export async function decideWeek(cu: CU, employeeIds: string[], monday: string, approve: boolean): Promise<Result> {
  let n = 0;
  const errors: string[] = [];
  for (const e of employeeIds.filter(isId).slice(0, 200)) {
    const sheets = (await rawRecords(cu.org.id, 'Timesheet', sql`${records.data}->>'employee' = ${e} and ${records.data}->>'workDate' between ${monday} and ${addDays(monday, 6)} and ${records.data}->>'status' = 'Submitted'`, 2000));
    for (const s of sheets) {
      try {
        await saveRecord(cu, 'Timesheet', s.id, { status: approve ? 'Approved' : 'Rejected' });
        n++;
      } catch (err) {
        errors.push((err as Error).message);
      }
    }
  }
  if (!n) return { ok: false, error: errors[0] ?? 'Nothing submitted to decide' };
  return { ok: true, message: `${n} entr${n === 1 ? 'y' : 'ies'} ${approve ? 'approved' : 'refused'}${errors.length ? ` (${errors.length} not allowed)` : ''}` };
}

/* ------------------------------------------------------------------ */
/* Reminders                                                           */
/* ------------------------------------------------------------------ */

/** On the chosen weekday: people short of hours last week, and approvers with entries waiting. */
export async function timesheetReminders(admin: CU, today: string) {
  const s = tsSettings(admin.org.settings);
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
  let sent = 0;
  const lastMonday = addDays(mondayOf(today), -7);
  if (num(s.remindDay) === dow) {
    const emps = (await rawRecords(admin.org.id, 'Employee', undefined, 20000)).filter((e) => isId(e.data.user) && !['Resigned', 'Terminated'].includes(str(e.data.status)));
    const sheets = await rawRecords(admin.org.id, 'Timesheet', sql`${records.data}->>'workDate' between ${lastMonday} and ${addDays(lastMonday, 6)}`, 50000);
    const schedules = new Map((await rawRecords(admin.org.id, 'WorkSchedule', undefined, 200)).map((w) => [w.id, w]));
    for (const e of emps) {
      const logged = sheets.filter((x) => x.data.employee === e.id).reduce((a, x) => a + num(x.data.hours), 0);
      const expected = Array.from({ length: 7 }, (_, i) => expectedHours(schedules.get(str(e.data.workSchedule)), addDays(lastMonday, i))).reduce((a, b) => a + b, 0);
      if (expected > 0 && logged < expected - 0.5) {
        await emailUsers(admin, [e.data.user], `Timesheet: ${round2(expected - logged)} hours missing for the week of ${lastMonday}`, `You logged ${round2(logged)} of ${round2(expected)} hours.${appOrigin() ? `\n\n${appOrigin()}/app/crm/timesheets?week=${lastMonday}` : ''}`, { includeSelf: true });
        sent++;
      }
    }
  }
  if (num(s.remindApproversDay) === dow) {
    const waiting = await rawRecords(admin.org.id, 'Timesheet', sql`${records.data}->>'status' = 'Submitted'`, 50000);
    const by = new Map<string, number>();
    for (const w of waiting) if (isId(w.data.approver)) by.set(str(w.data.approver), (by.get(str(w.data.approver)) ?? 0) + 1);
    for (const [u, n] of by) {
      await emailUsers(admin, [u], `${n} timesheet entr${n === 1 ? 'y' : 'ies'} waiting for your approval`, `${appOrigin() ? `${appOrigin()}/app/crm/timesheets?view=team` : 'Open Timesheets → Team.'}`, { includeSelf: true });
      sent++;
    }
  }
  return sent;
}

/* ------------------------------------------------------------------ */
/* Check-in timer                                                      */
/* ------------------------------------------------------------------ */

/** With "start on check-in": checking in starts a timer on the person's task in progress; checking out stops it. */
export async function attendanceTimer(cu: CU, saved: Values, before: Values | null) {
  if (!tsSettings(cu.org.settings).startOnCheckIn) return;
  const emp = isId(saved.employee) ? await rawRecord(cu.org.id, 'Employee', saved.employee) : null;
  const userId = str(emp?.data.user);
  if (!isId(userId)) return;
  const asUser = userId === cu.user.id ? cu : await (await import('@/lib/auth/current')).userContext(userId, cu.org.id);
  if (!asUser) return;
  if (str(saved.checkOut) && !str(before?.checkOut)) {
    if (await runningTimer(cu.org.id, userId)) await stopTimer(asUser as CU);
    return;
  }
  if (str(saved.checkIn) && !str(saved.checkOut) && !before && !(await runningTimer(cu.org.id, userId))) {
    const [task] = (await rawRecords(cu.org.id, 'ProjectTask', sql`${records.data}->>'assignedTo' = ${userId} and ${records.data}->>'status' = 'In Progress'`, 50)).filter((t) => !t.data.archived);
    if (task) await startTimer(asUser as CU, { task: task.id });
  }
}

/* ------------------------------------------------------------------ */
/* Figures                                                             */
/* ------------------------------------------------------------------ */

export interface PersonHours {
  employee: RawRecord;
  logged: number;
  billable: number;
  expected: number;
  planned: number;
  attended: number;
}

/** Per employee for a period: logged, billable, expected by schedule, planned shifts, attended. */
export async function hoursByPerson(orgId: string, from: string, to: string, tz = 'Asia/Kolkata'): Promise<PersonHours[]> {
  const [emps, sheets, shifts, att, schedules] = await Promise.all([
    rawRecords(orgId, 'Employee', undefined, 20000),
    rawRecords(orgId, 'Timesheet', sql`${records.data}->>'workDate' between ${from} and ${to}`, 100000),
    // A day either side: times are kept in UTC, and the day is the one where people work (below).
    rawRecords(orgId, 'Shift', sql`substr(${records.data}->>'startAt', 1, 10) between ${addDays(from, -1)} and ${addDays(to, 1)} and coalesce(${records.data}->>'status', '') <> 'Cancelled'`, 50000),
    rawRecords(orgId, 'Attendance', sql`substr(${records.data}->>'checkIn', 1, 10) between ${addDays(from, -1)} and ${addDays(to, 1)}`, 100000),
    rawRecords(orgId, 'WorkSchedule', undefined, 200),
  ]);
  const sched = new Map(schedules.map((w) => [w.id, w]));
  const within = (at: unknown) => dayIn(str(at), tz) >= from && dayIn(str(at), tz) <= to;
  const n = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  const out: PersonHours[] = [];
  for (const e of emps) {
    const mine = sheets.filter((s) => s.data.employee === e.id);
    const planned = shifts.filter((s) => s.data.employee === e.id && within(s.data.startAt)).reduce((a, s) => a + num(s.data.plannedHours), 0);
    const attended = att.filter((a) => a.data.employee === e.id && within(a.data.checkIn)).reduce((a, x) => a + num(x.data.workedHours), 0);
    if (!mine.length && !planned && !attended) continue;
    const expected = Array.from({ length: Math.min(n, 400) }, (_, i) => expectedHours(sched.get(str(e.data.workSchedule)), addDays(from, i))).reduce((a, b) => a + b, 0);
    out.push({
      employee: e,
      logged: round2(mine.reduce((a, s) => a + num(s.data.hours), 0)),
      billable: round2(mine.filter((s) => s.data.billable !== false).reduce((a, s) => a + num(s.data.hours), 0)),
      expected: round2(expected),
      planned: round2(planned),
      attended: round2(attended),
    });
  }
  return out.sort((a, b) => b.logged - a.logged);
}
