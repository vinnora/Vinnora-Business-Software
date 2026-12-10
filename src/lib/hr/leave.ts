/**
 * Time off: durations in working days (schedule and holidays), balances by leave type (allocated,
 * taken, planned, pending, left), blocked days, one- or two-level approval, supporting documents,
 * allocation requests, accrual plans, and leave approved after a payslip was paid moving to the next
 * one. Server-only.
 */
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { objects, recordFiles, records } from '@/lib/db/schema';
import { isId, isoDay, num, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { eqData } from '@/lib/inventory/stock';
import { blockedDay, eachDay, employeeOfUser, holidayDays, hrSave, isHr, managerUserOf, managesEmployee, monthStart, scheduleOf, workingDays, type Values } from './common';

export const LIVE = ['Submitted', 'Approved'];
export const leaveType = (orgId: string, id: unknown) => rawRecord(orgId, 'LeaveType', id);
export const unitOf = (t: RawRecord | null) => str(t?.data.requestUnit) || 'Days';
export const needsAllocation = (t: RawRecord | null) => t?.data.requiresAllocation !== false;
export const approvalOf = (t: RawRecord | null) => str(t?.data.approval) || 'Manager';

/** Days a request takes: working days, half a day, or hours turned into days. */
export async function duration(orgId: string, emp: RawRecord | null, t: RawRecord | null, v: Values): Promise<{ days: number; hours?: number; error?: [string, string] }> {
  const from = str(v.fromDate);
  const to = str(v.toDate) || from;
  if (!from) return { days: 0 };
  if (to < from) return { days: 0, error: ['toDate', 'The leave can’t end before it starts'] };
  const s = await scheduleOf(orgId, emp);
  const unit = unitOf(t);
  if (unit === 'Hours') {
    const h = num(v.hours);
    if (!(h > 0)) return { days: 0, error: ['hours', 'Enter the hours'] };
    if (to !== from) return { days: 0, error: ['toDate', 'Leave in hours is for one day: use the same From and To date'] };
    return { days: round2(h / (s.hoursPerDay || 8)), hours: h };
  }
  const days = await workingDays(orgId, emp, from, to, s);
  if (v.halfDay === true) {
    if (to !== from) return { days: 0, error: ['toDate', 'For a half day, use the same From and To date'] };
    if (!days.length) return { days: 0, error: ['fromDate', 'That is not a working day'] };
    return { days: 0.5, hours: (s.hoursPerDay || 8) / 2 };
  }
  if (!days.length) return { days: 0, error: ['fromDate', 'There are no working days in these dates (weekends and holidays are not counted)'] };
  return { days: days.length, hours: days.length * (s.hoursPerDay || 8) };
}

/** Requests of an employee overlapping some dates (not cancelled or refused). */
export async function overlapping(orgId: string, employeeId: string, from: string, to: string, exclude: string | null) {
  return (await rawRecords(orgId, 'LeaveRequest', eqData('employee', employeeId), 2000)).filter(
    (r) => r.id !== exclude && LIVE.includes(str(r.data.status)) && str(r.data.fromDate) <= to && (str(r.data.toDate) || str(r.data.fromDate)) >= from,
  );
}

const daysOf = (r: RawRecord) => (r.data.durationDays !== undefined && r.data.durationDays !== null ? num(r.data.durationDays) : r.data.halfDay === true ? 0.5 : 1);

export interface Balance {
  type: RawRecord;
  allocated: number;
  taken: number;
  planned: number;
  pending: number;
  left: number;
  expires: string | null;
  limited: boolean;
}

/** An employee's time off by leave type on a day: allocated, taken, planned (approved, ahead), pending and left. */
export async function balances(orgId: string, employeeId: string, day = isoDay()): Promise<Balance[]> {
  const [types, allocs, reqs] = await Promise.all([
    rawRecords(orgId, 'LeaveType', undefined, 200),
    rawRecords(orgId, 'LeaveAllocation', eqData('employee', employeeId), 2000),
    rawRecords(orgId, 'LeaveRequest', eqData('employee', employeeId), 5000),
  ]);
  const out: Balance[] = [];
  for (const t of types.filter((x) => x.data.isActive !== false)) {
    const valid = allocs.filter((a) => a.data.leaveType === t.id && str(a.data.status || 'Approved') === 'Approved' && str(a.data.validFrom) <= day && (!str(a.data.validTo) || str(a.data.validTo) >= day));
    const start = valid.length ? valid.map((a) => str(a.data.validFrom)).sort()[0] : `${day.slice(0, 4)}-01-01`;
    const ends = valid.map((a) => str(a.data.validTo));
    const end = ends.length && ends.every(Boolean) ? ends.sort().reverse()[0] : null;
    const mine = reqs.filter((r) => r.data.leaveType === t.id && str(r.data.fromDate) >= start && (!end || str(r.data.fromDate) <= end));
    const taken = round2(mine.filter((r) => r.data.status === 'Approved' && str(r.data.fromDate) <= day).reduce((s, r) => s + daysOf(r), 0));
    const planned = round2(mine.filter((r) => r.data.status === 'Approved' && str(r.data.fromDate) > day).reduce((s, r) => s + daysOf(r), 0));
    const pending = round2(mine.filter((r) => r.data.status === 'Submitted').reduce((s, r) => s + daysOf(r), 0));
    const allocated = round2(valid.reduce((s, a) => s + num(a.data.days), 0));
    const limited = needsAllocation(t);
    if (!limited && !taken && !planned && !pending) continue;
    if (limited && !allocated && !taken && !planned && !pending) continue;
    out.push({ type: t, allocated, taken, planned, pending, left: limited ? round2(allocated - taken - planned - pending) : 0, expires: end, limited });
  }
  return out;
}

/** Days still free for a request (its own days not counted). */
async function free(orgId: string, employeeId: string, typeId: string, day: string, exclude: string | null) {
  const b = (await balances(orgId, employeeId, day)).find((x) => x.type.id === typeId);
  if (!b) return 0;
  const own = exclude ? await rawRecord(orgId, 'LeaveRequest', exclude) : null;
  const back = own && own.data.leaveType === typeId && LIVE.includes(str(own.data.status)) ? daysOf(own) : 0;
  return round2(b.left + back);
}

export async function fileCount(orgId: string, object: string, recordId: string) {
  const db = await getDb();
  const [o] = await db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, orgId), eq(objects.apiName, object))).limit(1);
  if (!o) return 0;
  const rows = await db.select({ n: sql<number>`count(*)::int` }).from(recordFiles).where(and(eq(recordFiles.orgId, orgId), eq(recordFiles.objectId, o.id), eq(recordFiles.recordId, recordId)));
  return Number(rows[0]?.n ?? 0);
}

