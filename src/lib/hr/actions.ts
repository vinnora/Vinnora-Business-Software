'use server';

/* eslint-disable no-restricted-syntax -- People reach each other's records by who manages whom, not by sharing: nearEmployee, appraisalAccess, isHr or the save rules check each action. */

/**
 * People actions from record pages and the People pages: time off and allocations, clocking in and
 * out, onboarding and offboarding plans, appraisals and 360° feedback, skills, signatures, kiosk PINs,
 * homeworking, the employee's own profile, pay runs and payslips, the payroll assistant,
 * recruitment (publishing, interviews, offers, hiring), courses, shift swaps and fleet hand-overs.
 */
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { notFor } from '@/lib/data/record-guard';
import { RecordError, saveRecord } from '@/lib/data/records';
import { isId, isoDay, num, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { WEEKDAYS, WORK_PLACES } from '@/lib/metadata/hr-objects';
import type { ActionResult } from '@/lib/sales/actions';
import { employeeOfUser, hrSave, isCurrent, isHr, managesEmployee, monthEnd, personSave } from './common';

const APP = /^\/app\/[A-Za-z0-9_-]+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function run(fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>, appHref: string): Promise<ActionResult> {
  try {
    const r = await fn();
    if (r.ok) revalidatePath(appHref, 'layout');
    return r.ok ? { ok: true, message: r.message ?? 'Done' } : r;
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors).join('; ') || e.message };
    throw e;
  }
}
const bad = (error = 'Invalid request'): ActionResult => ({ ok: false, error });

async function hrUser() {
  const cu = await requireUser();
  return { cu, hr: isHr(cu) };
}
/** The employee themself, anyone above them, or HR. */
async function nearEmployee(employeeId: string) {
  const cu = await requireUser();
  const emp = isId(employeeId) ? await rawRecord(cu.org.id, 'Employee', employeeId) : null;
  const ok = Boolean(emp) && (isHr(cu) || emp!.data.user === cu.user.id || (await managesEmployee(cu.org.id, cu.user.id, emp)));
  return { cu, emp, ok };
}

/* Time off ------------------------------------------------------------ */

export async function requestTimeOff(appHref: string, employee: string, input: { leaveType: string; fromDate: string; toDate?: string; halfDay?: boolean; hours?: number; reason?: string }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(input?.leaveType) || !DAY.test(str(input?.fromDate)) || !objectAccess(cu, 'LeaveRequest').create) return bad('You can’t request time off');
  const me = isId(employee) ? employee : (await employeeOfUser(cu.org.id, cu.user.id))?.id;
  if (!me) return bad('Your user isn’t linked to an employee yet: ask HR');
  if (me !== (await employeeOfUser(cu.org.id, cu.user.id))?.id) {
    const near = await nearEmployee(me);
    if (!near.ok) return bad('You can only request time off for yourself or your team');
  }
  return run(async () => {
    const r = await saveRecord(cu, 'LeaveRequest', null, { employee: me, leaveType: input.leaveType, fromDate: input.fromDate, toDate: DAY.test(str(input.toDate)) ? input.toDate : input.fromDate, halfDay: input.halfDay === true, hours: num(input.hours) || undefined, reason: str(input.reason).slice(0, 2000) || undefined, status: 'Submitted' });
    const saved = await rawRecord(cu.org.id, 'LeaveRequest', r.id);
    return { ok: true, message: saved?.data.status === 'Approved' ? 'Time off approved' : 'Time off requested: your approver has been told' };
  }, appHref);
}

export async function decideLeave(appHref: string, id: string, decision: 'approve' | 'refuse' | 'cancel', input?: { comment?: string }): Promise<ActionResult> {
  const cu = await requireUser();
  const comment = str(input?.comment);
  if (!APP.test(appHref) || !isId(id) || !['approve', 'refuse', 'cancel'].includes(decision)) return bad();
  const r = await rawRecord(cu.org.id, 'LeaveRequest', id);
  if (!r) return bad('Not found');
  if (decision === 'refuse' && !str(comment)) return bad('Say why the time off is refused');
  const status = decision === 'approve' ? 'Approved' : decision === 'refuse' ? 'Rejected' : 'Cancelled';
  if (decision === 'cancel') {
    const emp = await rawRecord(cu.org.id, 'Employee', r.data.employee);
    if (!isHr(cu) && emp?.data.user !== cu.user.id) return bad('Only the employee or HR can cancel this');
  }
  return run(async () => {
    await personSave(cu, 'LeaveRequest', id, { status, approverComments: str(comment).slice(0, 2000) || undefined });
    const after = await rawRecord(cu.org.id, 'LeaveRequest', id);
    return { ok: true, message: after?.data.status === 'Submitted' && status === 'Approved' ? 'Approved: now with HR for the second approval' : `${r.name} ${status.toLowerCase()}` };
  }, appHref);
}

