/**
 * People rules run when records are saved (see src/lib/crm/hooks.ts): time off and allocations,
 * attendance, skills, courses, contracts, applicants, appraisals, timesheet approval, shift roles,
 * and payslip inputs. Records the people engine saves itself are left alone.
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
  'TaxDeclaration',
  'Payslip',
  'PayrollRun',
  'Employee',
]);

/** What an approved payslip posted to the ledgers: fixed until its run is reopened. */
const SLIP_FIXED = ['employee', 'payrollRun', 'basic', 'hra', 'specialAllowance', 'otherEarnings', 'professionalTax', 'tds', 'otherDeductions', 'reimbursements', 'perquisites', 'workingDays', 'paidDays', 'noPf', 'noEsi'];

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
    case 'PayslipInput': {
      const t = INPUT_TYPES.find(([name]) => name === next.inputType);
      if (t) {
        next.code = t[1];
        next.category = t[2];
      }
      if (before?.status === 'Applied' && next.status === 'Applied' && (next.amount !== before.amount || next.employee !== before.employee)) errors.amount ||= 'Already paid on a payslip: add another input to correct it';
      return;
    }
    case 'TaxDeclaration': {
      const m = /^(20\d\d)-(\d\d)$/.exec(str(next.taxYear).trim());
      if (!m || Number(m[2]) !== (Number(m[1]) + 1) % 100) errors.taxYear ||= 'Write the tax year as 2026-27';
      else next.taxYear = m[0];
      for (const k of ['previousIncome', 'previousTds', 'section80C', 'nps', 'healthInsurance', 'homeLoanInterest', 'rentPaid', 'otherDeductions']) if (Number(next[k]) < 0) errors[k] ||= 'Can’t be below zero';
      if (next.status !== 'Rejected' && isId(next.employee)) {
        const { rawRecords } = await import('@/lib/finance/system');
        const { eqData } = await import('@/lib/inventory/stock');
        const other = (await rawRecords(orgId, 'TaxDeclaration', eqData('employee', next.employee), 100)).find((d) => d.id !== id && d.data.taxYear === next.taxYear && d.data.status !== 'Rejected');
        if (other) errors.taxYear ||= `${other.name} is already this employee’s declaration for ${str(next.taxYear)}: change that one`;
      }
      return;
    }
    case 'Payslip':
      if (before && ['Approved', 'Paid', 'On Hold'].includes(str(before.status)) && next.status === before.status) {
        for (const k of SLIP_FIXED)
          if (obj.byApi[k] && String(next[k] || '') !== String(before[k] || '')) errors[k] ||= 'The payslip is approved: use “Reopen to correct” on its payroll run to change it';
      }
      if (isId(next.employee) && isId(next.payrollRun) && (!before || before.employee !== next.employee || before.payrollRun !== next.payrollRun)) {
        const run = await rawRecord(orgId, 'PayrollRun', next.payrollRun);
        if (['Approved', 'Paid'].includes(str(run?.data.status))) errors.payrollRun ||= `${run!.name} is ${str(run!.data.status).toLowerCase()}: add the payslip to another run`;
        else if (run) {
          const other = await (await import('./payroll')).regularSlip(orgId, str(next.employee), run, id);
          if (other) errors.employee ||= `Already paid for this period on ${other.slip.name} (${other.run.name}). Use an off-cycle run for a bonus, arrears or a correction`;
        }
      }
      return;
    case 'PayrollRun':
      if (before && ['Approved', 'Paid'].includes(str(before.status))) {
        for (const k of ['periodStart', 'periodEnd', 'runType', 'department', 'jobPosition', 'structureType'])
          if (obj.byApi[k] && String(next[k] || '') !== String(before[k] || '')) errors[k] ||= `The run is ${str(before.status).toLowerCase()}: this can’t change any more`;
      } else if (before && id && ['periodStart', 'periodEnd', 'runType'].some((k) => String(next[k] || '') !== String(before[k] || ''))) {
        const { rawRecords } = await import('@/lib/finance/system');
        const { eqData } = await import('@/lib/inventory/stock');
        if ((await rawRecords(orgId, 'Payslip', eqData('payrollRun', id), 1)).length) errors.periodStart ||= 'The run already has payslips: delete them, or make a new run for another period or type';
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

/** Where the salary is paid changed: recorded in the audit trail and emailed to HR, so a wrong change is noticed before payday. */
async function bankDetailsChanged(cu: CU, id: string, saved: Values, before: Values) {
  const { decryptValue } = await import('@/lib/data/crypto');
  const same = (k: string) => decryptValue(saved[k]) === decryptValue(before[k]);
  if (same('bankAccount') && same('ifsc')) return;
  const who = str(saved.name);
  const { audit } = await import('@/lib/audit/log');
  await audit(cu, { category: 'data', action: 'employee.bank-details-changed', summary: `Changed the salary bank details of ${who}`, details: { object: 'Employee', id } });
  const { getDb } = await import('@/lib/db');
  const { profiles, users } = await import('@/lib/db/schema');
  const { and, eq, inArray } = await import('drizzle-orm');
  const db = await getDb();
  const people = await db.select({ email: users.email, profile: profiles.name }).from(users).innerJoin(profiles, eq(profiles.id, users.profileId)).where(and(eq(users.orgId, cu.org.id), eq(users.isActive, true), inArray(profiles.name, ['HR Manager', 'Administrator'])));
  const hr = people.filter((p) => p.profile === 'HR Manager');
  const to = (hr.length ? hr : people).map((p) => p.email);
  if (!to.length) return;
  const { queueMessage } = await import('@/lib/automation/outbox');
  await queueMessage(cu.org.id, { kind: 'email', payload: { fromName: cu.org.name, to, subject: `Salary bank details changed: ${who}`, text: `The bank account or IFSC used to pay ${who} was changed.\n\nIf you did not expect this, check the employee record before the next payroll. The audit trail shows when it was changed.` } });
}

export async function hrAfterSave(cu: CU, obj: ObjectDef, id: string, saved: Values, isNew: boolean, before: Values | null) {
  if (obj.apiName === 'Employee' && before) await bankDetailsChanged(cu, id, saved, before);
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
    case 'TaxDeclaration':
    case 'PayslipInput':
      // Changes what a draft payslip comes to: it needs computing again.
      if (isId(saved.employee) && (obj.apiName === 'TaxDeclaration' || (isNew && saved.status === 'Pending'))) {
        const { rawRecords } = await import('@/lib/finance/system');
        const { eqData } = await import('@/lib/inventory/stock');
        for (const s of await rawRecords(cu.org.id, 'Payslip', eqData('employee', saved.employee), 50)) if (s.data.status === 'Draft' && s.data.outdated !== true) await hrSave(cu, 'Payslip', s.id, { outdated: true });
      }
      return;
  }
}