/** Who can decide a request at its stage. */
export async function canDecide(cu: CU, v: Values, emp: RawRecord | null): Promise<string | null> {
  if (isHr(cu)) return null;
  if (emp?.data.user === cu.user.id) return 'You can’t approve or refuse your own time off.';
  if (str(v.approvalStage) === 'HR') return 'HR approves this time off.';
  if (v.approver === cu.user.id || (await managesEmployee(cu.org.id, cu.user.id, emp))) return null;
  return 'Only the approver, the employee’s managers or HR can decide on this time off.';
}

export async function leaveBeforeSave(cu: CU, id: string | null, next: Values, isNew: boolean, before: Values | null, errors: Record<string, string>) {
  const orgId = cu.org.id;
  if (!isId(next.employee) && isNew) next.employee = (await employeeOfUser(orgId, cu.user.id))?.id;
  const emp = isId(next.employee) ? await rawRecord(orgId, 'Employee', next.employee) : null;
  const t = await leaveType(orgId, next.leaveType);
  if (!str(next.toDate) && str(next.fromDate)) next.toDate = next.fromDate;
  const datesChanged = isNew || ['fromDate', 'toDate', 'halfDay', 'hours', 'leaveType', 'employee'].some((k) => next[k] !== before?.[k]);
  if (datesChanged) {
    const d = await duration(orgId, emp, t, next);
    if (d.error) errors[d.error[0]] ||= d.error[1];
    else {
      next.durationDays = d.days;
      if (unitOf(t) !== 'Hours' && d.hours !== undefined) next.hours = d.hours;
    }
  }
  const status = str(next.status) || 'Submitted';
  const was = str(before?.status);
  const hr = isHr(cu);
  if (LIVE.includes(status) && str(next.fromDate) && emp && (datesChanged || status !== was)) {
    const from = str(next.fromDate);
    const to = str(next.toDate) || from;
    if (!hr) {
      const hol = await holidayDays(orgId, from, to);
      const blocked = [...eachDay(from, to)].map((d) => blockedDay(hol, d, emp.data.department)).find(Boolean);
      if (blocked) errors.fromDate ||= `No time off can be taken on ${blocked.name}`;
    }
    const clash = await overlapping(orgId, emp.id, from, to, id);
    if (clash.length) errors.fromDate ||= `Overlaps ${clash[0].name} (${str(clash[0].data.fromDate)} to ${str(clash[0].data.toDate)})`;
  }
  // Submitting: balance and who approves.
  if (status === 'Submitted' && (was !== 'Submitted' || datesChanged) && emp && t) {
    if (needsAllocation(t) && was !== 'Approved') {
      const left = await free(orgId, emp.id, t.id, str(next.fromDate) || isoDay(), id);
      if (num(next.durationDays) > left + 1e-9) errors.leaveType ||= left > 0 ? `Only ${left} day(s) of ${t.name} left` : `No ${t.name} left${t.data.allowAllocationRequests === true ? ': ask for an allocation first' : ''}`;
    }
    if (was !== 'Submitted') {
      const mode = approvalOf(t);
      if (mode === 'No Approval') {
        next.status = 'Approved';
        next.decidedOn = isoDay();
        next.approvalStage = null;
      } else if (mode === 'HR') {
        next.approvalStage = 'HR';
        if (!isId(next.approver)) next.approver = (await hrOfficerOf(orgId, emp)) ?? undefined;
      } else {
        const mgr = isId(emp.data.leaveApprover) ? emp.data.leaveApprover : await managerUserOf(orgId, emp);
        next.approvalStage = mgr && mgr !== emp.data.user ? 'Manager' : 'HR';
        if (!isId(next.approver)) next.approver = (next.approvalStage === 'Manager' ? mgr : await hrOfficerOf(orgId, emp)) ?? undefined;
      }
    }
  }
  // Decisions made on the form follow the same rules as the buttons.
  if ((status === 'Approved' || status === 'Rejected') && status !== was && !isNew && before) {
    const why = await canDecide(cu, { ...before, ...next, approvalStage: before.approvalStage }, emp);
    if (why) errors.status ||= why;
    else if (status === 'Approved') {
      if (t?.data.needsDocument === true && id && !(await fileCount(orgId, 'LeaveRequest', id))) errors.status ||= `${t.name} needs a supporting document: attach it to the request first`;
      else if (approvalOf(t) === 'Manager then HR' && str(before.approvalStage) === 'Manager' && !hr) {
        // First approval: on to HR.
        next.status = 'Submitted';
        next.approvalStage = 'HR';
        next.firstApprover = cu.user.id;
        next.firstApprovedOn = isoDay();
        next.approver = (await hrOfficerOf(orgId, emp)) ?? null;
      } else {
        next.decidedOn = isoDay();
        next.approvalStage = null;
        if (!isId(next.approver)) next.approver = cu.user.id;
      }
    } else next.decidedOn = isoDay();
  }
  if (status === 'Cancelled' && was === 'Approved' && !hr && str(before?.fromDate) <= isoDay()) errors.status ||= 'Leave that has started can only be cancelled by HR';
  if (isNew && status === 'Approved' && !hr && approvalOf(t) !== 'No Approval') next.status = 'Submitted';
}