export async function requestAllocation(appHref: string, input: { leaveType: string; days: number; reason?: string }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(input?.leaveType) || !(num(input?.days) > 0) || num(input.days) > 365) return bad('Enter the days you need');
  const me = await employeeOfUser(cu.org.id, cu.user.id);
  if (!me) return bad('Your user isn’t linked to an employee yet: ask HR');
  const t = await rawRecord(cu.org.id, 'LeaveType', input.leaveType);
  if (t?.data.allowAllocationRequests !== true) return bad(`More ${t?.name ?? 'leave'} can’t be requested: ask HR`);
  return run(async () => {
    const y = isoDay().slice(0, 4);
    await hrSave(cu, 'LeaveAllocation', null, { employee: me.id, leaveType: input.leaveType, days: num(input.days), validFrom: isoDay(), validTo: `${y}-12-31`, reason: str(input.reason).slice(0, 2000) || undefined, status: 'Requested', allocationType: 'Extra (Requested)' });
    return { ok: true, message: 'Allocation requested: HR has been told' };
  }, appHref);
}

export async function decideAllocation(appHref: string, id: string, approve: boolean): Promise<ActionResult> {
  const { cu, hr } = await hrUser();
  if (!APP.test(appHref) || !isId(id) || !hr) return bad('HR decides on allocation requests');
  return run(async () => {
    await personSave(cu, 'LeaveAllocation', id, { status: approve ? 'Approved' : 'Refused' });
    return { ok: true, message: approve ? 'Allocation approved' : 'Allocation refused' };
  }, appHref);
}

/* Attendance ---------------------------------------------------------- */

export async function clockInOut(appHref: string, mode: string, location?: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !['Office', 'Home', 'Field / Remote'].includes(mode)) return bad();
  const me = await employeeOfUser(cu.org.id, cu.user.id);
  if (!me) return bad('Your user isn’t linked to an employee yet: ask HR');
  const { punch } = await import('./attendance');
  return run(() => punch(cu, me, mode, str(location).slice(0, 200) || undefined), appHref);
}

export async function setKioskPin(appHref: string, employeeId: string, input: { pin: string }): Promise<ActionResult> {
  const pin = str(input?.pin);
  const near = await nearEmployee(employeeId);
  if (!APP.test(appHref) || !near.ok || (!isHr(near.cu) && near.emp?.data.user !== near.cu.user.id)) return bad('Only the employee or HR can set the PIN');
  const { setPin } = await import('./attendance');
  return run(() => setPin(near.cu, employeeId, str(pin)), appHref);
}

/* Employee ------------------------------------------------------------ */

export async function saveHomeWeek(appHref: string, employeeId: string, input: Record<string, string>): Promise<ActionResult> {
  const week = input ?? {};
  const otherLocation = input?.otherLocation;
  const near = await nearEmployee(employeeId);
  if (!APP.test(appHref) || !near.ok) return bad('Only the employee, their managers or HR can plan their week');
  const patch: Record<string, unknown> = {};
  for (const d of WEEKDAYS) if (WORK_PLACES.includes(str(week?.[d]))) patch[`home${d}`] = week[d];
  if (otherLocation !== undefined) patch.otherLocation = str(otherLocation).slice(0, 200) || null;
  return run(async () => {
    await hrSave(near.cu, 'Employee', employeeId, patch);
    return { ok: true, message: 'Week saved' };
  }, appHref);
}

/** Fields an employee may change on their own record when Settings → People allows it. */
const SELF_FIELDS = ['mobile', 'personalEmail', 'emergencyContact', 'emergencyPhone', 'bloodGroup', 'addressStreet', 'addressCity', 'addressState', 'addressPincode', 'ifsc', 'bankAccount', 'pan', 'uan'];

