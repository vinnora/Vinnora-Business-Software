/**
 * Planning: shifts on a chart by employee, role or project, open shifts, templates, repeats,
 * copying last week, clashes (another shift or time off), sending people their schedule,
 * taking and giving up shifts, and field visits as shifts. Server-only.
 */
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { saveRecord } from '@/lib/data/records';
import { isId, num, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { employeeOfUser } from '@/lib/hr/common';
import { addDays, appOrigin, emailUsers, isDay, type Result, type Values } from './common';

const IST_MS = 330 * 60000;
/** The India-time day of an instant. */
export const istDay = (iso: string) => new Date(Date.parse(iso) + IST_MS).toISOString().slice(0, 10);
/** "09:30" in India time on `day` → ISO instant. */
export const istAt = (day: string, hhmm: string) => new Date(Date.parse(`${day}T${hhmm.padStart(5, '0')}:00Z`) - IST_MS).toISOString();
export const istTime = (iso: string) => new Date(Date.parse(iso) + IST_MS).toISOString().slice(11, 16);
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;

/* ------------------------------------------------------------------ */
/* Rules                                                               */
/* ------------------------------------------------------------------ */

/** Before a shift is saved: open or not, and what it clashes with (a warning, not a refusal). */
export async function shiftBeforeSave(cu: CU, id: string | null, next: Values) {
  next.isOpen = !isId(next.employee);
  if (!isId(next.employee) || !str(next.startAt) || !str(next.endAt) || str(next.status) === 'Cancelled') {
    next.conflict = null;
    return;
  }
  const a = str(next.startAt);
  const b = str(next.endAt);
  const others = (await rawRecords(cu.org.id, 'Shift', sql`${records.data}->>'employee' = ${str(next.employee)} and ${records.data}->>'startAt' < ${b} and ${records.data}->>'endAt' > ${a} and coalesce(${records.data}->>'status', '') <> 'Cancelled'`, 5)).filter((s) => s.id !== id);
  const day1 = istDay(a);
  const day2 = istDay(b);
  const leave = await rawRecords(cu.org.id, 'LeaveRequest', sql`${records.data}->>'employee' = ${str(next.employee)} and ${records.data}->>'status' = 'Approved' and ${records.data}->>'fromDate' <= ${day2} and ${records.data}->>'toDate' >= ${day1}`, 1);
  const parts = [...others.map((s) => `shift ${istTime(str(s.data.startAt))}–${istTime(str(s.data.endAt))}`), ...(leave.length ? [`time off ${str(leave[0].data.fromDate)}–${str(leave[0].data.toDate)}`] : [])];
  next.conflict = parts.length ? `Clashes with ${parts.join(', ')}` : null;
}

/* ------------------------------------------------------------------ */
/* The chart                                                           */
/* ------------------------------------------------------------------ */

export type GroupBy = 'employee' | 'role' | 'project';

export async function planningData(orgId: string, from: string, days: number, group: GroupBy) {
  const to = addDays(from, days - 1);
  const [shifts, emps, projects, templates, leave] = await Promise.all([
    rawRecords(orgId, 'Shift', sql`${records.data}->>'startAt' < ${istAt(addDays(to, 1), '00:00')} and ${records.data}->>'endAt' > ${istAt(from, '00:00')}`, 20000),
    rawRecords(orgId, 'Employee', undefined, 20000),
    rawRecords(orgId, 'Project', undefined, 5000),
    rawRecords(orgId, 'ShiftTemplate', undefined, 200),
    rawRecords(orgId, 'LeaveRequest', sql`${records.data}->>'status' = 'Approved' and ${records.data}->>'fromDate' <= ${to} and ${records.data}->>'toDate' >= ${from}`, 5000),
  ]);
  const active = emps.filter((e) => !['Resigned', 'Terminated'].includes(str(e.data.status)));
  const empName = new Map(emps.map((e) => [e.id, e.name]));
  const projName = new Map(projects.map((p) => [p.id, p.name]));
  const live = shifts.filter((s) => str(s.data.status) !== 'Cancelled');
  const rowKey = (s: RawRecord) => (group === 'employee' ? (isId(s.data.employee) ? str(s.data.employee) : 'open') : group === 'role' ? str(s.data.role) || 'No role' : str(s.data.project) || 'none');
  const keys = new Set(live.map(rowKey));
  if (group === 'employee') for (const e of active.slice(0, 200)) keys.add(e.id);
  const rows = [...keys]
    .map((k) => {
      const mine = live.filter((s) => rowKey(s) === k);
      const label = group === 'employee' ? (k === 'open' ? 'Open shifts' : (empName.get(k) ?? 'Someone')) : group === 'role' ? k : k === 'none' ? 'No project' : (projName.get(k) ?? 'Project');
      const emp = group === 'employee' && k !== 'open' ? emps.find((e) => e.id === k) : undefined;
      const off = emp ? leave.filter((l) => l.data.employee === emp.id).map((l) => ({ from: str(l.data.fromDate), to: str(l.data.toDate) })) : [];
      return {
        key: k,
        label,
        sub: emp ? (Array.isArray(emp.data.planningRoles) ? (emp.data.planningRoles as string[]).join(', ') : str(emp.data.jobTitle)) : undefined,
        hours: round2(mine.reduce((a, s) => a + num(s.data.plannedHours), 0)),
        off,
        shifts: mine.map((s) => ({
          id: s.id,
          day: istDay(str(s.data.startAt)),
          start: istTime(str(s.data.startAt)),
          end: istTime(str(s.data.endAt)),
          hours: num(s.data.plannedHours),
          role: str(s.data.role),
          who: isId(s.data.employee) ? (empName.get(str(s.data.employee)) ?? '') : 'Open',
          project: projName.get(str(s.data.project)) ?? '',
          status: str(s.data.status),
          conflict: str(s.data.conflict),
          open: !isId(s.data.employee),
        })),
      };
    })
    .sort((a, b) => (a.key === 'open' ? -1 : b.key === 'open' ? 1 : a.label.localeCompare(b.label)));
  return { rows, templates: templates.filter((t) => t.data.isActive !== false), employees: active, projects, from, to };
}

/* ------------------------------------------------------------------ */
/* Changes from the chart                                              */
/* ------------------------------------------------------------------ */

/** A shift dropped on another day and/or row (employee, role or project). Times of day are kept. */
export async function moveShift(cu: CU, id: string, to: { day: string; group: GroupBy; key: string }): Promise<Result> {
  const s = await rawRecord(cu.org.id, 'Shift', id);
  if (!s || !isDay(to.day)) return { ok: false, error: 'Shift not found' };
  const start = str(s.data.startAt);
  const shiftMs = Date.parse(istAt(to.day, istTime(start))) - Date.parse(start);
  const patch: Values = { startAt: new Date(Date.parse(start) + shiftMs).toISOString(), endAt: new Date(Date.parse(str(s.data.endAt)) + shiftMs).toISOString() };
  if (to.group === 'employee') {
    patch.employee = to.key === 'open' ? null : isId(to.key) ? to.key : s.data.employee;
    if (patch.employee !== s.data.employee && str(s.data.status) === 'Swap Requested') patch.status = 'Planned';
  } else if (to.group === 'role') patch.role = to.key === 'No role' ? null : to.key;
  else patch.project = to.key === 'none' ? null : isId(to.key) ? to.key : s.data.project;
  await saveRecord(cu, 'Shift', id, patch);
  return { ok: true, message: 'Moved' };
}

/** A new shift from a template on a day, for someone (or open). */
export async function shiftFromTemplate(cu: CU, templateId: string, day: string, employee?: string): Promise<Result> {
  const t = await rawRecord(cu.org.id, 'ShiftTemplate', templateId);
  if (!t || !isDay(day)) return { ok: false, error: 'Choose a template and a day' };
  const from = str(t.data.startTime);
  const until = str(t.data.endTime);
  if (!TIME.test(from) || !TIME.test(until)) return { ok: false, error: 'The template’s times must look like 09:30' };
  const startAt = istAt(day, from);
  const endAt = istAt(until <= from ? addDays(day, 1) : day, until);
  const { id } = await saveRecord(cu, 'Shift', null, { name: t.name, template: t.id, employee: isId(employee) ? employee : undefined, role: t.data.role, project: t.data.project, location: t.data.location, startAt, endAt, status: 'Planned' });
  return { ok: true, message: `${t.name} planned on ${day}`, id };
}

/** Copies the shifts of the week before (from Monday `monday`) to this week; ones already there are left. */
export async function copyPreviousWeek(cu: CU, monday: string): Promise<Result> {
  const prev = addDays(monday, -7);
  const src = (await rawRecords(cu.org.id, 'Shift', sql`${records.data}->>'startAt' >= ${istAt(prev, '00:00')} and ${records.data}->>'startAt' < ${istAt(monday, '00:00')}`, 5000)).filter((s) => str(s.data.status) !== 'Cancelled');
  if (!src.length) return { ok: false, error: 'No shifts in the week before' };
  const have = await rawRecords(cu.org.id, 'Shift', sql`${records.data}->>'startAt' >= ${istAt(monday, '00:00')} and ${records.data}->>'startAt' < ${istAt(addDays(monday, 7), '00:00')}`, 5000);
  const seen = new Set(have.map((s) => `${str(s.data.employee)}|${str(s.data.startAt)}`));
  let n = 0;
  for (const s of src) {
    const startAt = new Date(Date.parse(str(s.data.startAt)) + 7 * 86400000).toISOString();
    if (seen.has(`${str(s.data.employee)}|${startAt}`)) continue;
    await saveRecord(cu, 'Shift', null, { name: s.name, employee: s.data.employee, role: s.data.role, project: s.data.project, template: s.data.template, location: s.data.location, notes: s.data.notes, startAt, endAt: new Date(Date.parse(str(s.data.endAt)) + 7 * 86400000).toISOString(), status: 'Planned' }, { quiet: true, skipDuplicateCheck: true });
    n++;
  }
  return { ok: true, message: n ? `${n} shift${n === 1 ? '' : 's'} copied` : 'This week already has them' };
}

/** The same shift every day / week for a number of times. */
export async function repeatShift(cu: CU, id: string, every: 'day' | 'week', times: number): Promise<Result> {
  const s = await rawRecord(cu.org.id, 'Shift', id);
  if (!s) return { ok: false, error: 'Shift not found' };
  const n = Math.min(52, Math.max(1, Math.round(times)));
  const step = (every === 'day' ? 1 : 7) * 86400000;
  for (let i = 1; i <= n; i++) {
    await saveRecord(cu, 'Shift', null, { name: s.name, employee: s.data.employee, role: s.data.role, project: s.data.project, template: s.data.template, location: s.data.location, notes: s.data.notes, startAt: new Date(Date.parse(str(s.data.startAt)) + i * step).toISOString(), endAt: new Date(Date.parse(str(s.data.endAt)) + i * step).toISOString(), status: 'Planned' }, { quiet: true, skipDuplicateCheck: true });
  }
  return { ok: true, message: `Repeated ${n} time${n === 1 ? '' : 's'}` };
}

/** Planned shifts of the period → Published, and each person gets their schedule by email. */
export async function sendSchedule(cu: CU, from: string, days: number): Promise<Result> {
  const to = addDays(from, days);
  const shifts = (await rawRecords(cu.org.id, 'Shift', sql`${records.data}->>'startAt' >= ${istAt(from, '00:00')} and ${records.data}->>'startAt' < ${istAt(to, '00:00')}`, 20000)).filter((s) => isId(s.data.employee) && ['Planned', 'Published', 'Confirmed'].includes(str(s.data.status)));
  if (!shifts.length) return { ok: false, error: 'Nobody has a shift in this period' };
  const by = new Map<string, RawRecord[]>();
  for (const s of shifts) by.set(str(s.data.employee), [...(by.get(str(s.data.employee)) ?? []), s]);
  const now = new Date().toISOString();
  let mailed = 0;
  for (const [empId, list] of by) {
    const emp = await rawRecord(cu.org.id, 'Employee', empId);
    for (const s of list) if (str(s.data.status) === 'Planned') await saveRecord(cu, 'Shift', s.id, { status: 'Published', publishedAt: now }, { quiet: true });
    const lines = list
      .sort((a, b) => str(a.data.startAt).localeCompare(str(b.data.startAt)))
      .map((s) => `• ${new Date(str(s.data.startAt)).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })} ${istTime(str(s.data.startAt))}–${istTime(str(s.data.endAt))}${str(s.data.role) ? ` · ${str(s.data.role)}` : ''}${str(s.data.location) ? ` · ${str(s.data.location)}` : ''}`);
    const text = `Your shifts from ${from} to ${addDays(from, days - 1)}:\n\n${lines.join('\n')}\n\nCan’t make one? Give it up or offer it in My Space.${appOrigin() ? `\n${appOrigin()}/app/people/myspace` : ''}`;
    if (isId(emp?.data.user)) {
      await emailUsers(cu, [emp!.data.user], `Your schedule from ${from}`, text, { includeSelf: true });
      mailed++;
    } else if (str(emp?.data.workEmail)) {
      const { sendEmail } = await import('@/lib/automation/senders');
      await sendEmail({ org: cu.org.id, fromName: cu.org.name, to: [str(emp!.data.workEmail)], subject: `Your schedule from ${from}`, text });
      mailed++;
    }
  }
  return { ok: true, message: `Schedule sent to ${mailed} of ${by.size} people` };
}

/* ------------------------------------------------------------------ */
/* Employees' own changes                                              */
/* ------------------------------------------------------------------ */

/** An open shift taken by the employee signed in (when they have the role). */
export async function takeOpenShift(cu: CU, id: string): Promise<Result> {
  const s = await rawRecord(cu.org.id, 'Shift', id);
  const me = await employeeOfUser(cu.org.id, cu.user.id);
  if (!s || !me || isId(s.data.employee)) return { ok: false, error: 'This shift is no longer open' };
  const roles = Array.isArray(me.data.planningRoles) ? (me.data.planningRoles as string[]) : [];
  if (str(s.data.role) && roles.length && !roles.includes(str(s.data.role))) return { ok: false, error: `You don’t work as ${str(s.data.role)}` };
  // Employees may not edit shifts themselves: saved as the workspace's administrator.
  const admin = (await (await import('@/lib/finance/system')).adminContext(cu.org.id)) ?? cu;
  await saveRecord(admin, 'Shift', id, { employee: me.id, status: 'Confirmed' }, { quiet: true });
  await emailUsers(cu, [s.ownerId], `${cu.user.name} took the open shift ${s.name}`, `${istDay(str(s.data.startAt))} ${istTime(str(s.data.startAt))}–${istTime(str(s.data.endAt))}`);
  return { ok: true, message: 'The shift is yours' };
}

/** The employee can’t do a shift: it becomes open again and the planner hears about it. */
export async function giveUpShift(cu: CU, id: string, reason: string): Promise<Result> {
  const s = await rawRecord(cu.org.id, 'Shift', id);
  const me = await employeeOfUser(cu.org.id, cu.user.id);
  if (!s || !me || s.data.employee !== me.id) return { ok: false, error: 'Only your own shifts' };
  if (str(s.data.startAt) < new Date().toISOString()) return { ok: false, error: 'This shift has started' };
  const admin = (await (await import('@/lib/finance/system')).adminContext(cu.org.id)) ?? cu;
  await saveRecord(admin, 'Shift', id, { employee: null, status: 'Planned', notes: [str(s.data.notes), `${cu.user.name} can’t make it${str(reason) ? `: ${str(reason).slice(0, 200)}` : ''}`].filter(Boolean).join('\n') }, { quiet: true });
  await emailUsers(cu, [s.ownerId], `${cu.user.name} can’t do the shift ${s.name}`, `${istDay(str(s.data.startAt))} ${istTime(str(s.data.startAt))}–${istTime(str(s.data.endAt))} is open again.${str(reason) ? `\nReason: ${str(reason)}` : ''}${appOrigin() ? `\n\n${appOrigin()}/app/crm/planning` : ''}`);
  return { ok: true, message: 'The shift is open again; the planner has been told' };
}

/** Open shifts the employee signed in could take (their roles), from now. */
export async function openShiftsFor(cu: CU) {
  const me = await employeeOfUser(cu.org.id, cu.user.id);
  if (!me) return [];
  const roles = Array.isArray(me.data.planningRoles) ? (me.data.planningRoles as string[]) : [];
  return (await rawRecords(cu.org.id, 'Shift', sql`coalesce(${records.data}->>'employee', '') = '' and ${records.data}->>'startAt' > ${new Date().toISOString()} and coalesce(${records.data}->>'status', '') <> 'Cancelled'`, 200))
    .filter((s) => !str(s.data.role) || !roles.length || roles.includes(str(s.data.role)))
    .sort((a, b) => str(a.data.startAt).localeCompare(str(b.data.startAt)));
}

/** A field visit (job card) planned as a shift for a technician. */
export async function planJobCard(cu: CU, jobCardId: string, input: { employee?: string; day?: string; start?: string; hours?: number }): Promise<Result> {
  const j = await rawRecord(cu.org.id, 'JobCard', jobCardId);
  if (!j) return { ok: false, error: 'Job card not found' };
  if (!isDay(input.day) || !TIME.test(str(input.start))) return { ok: false, error: 'Choose the day and start time (e.g. 10:00)' };
  const hours = Math.min(24, Math.max(0.5, num(input.hours) || 2));
  const startAt = istAt(input.day, str(input.start));
  const customer = isId(j.data.customer) ? await rawRecord(cu.org.id, 'Customer', j.data.customer) : null;
  const { id } = await saveRecord(cu, 'Shift', null, { name: `Visit: ${j.name} ${str(j.data.subject)}`.slice(0, 255), employee: isId(input.employee) ? input.employee : undefined, role: 'Field Technician', jobCard: j.id, startAt, endAt: new Date(Date.parse(startAt) + hours * 3600000).toISOString(), status: 'Planned', location: [str(j.data.siteAddress), str(j.data.sitePincode)].filter(Boolean).join(' ') || customer?.name });
  return { ok: true, message: 'Visit planned', id };
}