async function hrOfficerOf(orgId: string, emp: RawRecord | null): Promise<string | null> {
  const dep = isId(emp?.data.department) ? await rawRecord(orgId, 'Department', emp.data.department) : null;
  return isId(dep?.data.hrOfficer) ? dep.data.hrOfficer : null;
}

/** After a decision: to-dos for approvers, and payroll told about leave in a month already paid. */
export async function leaveAfterSave(cu: CU, id: string, saved: Values, before: Values | null) {
  const orgId = cu.org.id;
  const status = str(saved.status);
  const was = str(before?.status);
  const stage = str(saved.approvalStage);
  const { saveRecord } = await import('@/lib/data/records');
  const open = (await rawRecords(orgId, 'FollowUp', eqData('relatedId', id), 50)).filter((f) => f.data.status === 'Open');
  if (status !== 'Submitted' || stage !== str(before?.approvalStage)) {
    for (const f of open) await saveRecord(cu, 'FollowUp', f.id, { status: 'Completed' }, { quiet: true, skipDuplicateCheck: true });
  }
  if (status === 'Submitted' && (was !== 'Submitted' || stage !== str(before?.approvalStage)) && isId(saved.approver)) {
    const emp = await rawRecord(orgId, 'Employee', saved.employee);
    const t = await leaveType(orgId, saved.leaveType);
    await saveRecord(
      cu,
      'FollowUp',
      null,
      { name: `Approve time off: ${emp?.name ?? 'employee'}, ${t?.name ?? 'leave'} ${str(saved.fromDate)}${str(saved.toDate) !== str(saved.fromDate) ? ` to ${str(saved.toDate)}` : ''}`.slice(0, 255), type: 'To-do', status: 'Open', priority: 'Normal', dueDate: isoDay(), relatedObject: 'LeaveRequest', relatedId: id, ownerId: saved.approver },
      { quiet: true, skipDuplicateCheck: true },
    );
  }
  if ((status === 'Approved') !== (was === 'Approved')) await payrollAfterLeave(cu, id, saved, status === 'Approved');
}