export async function updateMyProfile(appHref: string, input: Record<string, string>): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref)) return bad();
  if (cu.org.settings?.hr?.employeeEditing !== true) return bad('Your HR team updates your details: ask them');
  const me = await employeeOfUser(cu.org.id, cu.user.id);
  if (!me) return bad('Your user isn’t linked to an employee yet');
  const patch: Record<string, unknown> = {};
  for (const k of SELF_FIELDS) if (typeof input?.[k] === 'string' && (k !== 'bankAccount' || input[k].trim())) patch[k] = input[k].trim().slice(0, 300) || null;
  if (patch.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(str(patch.pan).toUpperCase())) return bad('PAN looks wrong: five letters, four digits, one letter');
  if (patch.pan) patch.pan = str(patch.pan).toUpperCase();
  if (patch.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(str(patch.ifsc).toUpperCase())) return bad('IFSC looks wrong, e.g. HDFC0001234');
  if (patch.ifsc) patch.ifsc = str(patch.ifsc).toUpperCase();
  return run(async () => {
    // Through the record service (encrypted fields stay encrypted), with HR's access to these fields.
    await hrSave(cu, 'Employee', me.id, patch);
    return { ok: true, message: 'Your details are saved' };
  }, appHref);
}

export async function launchPlanFor(appHref: string, employeeId: string, input: { planId: string; refDay?: string }): Promise<ActionResult> {
  const planId = str(input?.planId);
  const refDay = str(input?.refDay);
  const near = await nearEmployee(employeeId);
  if (!APP.test(appHref) || !near.ok || !isId(planId) || (!isHr(near.cu) && near.emp?.data.user === near.cu.user.id)) return bad('Only managers and HR launch plans');
  const { launchPlan } = await import('./people');
  return run(() => launchPlan(near.cu, employeeId, planId, DAY.test(str(refDay)) ? refDay : undefined), appHref);
}

export async function offboardEmployee(appHref: string, employeeId: string, input: { lastDay: string; reason: string; planId?: string }): Promise<ActionResult> {
  const { cu, hr } = await hrUser();
  if (!APP.test(appHref) || !isId(employeeId) || !hr) return bad('Only HR can offboard');
  return run(async () => {
    const { offboard } = await import('./payroll');
    const r = await offboard(cu, employeeId, input);
    if (!r.ok) return r;
    let extra = '';
    if (isId(input.planId)) {
      const { launchPlan } = await import('./people');
      const p = await launchPlan(cu, employeeId, input.planId, input.lastDay);
      extra = p.ok ? `. ${p.message}` : '';
    }
    return { ok: true, message: `${r.message}${extra}` };
  }, appHref);
}

export async function requestSignatureFrom(appHref: string, employeeId: string, input: { title: string; documentUrl: string; documentType?: string; message?: string }): Promise<ActionResult> {
  const { cu, hr } = await hrUser();
  if (!APP.test(appHref) || !isId(employeeId) || (!hr && !objectAccess(cu, 'SignRequest').create)) return bad('You can’t send documents to sign');
  const no = await notFor(cu, 'read', ['Employee', employeeId]);
  if (no) return no;
  const { requestSignature } = await import('./people');
  return run(() => requestSignature(cu, employeeId, input), appHref);
}

export async function setSkillLevel(appHref: string, employeeId: string, input: { skill: string; level: string; appraisal?: string }): Promise<ActionResult> {
  const [skillTypeId, skill] = str(input?.skill).split('|');
  const level = str(input?.level);
  const appraisalId = str(input?.appraisal);
  const near = await nearEmployee(employeeId);
  if (!APP.test(appHref) || !near.ok || !isId(skillTypeId) || !str(skill) || !str(level)) return bad('Choose the skill and level');
  const { setSkill } = await import('./people');
  return run(() => setSkill(near.cu, employeeId, skillTypeId, str(skill), str(level), isId(appraisalId) ? appraisalId : undefined), appHref);
}

