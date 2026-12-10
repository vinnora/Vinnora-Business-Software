/**
 * People rules run when records are saved (see src/lib/crm/hooks.ts): time off and allocations,
 * attendance, skills, courses, contracts, applicants, appraisals, timesheet approval, shift roles,
 * payslip inputs and vehicle logs. Records the people engine saves itself are left alone.
 * Server-only.
 */
import type { ObjectDef } from '@/lib/metadata/describe';
import { INPUT_TYPES } from '@/lib/metadata/hr-objects';
import { isId, isoDay, rawRecord, str, type CU } from '@/lib/finance/system';
import { engineContext } from '@/lib/inventory/stock';
import { hrSave, isHr, managerUserOf, managesEmployee, type Values } from './common';

export const HR_RULES = new Set([
  'LeaveRequest',
  'LeaveAllocation',
  'Attendance',
  'EmployeeSkill',
  'CourseEnrolment',
  'EmployeeContract',
  'Applicant',
  'Appraisal',
  'Timesheet',
  'Shift',
  'PayslipInput',
  'VehicleLog',
  'Payslip',
]);

export async function hrBeforeSave(cu: CU, obj: ObjectDef, id: string | null, next: Values, isNew: boolean, errors: Record<string, string>, before: Values | null) {
  if (engineContext().hr) return;
  const orgId = cu.org.id;
  switch (obj.apiName) {
    case 'LeaveRequest':
      return (await import('./leave')).leaveBeforeSave(cu, id, next, isNew, before, errors);
    case 'LeaveAllocation':
      return (await import('./leave')).allocationBeforeSave(cu, next, isNew, before, errors);
    case 'Attendance':
      return (await import('./attendance')).attendanceBeforeSave(cu, next, isNew, errors);
    case 'EmployeeSkill':
      return (await import('./people')).skillBeforeSave(cu, next, before, errors);
    case 'CourseEnrolment':
      return (await import('./people')).enrolmentBeforeSave(next, before);
    case 'EmployeeContract':
      return (await import('./people')).contractBeforeSave(cu, id, next, before, errors);
    case 'Applicant':
      return (await import('./recruit')).applicantBeforeSave(next, before);
    case 'Appraisal':
      // Private notes are the manager's: an employee reviewing themselves can't write them.
      if (!isHr(cu) && before && str(next.privateNotes) !== str(before.privateNotes)) {
        const emp = await rawRecord(orgId, 'Employee', next.employee);
        if (emp?.data.user === cu.user.id) errors.privateNotes ||= 'Only the manager or HR can write private notes';
      }
      return (await import('./appraisal')).appraisalBeforeSave(cu, next, isNew);
    case 'VehicleLog':
      return (await import('./fleet')).vehicleLogBeforeSave(cu, next, errors);
    case 'PayslipInput': {
      const t = INPUT_TYPES.find(([name]) => name === next.inputType);
      if (t) {
        next.code = t[1];
        next.category = t[2];
      }
      if (before?.status === 'Applied' && next.status === 'Applied' && (next.amount !== before.amount || next.employee !== before.employee)) errors.amount ||= 'Already paid on a payslip: add another input to correct it';
      return;
    }
    case 'Payslip':
      if (before && ['Approved', 'Paid'].includes(str(before.status)) && next.status === before.status) {
        for (const k of ['basic', 'hra', 'specialAllowance', 'otherEarnings', 'professionalTax', 'tds', 'otherDeductions', 'paidDays'])
          if (String(next[k] ?? '') !== String(before[k] ?? '')) errors[k] ||= 'The payslip is approved: put it back to Draft from its payroll run to change it';
      }
      return;
    case 'Timesheet': {
      const emp = isId(next.employee) ? await rawRecord(orgId, 'Employee', next.employee) : null;
      if (!isId(next.approver) && emp) next.approver = isId(emp.data.timesheetApprover) ? emp.data.timesheetApprover : ((await managerUserOf(orgId, emp)) ?? undefined);
      const s = str(next.status);
      if (s !== str(before?.status) && (s === 'Approved' || s === 'Rejected')) {
        const allowed = isHr(cu) || next.approver === cu.user.id || (await managesEmployee(orgId, cu.user.id, emp));
        if (!allowed) errors.status ||= 'Only the timesheet approver, a manager or HR can approve this';
        else if (emp?.data.user === cu.user.id && !isHr(cu)) errors.status ||= 'You can’t approve your own timesheet';
        if (s === 'Approved') next.approvedOn = isoDay();
      }
      return;
    }
    case 'Shift': {
      const emp = isId(next.employee) ? await rawRecord(orgId, 'Employee', next.employee) : null;
      const roles = Array.isArray(emp?.data.planningRoles) ? (emp.data.planningRoles as string[]) : [];
      if (str(next.role) && roles.length && !roles.includes(str(next.role))) errors.role ||= `${emp?.name} works as ${roles.join(', ')}`;
      const a = Date.parse(str(next.startAt));
      const b = Date.parse(str(next.endAt));
      if (Number.isFinite(a) && Number.isFinite(b)) {
        if (b <= a) errors.endAt ||= 'Ends before it starts';
        else if (!next.plannedHours) next.plannedHours = Math.round(((b - a) / 3600000) * 10) / 10;
      }
      return;
    }
  }
}

export async function hrAfterSave(cu: CU, obj: ObjectDef, id: string, saved: Values, isNew: boolean, before: Values | null) {
  if (engineContext().hr) return;
  switch (obj.apiName) {
    case 'LeaveRequest':
      return (await import('./leave')).leaveAfterSave(cu, id, saved, before);
    case 'Attendance':
      return (await import('./attendance')).attendanceAfterSave(cu, saved);
    case 'EmployeeSkill':
      return (await import('./people')).skillAfterSave(cu, saved, before);
    case 'CourseEnrolment':
      return (await import('./people')).enrolmentAfterSave(cu, saved, before);
    case 'EmployeeContract':
      if (isId(saved.employee)) await (await import('./people')).syncEmployeeContract(cu, saved.employee);
      if (isId(before?.employee) && before.employee !== saved.employee) await (await import('./people')).syncEmployeeContract(cu, before.employee);
      return;
    case 'Applicant':
      return (await import('./recruit')).applicantAfterSave(cu, id, saved, before);
    case 'VehicleLog':
      return (await import('./fleet')).vehicleLogAfterSave(cu, saved);
    case 'PayslipInput':
      // A new input for a month with a draft payslip: the payslip needs computing again.
      if (isNew && isId(saved.employee) && saved.status === 'Pending') {
        const { rawRecords } = await import('@/lib/finance/system');
        const { eqData } = await import('@/lib/inventory/stock');
        for (const s of await rawRecords(cu.org.id, 'Payslip', eqData('employee', saved.employee), 50)) if (s.data.status === 'Draft' && s.data.outdated !== true) await hrSave(cu, 'Payslip', s.id, { outdated: true });
      }
      return;
  }
}