/**
 * Unpaid leave approved (or cancelled) for a month whose payslip is already approved or paid moves to
 * the next payslip as an adjustment; a draft payslip is marked to be recomputed.
 */
async function payrollAfterLeave(cu: CU, id: string, v: Values, approved: boolean) {
  const orgId = cu.org.id;
  if (!isId(v.employee)) return;
  const from = str(v.fromDate);
  const to = str(v.toDate) || from;
  const slips = (await rawRecords(orgId, 'Payslip', eqData('employee', v.employee), 500)).filter((p) => p.data.status !== 'On Hold');
  const t = await leaveType(orgId, v.leaveType);
  const unpaid = t?.data.isPaid === false;
  for (const p of slips) {
    const run = isId(p.data.payrollRun) ? await rawRecord(orgId, 'PayrollRun', p.data.payrollRun) : null;
    const ps = str(run?.data.periodStart) || str(p.data.periodStart);
    const pe = str(run?.data.periodEnd) || str(p.data.periodEnd);
    if (!ps || ps > to || pe < from) continue;
    if (p.data.status === 'Draft') {
      await hrSave(cu, 'Payslip', p.id, { outdated: true });
      continue;
    }
    if (!unpaid) continue;
    const a = from < ps ? ps : from;
    const b = to > pe ? pe : to;
    const emp = await rawRecord(orgId, 'Employee', v.employee);
    const days = v.halfDay === true ? 0.5 : (await workingDays(orgId, emp, a, b)).length;
    const perDay = num(p.data.workingDays) ? (num(p.data.basic) + num(p.data.hra) + num(p.data.specialAllowance)) / Math.max(1, num(p.data.paidDays)) : 0;
    const amount = round2(days * perDay);
    if (!(amount > 0)) continue;
    await hrSave(cu, 'PayslipInput', null, {
      employee: v.employee,
      inputType: approved ? 'Leave Adjustment' : 'Arrears',
      code: approved ? 'LEAVE_ADJ' : 'ARREARS',
      category: approved ? 'Deduction' : 'Earning',
      amount,
      status: 'Pending',
      description: `${approved ? 'Unpaid leave approved' : 'Unpaid leave cancelled'} after ${p.name} was processed: ${days} day(s) ${a}${b !== a ? ` to ${b}` : ''}`,
    });
    await hrSave(cu, 'LeaveRequest', id, { payrollAdjusted: true });
  }
}

/* ------------------------------------------------------------------ */
/* Allocations and accruals                                            */
/* ------------------------------------------------------------------ */