export async function assignCourse(appHref: string, courseId: string, input: { employee?: string; department?: string; dueDate?: string }): Promise<ActionResult> {
  const cu = await requireUser();
  const dueDate = str(input?.dueDate);
  const everyone = isId(input?.department) ? (await rawRecords(cu.org.id, 'Employee', undefined, 20000)).filter((e) => e.data.department === input.department && isCurrent(e)).map((e) => e.id) : [];
  const employeeIds = [...(isId(input?.employee) ? [input.employee as string] : []), ...everyone];
  if (!APP.test(appHref) || !isId(courseId) || !objectAccess(cu, 'CourseEnrolment').create) return bad('You can’t assign courses');
  const ids = (employeeIds ?? []).filter(isId).slice(0, 500);
  if (!ids.length) return bad('Choose an employee or a department');
  return run(async () => {
    const have = new Set((await rawRecords(cu.org.id, 'CourseEnrolment', undefined, 50000)).filter((e) => e.data.course === courseId).map((e) => str(e.data.employee)));
    let n = 0;
    for (const id of ids) {
      if (have.has(id)) continue;
      await saveRecord(cu, 'CourseEnrolment', null, { course: courseId, employee: id, status: 'Assigned', progress: 0, dueDate: DAY.test(str(dueDate)) ? dueDate : undefined }, { quiet: true, skipDuplicateCheck: true });
      n++;
    }
    return { ok: true, message: n ? `${n} enrolled` : 'Everyone chosen is already enrolled' };
  }, appHref);
}

/* Appraisals ---------------------------------------------------------- */

export async function requestAppraisalFor(appHref: string, employeeId: string, input?: { reason?: string }): Promise<ActionResult> {
  const reason = str(input?.reason);
  const near = await nearEmployee(employeeId);
  if (!APP.test(appHref) || !near.ok) return bad('Only the employee, their managers or HR can ask for an appraisal');
  const { requestAppraisal } = await import('./appraisal');
  return run(() => requestAppraisal(near.cu, employeeId, { reason: str(reason).slice(0, 2000) }), appHref);
}

async function appraisalAccess(id: string) {
  const cu = await requireUser();
  const ap = isId(id) ? await rawRecord(cu.org.id, 'Appraisal', id) : null;
  const emp = ap ? await rawRecord(cu.org.id, 'Employee', ap.data.employee) : null;
  const manager = Boolean(ap) && (isHr(cu) || ap!.data.reviewer === cu.user.id || (await managesEmployee(cu.org.id, cu.user.id, emp)));
  const self = emp?.data.user === cu.user.id;
  return { cu, ap, emp, manager, self };
}

export async function askForFeedback(appHref: string, appraisalId: string, input: { people: Record<string, string>; emails?: string; relation?: string }): Promise<ActionResult> {
  const a = await appraisalAccess(appraisalId);
  if (!APP.test(appHref) || !a.ap || !(a.manager || a.self)) return bad('Only the reviewer, the employee or HR can ask for feedback');
  const { askFeedback } = await import('./appraisal');
  return run(() => askFeedback(a.cu, appraisalId, input), appHref);
}

export async function scheduleAppraisalReview(appHref: string, appraisalId: string, input: { date: string; time: string; minutes?: number }): Promise<ActionResult> {
  const a = await appraisalAccess(appraisalId);
  if (!DAY.test(str(input?.date)) || !/^\d{1,2}:\d{2}$/.test(str(input?.time))) return bad('Enter the date and time (e.g. 15:30)');
  const { zoned } = await import('./recruit');
  const at = zoned(input.date, str(input.time).padStart(5, '0'), a.cu.org.timezone || 'Asia/Kolkata');
  const minutes = num(input.minutes) || undefined;
  if (!APP.test(appHref) || !a.ap || !a.manager) return bad('Only the reviewer or HR can schedule the review');
  const { scheduleReview } = await import('./appraisal');
  return run(() => scheduleReview(a.cu, appraisalId, { at, minutes }), appHref);
}

export async function saveAppraisalAnswers(appHref: string, appraisalId: string, input: { employeeAnswers?: string; managerAnswers?: string; feedbackOnManager?: string; privateNotes?: string; selfRating?: number; managerRating?: number; status?: string }): Promise<ActionResult> {
  const a = await appraisalAccess(appraisalId);
  if (!APP.test(appHref) || !a.ap || !(a.manager || a.self)) return bad();
  const patch: Record<string, unknown> = {};
  if (a.self) {
    if (input.employeeAnswers !== undefined) patch.employeeAnswers = str(input.employeeAnswers).slice(0, 20000);
    if (input.feedbackOnManager !== undefined) patch.feedbackOnManager = str(input.feedbackOnManager).slice(0, 20000);
    if (input.selfRating !== undefined && num(input.selfRating) >= 1 && num(input.selfRating) <= 5) patch.selfRating = num(input.selfRating);
    if (input.status === 'Manager Review' && a.ap.data.status === 'Self Review') patch.status = 'Manager Review';
  }
  if (a.manager && !a.self) {
    if (input.managerAnswers !== undefined) patch.managerAnswers = str(input.managerAnswers).slice(0, 20000);
    if (input.privateNotes !== undefined) patch.privateNotes = str(input.privateNotes).slice(0, 20000);
    if (input.managerRating !== undefined && num(input.managerRating) >= 1 && num(input.managerRating) <= 5) patch.managerRating = num(input.managerRating);
    if (['Manager Review', 'Calibration', 'Completed'].includes(str(input.status))) patch.status = input.status;
  }
  if (!Object.keys(patch).length) return bad('Nothing to save');
  return run(async () => {
    await hrSave(a.cu, 'Appraisal', appraisalId, patch);
    return { ok: true, message: patch.status === 'Completed' ? 'Appraisal completed' : 'Saved' };
  }, appHref);
}

/* Payroll ------------------------------------------------------------- */