export async function allocationBeforeSave(cu: CU, next: Values, isNew: boolean, before: Values | null, errors: Record<string, string>) {
  const orgId = cu.org.id;
  if (!isId(next.employee) && isNew) next.employee = (await employeeOfUser(orgId, cu.user.id))?.id;
  if (str(next.validTo) && str(next.validFrom) && str(next.validTo) < str(next.validFrom)) errors.validTo ||= 'Ends before it starts';
  if (num(next.days) < 0) errors.days ||= 'Can’t be below zero';
  const hr = isHr(cu);
  const status = str(next.status) || 'Approved';
  if (!hr) {
    const t = await leaveType(orgId, next.leaveType);
    const emp = isId(next.employee) ? await rawRecord(orgId, 'Employee', next.employee) : null;
    if (emp?.data.user !== cu.user.id) errors.employee ||= 'You can only ask for time off for yourself';
    if (isNew) {
      if (t?.data.allowAllocationRequests !== true) errors.leaveType ||= `More ${t?.name ?? 'leave'} can’t be requested: ask HR`;
      next.status = 'Requested';
      next.allocationType = 'Extra (Requested)';
    } else if (status !== str(before?.status)) errors.status ||= 'HR decides on allocation requests';
  } else if (status !== str(before?.status) && (status === 'Approved' || status === 'Refused') && str(before?.status) === 'Requested') next.approver = cu.user.id;
  if (next.allocationType === 'Accrual' && isId(next.accrualPlan) && isNew && !num(next.days)) next.days = 0;
}

const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7)) - (Number(b.slice(8, 10)) < Number(a.slice(8, 10)) ? 1 : 0);

/** Days an accrual allocation has earned by a day. */
export function accrued(plan: RawRecord, alloc: RawRecord, emp: RawRecord | null, day: string) {
  const per = { Month: 1, Quarter: 3, Year: 12 }[str(plan.data.period) as 'Month'] ?? 1;
  let start = str(alloc.data.validFrom);
  const join = str(emp?.data.dateOfJoining);
  const wait = num(plan.data.startAfterMonths);
  if (join && wait > 0) {
    const [y, m, d] = join.split('-').map(Number);
    const t = y * 12 + (m - 1) + wait;
    const eligible = `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (eligible > start) start = eligible;
  }
  const end = str(alloc.data.validTo) && str(alloc.data.validTo) < day ? str(alloc.data.validTo) : day;
  if (!start || end < start) return 0;
  let periods = Math.floor(monthsBetween(start, end) / per);
  if (str(plan.data.accrueOn) === 'Start of Period') periods += 1;
  const days = Math.max(0, periods) * num(plan.data.daysPerPeriod);
  const cap = num(plan.data.capDays);
  return round2(cap > 0 ? Math.min(cap, days) : days);
}

/** Brings every accrual allocation up to date. */
export async function runAccruals(cu: CU, day = isoDay()) {
  const orgId = cu.org.id;
  let n = 0;
  for (const a of await rawRecords(orgId, 'LeaveAllocation', undefined, 20000)) {
    if (!isId(a.data.accrualPlan) || str(a.data.status || 'Approved') !== 'Approved') continue;
    const plan = await rawRecord(orgId, 'AccrualPlan', a.data.accrualPlan);
    if (!plan || plan.data.isActive === false) continue;
    const days = accrued(plan, a, await rawRecord(orgId, 'Employee', a.data.employee), day);
    if (days !== num(a.data.days)) {
      await hrSave(cu, 'LeaveAllocation', a.id, { days, accruedThrough: day });
      n++;
    }
  }
  return n;
}

/** Leave by day for a set of employees between two dates (approved and pending). */
export async function leaveCalendar(orgId: string, from: string, to: string) {
  const out: { request: RawRecord; employee: string; type: RawRecord | null; days: string[] }[] = [];
  for (const r of await rawRecords(orgId, 'LeaveRequest', sql`${records.data}->>'fromDate' <= ${to} and coalesce(${records.data}->>'toDate', ${records.data}->>'fromDate') >= ${from}`, 5000)) {
    if (!LIVE.includes(str(r.data.status))) continue;
    const a = str(r.data.fromDate) < from ? from : str(r.data.fromDate);
    const b = (str(r.data.toDate) || a) > to ? to : str(r.data.toDate) || a;
    out.push({ request: r, employee: str(r.data.employee), type: await leaveType(orgId, r.data.leaveType), days: [...eachDay(a, b)] });
  }
  return out;
}

export { monthStart };