export async function newPayRun(appHref: string, input: { month: string; department?: string; jobPosition?: string; structureType?: string; payDate?: string; runType?: string }): Promise<ActionResult & { id?: string }> {
  const { cu, hr } = await hrUser();
  if (!APP.test(appHref) || !hr || !objectAccess(cu, 'PayrollRun').create) return bad('Only HR runs payroll');
  if (!/^\d{4}-\d{2}$/.test(str(input?.month))) return bad('Choose the month');
  const from = `${input.month}-01`;
  const to = monthEnd(from);
  let id = '';
  const r = await run(async () => {
    const dep = isId(input.department) ? await rawRecord(cu.org.id, 'Department', input.department) : null;
    const job = isId(input.jobPosition) ? await rawRecord(cu.org.id, 'JobOpening', input.jobPosition) : null;
    const label = [new Date(`${from}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }), dep?.name, job?.name, str(input.structureType), input.runType === 'Off-cycle' ? 'Off-cycle' : ''].filter(Boolean).join(' · ');
    const saved = await saveRecord(cu, 'PayrollRun', null, { name: label, periodStart: from, periodEnd: to, payDate: DAY.test(str(input.payDate)) ? input.payDate : undefined, status: 'Draft', runType: input.runType === 'Off-cycle' ? 'Off-cycle' : 'Regular', department: dep?.id, jobPosition: job?.id, structureType: str(input.structureType) || undefined }, { quiet: true, skipDuplicateCheck: true });
    id = saved.id;
    const { generatePayslips } = await import('./payroll');
    return generatePayslips(cu, saved.id);
  }, appHref);
  return r.ok ? { ...r, id } : r;
}

export async function payRunStep(appHref: string, runId: string, step: 'generate' | 'recompute' | 'approve' | 'reopen' | 'pay', input?: { paidOn?: string; reference?: string }): Promise<ActionResult> {
  const { cu, hr } = await hrUser();
  if (!APP.test(appHref) || !isId(runId) || !hr || !['generate', 'recompute', 'approve', 'reopen', 'pay'].includes(step)) return bad('Only HR runs payroll');
  const p = await import('./payroll');
  return run(() => (step === 'generate' ? p.generatePayslips(cu, runId) : step === 'recompute' ? p.recomputeRun(cu, runId) : step === 'approve' ? p.approveRun(cu, runId) : step === 'reopen' ? p.reopenRun(cu, runId) : p.payRun(cu, runId, { paidOn: input?.paidOn, reference: str(input?.reference).slice(0, 100) })), appHref);
}

export async function holdPayslipPayment(appHref: string, slipId: string, hold: boolean): Promise<ActionResult> {
  const { cu, hr } = await hrUser();
  if (!APP.test(appHref) || !isId(slipId) || !hr) return bad('Only HR holds payslips');
  const { holdPayslip } = await import('./payroll');
  return run(() => holdPayslip(cu, slipId, hold === true), appHref);
}

export async function recomputePayslip(appHref: string, slipId: string): Promise<ActionResult> {
  const { cu, hr } = await hrUser();
  if (!APP.test(appHref) || !isId(slipId) || !hr) return bad('Only HR computes payslips');
  const { computePayslip } = await import('./payroll');
  return run(() => computePayslip(cu, slipId), appHref);
}

export async function askPayrollAssistant(runId: string, question: string): Promise<{ ok: true; answer: string } | { ok: false; error: string }> {
  const { cu, hr } = await hrUser();
  if (!isId(runId) || !hr) return { ok: false, error: 'Only HR can ask about payroll' };
  const { askPayroll } = await import('./assistant');
  return askPayroll(cu, runId, str(question));
}

export async function simulateSalary(input: { ctc?: number; wage?: number; structure?: string; meal?: number; mobile?: number; car?: string }) {
  const { cu, hr } = await hrUser();
  if (!hr) return null;
  const p = await import('./payroll');
  const s = isId(input.structure) ? await rawRecord(cu.org.id, 'SalaryStructure', input.structure) : null;
  const car = isId(input.car) ? await rawRecord(cu.org.id, 'Vehicle', input.car) : null;
  const opts = { meal: num(input.meal), mobile: num(input.mobile) };
  const wage = num(input.wage) > 0 ? num(input.wage) : p.wageForCtc(num(input.ctc), s, opts);
  return p.simulate(wage, s, { ...opts, perquisite: car ? p.carPerquisite(car) : 0, ptState: cu.org.settings?.hr?.ptState });
}

/* Recruitment --------------------------------------------------------- */

export async function publishJob(appHref: string, jobId: string, publish: boolean): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(jobId) || !objectAccess(cu, 'JobOpening').edit) return bad('You can’t change job openings');
  return run(async () => {
    const job = await rawRecord(cu.org.id, 'JobOpening', jobId);
    if (!job) return { ok: false, error: 'Not found' };
    await saveRecord(cu, 'JobOpening', jobId, { isPublished: publish, publishedOn: publish ? isoDay() : null, status: publish && ['Draft', 'On Hold'].includes(str(job.data.status)) ? 'Open' : job.data.status, openedOn: publish && !str(job.data.openedOn) ? isoDay() : undefined });
    return { ok: true, message: publish ? (cu.org.settings?.hr?.careers ? 'Published on your careers page' : 'Published. Turn on the careers page in Settings → People to show it') : 'Taken off the careers page' };
  }, appHref);
}

async function recruiter() {
  const cu = await requireUser();
  return { cu, ok: objectAccess(cu, 'Applicant').edit };
}

export async function inviteApplicant(appHref: string, applicantId: string): Promise<ActionResult> {
  const { cu, ok } = await recruiter();
  if (!APP.test(appHref) || !isId(applicantId) || !ok) return bad('You can’t change applicants');
  const no = await notFor(cu, 'edit', ['Applicant', applicantId]);
  if (no) return no;
  const { inviteToBook } = await import('./recruit');
  return run(() => inviteToBook(cu, applicantId), appHref);
}

export async function sendApplicantOffer(appHref: string, applicantId: string, input: { ctc: number; joiningDate?: string; validDays?: number }): Promise<ActionResult> {
  const { cu, ok } = await recruiter();
  if (!APP.test(appHref) || !isId(applicantId) || !ok || !isHr(cu)) return bad('Only HR sends offers');
  const no = await notFor(cu, 'edit', ['Applicant', applicantId]);
  if (no) return no;
  const { sendOffer } = await import('./recruit');
  return run(() => sendOffer(cu, applicantId, input), appHref);
}

export async function hireApplicant(appHref: string, applicantId: string): Promise<ActionResult> {
  const { cu, ok } = await recruiter();
  if (!APP.test(appHref) || !isId(applicantId) || !ok || !objectAccess(cu, 'Employee').create) return bad('You can’t hire');
  const no = await notFor(cu, 'edit', ['Applicant', applicantId]);
  if (no) return no;
  const { hire } = await import('./recruit');
  return run(() => hire(cu, applicantId), appHref);
}

/** Sends a new joining form (bank, PAN, Aadhaar); links sent before stop working. */
export async function sendJoiningForm(appHref: string, employeeId: string): Promise<ActionResult> {
  const cu = await requireUser();
  const emp = isId(employeeId) ? await rawRecord(cu.org.id, 'Employee', employeeId) : null;
  if (!APP.test(appHref) || !isHr(cu) || !emp) return bad('Only HR sends joining forms');
  if (str(emp.data.bankAccount)) return bad('Bank details are already on record: change them here instead');
  const { sendWelcome } = await import('./recruit');
  return run(async () => ({ ok: true, message: (await sendWelcome(cu, employeeId)).message }), appHref);
}

export async function stopJoiningForm(appHref: string, employeeId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isHr(cu) || !isId(employeeId)) return bad('Only HR can stop joining forms');
  const { revokePublicLinks } = await import('@/lib/public-links');
  return run(async () => ({ ok: true, message: (await revokePublicLinks(cu.org.id, 'welcome', employeeId)) ? 'The link no longer works' : 'There was no open link' }), appHref);
}

/* Planning ------------------------------------------------------------ */

export async function offerShiftSwap(appHref: string, shiftId: string): Promise<ActionResult> {
  const cu = await requireUser();
  const s = isId(shiftId) ? await rawRecord(cu.org.id, 'Shift', shiftId) : null;
  const me = await employeeOfUser(cu.org.id, cu.user.id);
  if (!APP.test(appHref) || !s || !me || s.data.employee !== me.id) return bad('Only your own shifts can be offered');
  if (!['Planned', 'Published', 'Confirmed'].includes(str(s.data.status)) || str(s.data.startAt) < new Date().toISOString()) return bad('This shift can’t be swapped');
  return run(async () => {
    await hrSave(cu, 'Shift', s.id, { status: 'Swap Requested' });
    return { ok: true, message: 'Offered to colleagues with the same role' };
  }, appHref);
}

export async function takeShift(appHref: string, shiftId: string): Promise<ActionResult> {
  const cu = await requireUser();
  const s = isId(shiftId) ? await rawRecord(cu.org.id, 'Shift', shiftId) : null;
  const me = await employeeOfUser(cu.org.id, cu.user.id);
  if (!APP.test(appHref) || !s || !me || s.data.status !== 'Swap Requested' || s.data.employee === me.id) return bad('This shift isn’t up for a swap');
  const roles = Array.isArray(me.data.planningRoles) ? (me.data.planningRoles as string[]) : [];
  if (str(s.data.role) && roles.length && !roles.includes(str(s.data.role))) return bad(`You don’t work as ${str(s.data.role)}`);
  return run(async () => {
    const from = await rawRecord(cu.org.id, 'Employee', s.data.employee);
    await hrSave(cu, 'Shift', s.id, { employee: me.id, status: 'Confirmed', notes: [str(s.data.notes), `Swapped from ${from?.name ?? 'a colleague'} on ${isoDay()}`].filter(Boolean).join('\n') });
    return { ok: true, message: 'The shift is yours' };
  }, appHref);
}

/* Fleet --------------------------------------------------------------- */

export async function handOverVehicle(appHref: string, vehicleId: string, input?: { odometer?: number }): Promise<ActionResult> {
  const odometer = input?.odometer;
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(vehicleId) || !objectAccess(cu, 'Vehicle').edit) return bad('You can’t change vehicles');
  const no = await notFor(cu, 'edit', ['Vehicle', vehicleId]);
  if (no) return no;
  const { handOver } = await import('@/lib/fleet/core');
  return run(() => handOver(cu, vehicleId, { odometer: num(odometer) }), appHref);
}

/* Settings ------------------------------------------------------------ */

export async function loadPeopleSetup(): Promise<ActionResult> {
  const { cu, hr } = await hrUser();
  if (!hr) return bad('Only HR can load the defaults');
  const { loadPeopleDefaults } = await import('./setup');
  return run(async () => {
    const { added } = await loadPeopleDefaults(cu);
    return { ok: true, message: added.length ? `Added: ${added.join(', ')}` : 'Everything is already there' };
  }, '/setup');
}

/* Timesheets ------------------------------------------------------------ */

export async function decideTimesheet(appHref: string, id: string, approve: boolean): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(id)) return bad();
  const t = await rawRecord(cu.org.id, 'Timesheet', id);
  if (!t || t.data.status !== 'Submitted') return bad('This timesheet isn’t waiting for approval');
  // The timesheet rules check the approver: the save runs as this person.
  return run(async () => {
    await personSave(cu, 'Timesheet', id, { status: approve ? 'Approved' : 'Rejected' });
    return { ok: true, message: approve ? 'Timesheet approved' : 'Timesheet refused' };
  }, appHref);
}
