/**
 * People additions to record pages. Buttons: time off, plans, appraisal and signature requests,
 * offboarding and kiosk PIN on an employee; decisions on time off and allocations; the steps of a
 * pay run; recomputing and printing a payslip; publishing a job; inviting, offering and hiring an
 * applicant; 360° feedback and the review meeting on an appraisal; skills; course enrolment; shift
 * swaps; vehicle hand-over. Panels: an employee's smart buttons, time off left, reporting line,
 * week, skills and resume; a pay run's totals, checks and assistant; a payslip's lines and worked
 * days; an appraisal's feedback, goals and skills; a vehicle's costs. Server components.
 */
import Link from 'next/link';
import { Download, ExternalLink, FileDown } from 'lucide-react';
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import type { RecordView } from '@/lib/data/records';
import { isId, isoDay, num, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import { eqData } from '@/lib/inventory/stock';
import { WEEKDAYS, WORK_PLACES } from '@/lib/metadata/hr-objects';
import { ActionButton } from '@/components/sales/sales-buttons';
import { ConfirmActionButton } from '@/components/marketing/confirm-action-button';
import { MiniForm, type FormField } from '@/components/manufacturing/mfg-controls';
import {
  askForFeedback,
  assignCourse,
  decideAllocation,
  decideLeave,
  handOverVehicle,
  hireApplicant,
  holdPayslipPayment,
  inviteApplicant,
  launchPlanFor,
  offboardEmployee,
  offerShiftSwap,
  payRunStep,
  publishJob,
  recomputePayslip,
  requestAppraisalFor,
  requestSignatureFrom,
  requestTimeOff,
  saveHomeWeek,
  scheduleAppraisalReview,
  sendApplicantOffer,
  sendJoiningForm,
  setKioskPin,
  stopJoiningForm,
  setSkillLevel,
  takeShift,
} from '@/lib/hr/actions';
import { employeeOfUser, employees, isHr, managesEmployee } from '@/lib/hr/common';
import { balances, canDecide } from '@/lib/hr/leave';
import { chainOf, employeeStats, levelsOf, plannedPlace, skillsOf } from '@/lib/hr/people';
import { offerLink, interviewLink } from '@/lib/hr/recruit';
import { PayrollAssistant } from './hr-controls';

type CU = NonNullable<CurrentUser>;
const TH = 'px-4 py-2 text-left text-xs font-medium text-muted';
const THR = 'px-4 py-2 text-right text-xs font-medium text-muted';
const TD = 'px-4 py-1.5';
const TDR = 'px-4 py-1.5 text-right tabular-nums';
const list = (appHref: string, object: string, field: string, id: string) => `${appHref}/${object}?pf=${field}&pid=${id}`;
const opt = (xs: string[]) => xs.map((x) => ({ value: x, label: x }));

async function leaveTypeOptions(orgId: string) {
  return (await rawRecords(orgId, 'LeaveType', undefined, 200)).filter((t) => t.data.isActive !== false).sort((a, b) => a.name.localeCompare(b.name));
}

export async function timeOffFields(orgId: string): Promise<FormField[]> {
  const types = await leaveTypeOptions(orgId);
  return [
    { name: 'leaveType', label: 'Type', type: 'select', options: types.map((t) => ({ value: t.id, label: `${str(t.data.badge)} ${t.name}`.trim() })), required: true },
    { name: 'fromDate', label: 'From', type: 'date', required: true, defaultValue: isoDay() },
    { name: 'toDate', label: 'To', type: 'date', hint: 'Blank: one day' },
    { name: 'halfDay', label: 'Half day', type: 'check' },
    { name: 'hours', label: 'Hours (for types taken in hours)', type: 'number' },
    { name: 'reason', label: 'Reason', type: 'textarea' },
  ];
}

export async function HrButtons({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  const v = record.values;
  const id = record.id;
  const orgId = cu.org.id;
  const hr = isHr(cu);
  if (object === 'Employee') {
    const emp = await rawRecord(orgId, 'Employee', id);
    if (!emp) return null;
    const self = emp.data.user === cu.user.id;
    const manager = hr || (await managesEmployee(orgId, cu.user.id, emp));
    if (!self && !manager) return null;
    const plans = (await rawRecords(orgId, 'ActivityPlan', undefined, 200)).filter((p) => p.data.isActive !== false);
    const fields = await timeOffFields(orgId);
    return (
      <>
        <MiniForm primary action={requestTimeOff.bind(null, appHref, id)} fields={fields} label="Time off" submit="Request" busy="Requesting…" title="Ask for time off; the approver is told" />
        <MiniForm action={requestAppraisalFor.bind(null, appHref, id)} fields={[{ name: 'reason', label: 'Why now?', type: 'textarea' }]} label="Ask for appraisal" submit="Request" busy="Requesting…" />
        {manager && !self && plans.length > 0 && (
          <MiniForm
            action={launchPlanFor.bind(null, appHref, id)}
            fields={[
              { name: 'planId', label: 'Plan', type: 'select', options: plans.map((p) => ({ value: p.id, label: `${p.name} (${str(p.data.planType)})` })) },
              { name: 'refDay', label: 'Counted from', type: 'date', hint: 'Blank: the joining day (onboarding) or last day (offboarding)' },
            ]}
            label="Launch plan"
            submit="Launch"
            busy="Launching…"
            title="Onboarding, offboarding or any other plan: a to-do for each activity"
          />
        )}
        {hr && (
          <MiniForm
            action={requestSignatureFrom.bind(null, appHref, id)}
            fields={[
              { name: 'title', label: 'Document', required: true, placeholder: 'e.g. Appointment letter' },
              { name: 'documentUrl', label: 'Link to the document', required: true, placeholder: 'https://…' },
              { name: 'documentType', label: 'Type', type: 'select', options: opt(['Contract', 'NDA', 'Offer Letter', 'Policy Acknowledgement', 'Other']) },
              { name: 'message', label: 'Message', type: 'textarea' },
            ]}
            label="Request signature"
            submit="Send"
            busy="Sending…"
          />
        )}
        {hr && !str(emp.data.bankAccount) && !['Resigned', 'Terminated'].includes(str(v.status)) && (
          <>
            <ActionButton action={sendJoiningForm.bind(null, appHref, id)} label="Send joining form" busy="Sending…" title="A private link for their bank, PAN and Aadhaar details. Works once, for 7 days; links sent before stop working." />
            <ConfirmActionButton action={stopJoiningForm.bind(null, appHref, id)} label="Stop joining link" busy="Stopping…" confirm="Stop the joining form link? They won't be able to open it any more." />
          </>
        )}
        {(hr || self) && (str(emp.data.employeeCode) || str(emp.data.badgeId)) && <MiniForm action={setKioskPin.bind(null, appHref, id)} fields={[{ name: 'pin', label: 'Kiosk PIN (4–6 digits)', required: true }]} label="Kiosk PIN" submit="Set" busy="Saving…" />}
        {hr && !['Resigned', 'Terminated'].includes(str(v.status)) && (
          <MiniForm
            danger
            action={offboardEmployee.bind(null, appHref, id)}
            fields={[
              { name: 'lastDay', label: 'Last working day', type: 'date', required: true, defaultValue: isoDay() },
              { name: 'reason', label: 'Reason', type: 'select', options: opt(['Resigned', 'Terminated']) },
              { name: 'planId', label: 'Offboarding plan', type: 'select', options: [{ value: '', label: 'None' }, ...plans.filter((p) => p.data.planType === 'Offboarding').map((p) => ({ value: p.id, label: p.name }))] },
            ]}
            label="Offboard"
            submit="Offboard"
            busy="Working…"
            title="Ends the contract on the last day and pays unused encashable leave on the final payslip"
          />
        )}
      </>
    );
  }
  if (object === 'LeaveRequest') {
    const status = str(v.status);
    const emp = await rawRecord(orgId, 'Employee', v.employee);
    const out: React.ReactNode[] = [];
    if (status === 'Submitted' && !(await canDecide(cu, v, emp))) {
      out.push(<ActionButton key="a" primary action={decideLeave.bind(null, appHref, id, 'approve', undefined)} label={str(v.approvalStage) === 'Manager' ? 'Approve' : 'Approve (HR)'} busy="Approving…" />);
      out.push(<MiniForm key="r" danger action={decideLeave.bind(null, appHref, id, 'refuse')} fields={[{ name: 'comment', label: 'Why?', type: 'textarea', required: true }]} label="Refuse" submit="Refuse" busy="Refusing…" />);
    }
    if (['Submitted', 'Approved'].includes(status) && (hr || emp?.data.user === cu.user.id)) out.push(<ConfirmActionButton key="c" action={decideLeave.bind(null, appHref, id, 'cancel', undefined)} label="Cancel time off" busy="Cancelling…" confirm={status === 'Approved' ? 'Cancel this approved time off?' : 'Cancel this time off request?'} />);
    return out.length ? <>{out}</> : null;
  }
  if (object === 'LeaveAllocation' && hr && v.status === 'Requested') {
    return (
      <>
        <ActionButton primary action={decideAllocation.bind(null, appHref, id, true)} label="Approve" busy="Approving…" />
        <ActionButton action={decideAllocation.bind(null, appHref, id, false)} label="Refuse" busy="Refusing…" />
      </>
    );
  }
  if (object === 'PayrollRun' && hr) {
    const status = str(v.status);
    const open = ['', 'Draft', 'Processing'].includes(status);
    // Held payslips released after the rest were paid.
    const released = status === 'Paid' && (await rawRecords(orgId, 'Payslip', eqData('payrollRun', id), 5000)).some((p) => p.data.status === 'Approved');
    return (
      <>
        {open && <ActionButton primary={status === 'Draft'} action={payRunStep.bind(null, appHref, id, 'generate', undefined)} label="Generate payslips" busy="Computing…" title="A payslip for everyone in the run’s group who has none yet, computed from contracts, time off and attendance" />}
        {open && <ActionButton action={payRunStep.bind(null, appHref, id, 'recompute', undefined)} label="Recompute" busy="Computing…" title="Compute every draft payslip again" />}
        {open && <ActionButton primary action={payRunStep.bind(null, appHref, id, 'approve', undefined)} label="Approve" busy="Approving…" title="Approve the payslips and post the payroll journal entry" />}
        {status === 'Approved' && <ConfirmActionButton action={payRunStep.bind(null, appHref, id, 'reopen', undefined)} label="Reopen to correct" busy="Opening…" confirm="Take this run back to draft? Its journal entry is cancelled, and a new one is posted when you approve it again." />}
        {['Approved', 'Paid'].includes(status) && (
          <a className="btn-secondary" href={`/api/hr/pf-return/${id}`} title="The ECR text file for the EPFO employer portal">
            <Download className="h-4 w-4" /> PF return (ECR)
          </a>
        )}
        {(status === 'Approved' || released) && (
          <>
            <a className="btn-secondary" href={`/api/hr/bankfile/${id}`}>
              <Download className="h-4 w-4" /> Bank file
            </a>
            <MiniForm
              primary
              action={payRunStep.bind(null, appHref, id, 'pay')}
              fields={[
                { name: 'paidOn', label: 'Paid on', type: 'date', defaultValue: isoDay() },
                { name: 'reference', label: 'Bank reference (UTR / batch)' },
              ]}
              label={released ? 'Pay released payslips' : 'Mark paid'}
              submit="Mark paid"
              busy="Posting…"
              title="Payslips paid, inputs applied, reimbursements settled, and the payment posted"
            />
          </>
        )}
      </>
    );
  }
  if (object === 'Payslip' && hr) {
    return (
      <>
        {v.status === 'Draft' && <ActionButton primary={v.outdated === true} action={recomputePayslip.bind(null, appHref, id)} label={v.outdated === true ? 'Recompute (out of date)' : 'Recompute'} busy="Computing…" />}
        {v.status === 'Approved' && <ActionButton action={holdPayslipPayment.bind(null, appHref, id, true)} label="Hold payment" busy="Saving…" title="Leave it out of the payment and the bank file until you release it" />}
        {v.status === 'On Hold' && <ActionButton primary action={holdPayslipPayment.bind(null, appHref, id, false)} label="Release payment" busy="Saving…" />}
        <Link className="btn-secondary" href={`/print/payslip/${id}`} target="_blank">
          <FileDown className="h-4 w-4" /> Payslip PDF
        </Link>
      </>
    );
  }
  if (object === 'JobOpening' && objectAccess(cu, 'JobOpening').edit && record.access.edit) {
    return v.isPublished === true ? (
      <ActionButton action={publishJob.bind(null, appHref, id, false)} label="Unpublish" busy="Saving…" />
    ) : (
      <ActionButton primary action={publishJob.bind(null, appHref, id, true)} label="Publish" busy="Publishing…" title="Show it on the careers page" />
    );
  }
  if (object === 'Applicant' && objectAccess(cu, 'Applicant').edit && record.access.edit) {
    const stage = str(v.stage);
    if (['Hired', 'Rejected', 'Withdrawn'].includes(stage)) return null;
    return (
      <>
        <ActionButton action={inviteApplicant.bind(null, appHref, id)} label="Invite to interview" busy="Sending…" title="Email a link where the candidate picks a free interview time" />
        {hr && (
          <MiniForm
            primary={stage === 'HR Round'}
            action={sendApplicantOffer.bind(null, appHref, id)}
            fields={[
              { name: 'ctc', label: 'Yearly CTC offered (₹)', type: 'number', required: true, defaultValue: v.offeredCtc ? String(v.offeredCtc) : v.expectedCtc ? String(v.expectedCtc) : '' },
              { name: 'joiningDate', label: 'Joining date', type: 'date', defaultValue: str(v.joiningDate) },
              { name: 'validDays', label: 'Valid for (days)', type: 'number', defaultValue: '7' },
            ]}
            label={v.offerStatus === 'Sent' ? 'Send offer again' : 'Send offer'}
            submit="Send"
            busy="Sending…"
            title="The candidate opens the offer, picks benefits within the CTC and signs; signing hires them"
          />
        )}
        {objectAccess(cu, 'Employee').create && <ConfirmActionButton action={hireApplicant.bind(null, appHref, id)} label="Hire" busy="Hiring…" confirm={`Hire ${str(v.name) || 'this candidate'}? This creates their employee record and emails them.`} title="Create the employee and their contract, launch onboarding and send the welcome form" />}
      </>
    );
  }
  if (object === 'Appraisal') {
    const emp = await rawRecord(orgId, 'Employee', v.employee);
    const manager = hr || v.reviewer === cu.user.id || (await managesEmployee(orgId, cu.user.id, emp));
    if (!manager && emp?.data.user !== cu.user.id) return null;
    const team = (await employees(orgId)).filter((e) => e.id !== emp?.id && (e.data.department === emp?.data.department || e.id === emp?.data.manager || e.data.manager === emp?.id)).slice(0, 25);
    return (
      <>
        <MiniForm
          action={askForFeedback.bind(null, appHref, id)}
          fields={[
            ...team.map((e) => ({ name: `people.${e.id}`, label: e.name, type: 'check' as const, hint: e.id === emp?.data.manager ? 'Manager' : e.data.manager === emp?.id ? 'Team member' : str(e.data.designation) })),
            { name: 'emails', label: 'Or email addresses', placeholder: 'client@example.com, …' },
            { name: 'relation', label: 'They are a', type: 'select', options: opt(['Other', 'Colleague', 'Manager', 'Team Member']) },
          ]}
          label="Ask for feedback"
          submit="Ask"
          busy="Sending…"
          title="360° feedback: each person answers from a private link"
        />
        {manager && (
          <MiniForm
            action={scheduleAppraisalReview.bind(null, appHref, id)}
            fields={[
              { name: 'date', label: 'Date', type: 'date', required: true },
              { name: 'time', label: 'Time', placeholder: '15:30', required: true },
              { name: 'minutes', label: 'Minutes', type: 'number', defaultValue: '45' },
            ]}
            label="Schedule review"
            submit="Schedule"
            busy="Scheduling…"
          />
        )}
      </>
    );
  }
  if (object === 'Course' && objectAccess(cu, 'CourseEnrolment').create) {
    const deps = await rawRecords(orgId, 'Department', undefined, 500);
    const emps = (await employees(orgId)).slice(0, 500);
    return (
      <MiniForm
        action={assignCourse.bind(null, appHref, id)}
        fields={[
          { name: 'employee', label: 'Employee', type: 'select', options: [{ value: '', label: '—' }, ...emps.map((e) => ({ value: e.id, label: e.name }))] },
          { name: 'department', label: 'Or a whole department', type: 'select', options: [{ value: '', label: '—' }, ...deps.map((d) => ({ value: d.id, label: d.name }))] },
          { name: 'dueDate', label: 'Complete by', type: 'date' },
        ]}
        label="Enrol"
        submit="Enrol"
        busy="Enrolling…"
      />
    );
  }
  if (object === 'Shift') {
    const me = await employeeOfUser(orgId, cu.user.id);
    if (me && v.employee === me.id && ['Planned', 'Published', 'Confirmed'].includes(str(v.status))) return <ActionButton action={offerShiftSwap.bind(null, appHref, id)} label="Offer for swap" busy="Offering…" title="Colleagues with the same role can take it" />;
    if (me && v.employee !== me.id && v.status === 'Swap Requested') return <ActionButton primary action={takeShift.bind(null, appHref, id)} label="Take this shift" busy="Taking…" />;
    return null;
  }
  if (object === 'Vehicle' && record.access.edit && isId(v.futureDriver)) {
    return <MiniForm primary action={handOverVehicle.bind(null, appHref, id)} fields={[{ name: 'odometer', label: 'Odometer now (km)', type: 'number', defaultValue: v.odometer ? String(v.odometer) : '' }]} label="Hand over" submit="Hand over" busy="Saving…" title="The next driver takes the car" />;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Panels                                                              */
/* ------------------------------------------------------------------ */

function Smart({ href, label, value, tone }: { href: string; label: string; value: React.ReactNode; tone?: 'good' | 'bad' }) {
  return (
    <Link href={href} className={`rounded-lg border px-3 py-2 text-sm hover:bg-el-tint ${tone === 'good' ? 'border-emerald-300' : tone === 'bad' ? 'border-red-300' : 'border-line'}`}>
      <span className={`block text-lg font-semibold ${tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-red-700' : ''}`}>{value}</span>
      <span className="text-xs text-muted">{label}</span>
    </Link>
  );
}

export async function HrPanels({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  const orgId = cu.org.id;
  const id = record.id;
  const v = record.values;
  const hr = isHr(cu);
  if (object === 'Employee') {
    const emp = await rawRecord(orgId, 'Employee', id);
    if (!emp) return null;
    const self = emp.data.user === cu.user.id;
    const near = self || hr || (await managesEmployee(orgId, cu.user.id, emp));
    const s = await employeeStats(cu, emp);
    const all = await employees(orgId);
    const { up, reports } = chainOf(all, emp);
    const bal = near ? await balances(orgId, id) : [];
    const skills = await rawRecords(orgId, 'EmployeeSkill', eqData('employee', id), 200);
    const resume = (await rawRecords(orgId, 'ResumeLine', eqData('employee', id), 200)).sort((a, b) => str(b.data.fromDate).localeCompare(str(a.data.fromDate)));
    const types = await rawRecords(orgId, 'SkillType', undefined, 200);
    const today = isoDay();
    return (
      <>
        <section className="card p-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            <Smart href={list(appHref, 'LeaveRequest', 'employee', id)} label="Time off" value={bal.length ? `${bal.filter((b) => b.limited).reduce((t, b) => t + b.left, 0)} left` : 'View'} />
            <Smart href={list(appHref, 'Shift', 'employee', id)} label="Planning (shifts ahead)" value={s.shiftsAhead} />
            <Smart href={list(appHref, 'Timesheet', 'employee', id)} label="Timesheets (7 days)" value={`${s.hoursWeek} h`} />
            <Smart href={list(appHref, 'Vehicle', 'driver', id)} label="Cars" value={s.cars.length} />
            <Smart href={list(appHref, 'Equipment', 'assignedEmployee', id)} label={`Equipment${s.gearCost ? ` · ${formatINR(s.gearCost)}` : ''}`} value={s.gearCount} />
            {hr && <Smart href={list(appHref, 'EmployeeContract', 'employee', id)} label={s.contract ? `Contract ${str(s.contract.data.status).toLowerCase()}` : 'No contract'} value={s.contract ? s.contract.name : '—'} tone={s.contractLive ? 'good' : 'bad'} />}
            <Smart href={list(appHref, 'SignRequest', 'employee', id)} label={s.toSign ? `${s.toSign} to sign` : 'Documents signed'} value={s.signed} />
            <Smart href={list(appHref, 'CourseEnrolment', 'employee', id)} label={`Courses · ${s.courseProgress}% done`} value={`${s.coursesDone}/${s.courses}`} />
          </div>
        </section>
        {bal.length > 0 && (
          <section className="card overflow-x-auto">
            <h2 className="border-b border-line px-4 py-2.5 font-semibold">Time off</h2>
            <div className="flex flex-wrap gap-3 p-4">
              {bal.map((b) => (
                <div key={b.type.id} className="min-w-44 rounded-lg border-l-4 bg-el-tint/40 px-3 py-2 text-sm" style={{ borderLeftColor: str(b.type.data.colour) || undefined }}>
                  <div className="font-medium">
                    {str(b.type.data.badge)} {b.type.name}
                  </div>
                  {b.limited ? (
                    <>
                      <div className="text-2xl font-semibold tabular-nums">{b.left}</div>
                      <div className="text-xs text-muted">
                        of {b.allocated} · {b.taken} taken · {b.planned} planned{b.pending ? ` · ${b.pending} pending` : ''}
                        {b.expires ? ` · expires ${formatDateIN(b.expires)}` : ''}
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-muted">
                      {b.taken} taken · {b.planned} planned{b.pending ? ` · ${b.pending} pending` : ''}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="card">
            <h2 className="border-b border-line px-4 py-2.5 font-semibold">Reporting line</h2>
            <ol className="space-y-1 p-4 text-sm">
              {up.map((m, i) => (
                <li key={m.id} style={{ paddingLeft: i * 14 }}>
                  <Link className="text-el hover:underline" href={`${appHref}/Employee/${m.id}`}>
                    {m.name}
                  </Link>{' '}
                  <span className="text-muted">{str(m.data.designation)}</span>
                </li>
              ))}
              <li style={{ paddingLeft: up.length * 14 }} className="font-semibold">
                {emp.name} <span className="font-normal text-muted">{str(emp.data.designation)}</span>
              </li>
              {reports.map((r) => (
                <li key={r.id} style={{ paddingLeft: (up.length + 1) * 14 }}>
                  <Link className="text-el hover:underline" href={`${appHref}/Employee/${r.id}`}>
                    {r.name}
                  </Link>{' '}
                  <span className="text-muted">{str(r.data.designation)}</span>
                </li>
              ))}
            </ol>
            <p className="border-t border-line px-4 py-2 text-xs">
              <Link className="text-el hover:underline" href={`${appHref}/hr?view=org`}>
                Whole organisation chart
              </Link>
            </p>
          </section>
          {near && (
            <section className="card">
              <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                <h2 className="font-semibold">This week</h2>
                <MiniForm
                  action={saveHomeWeek.bind(null, appHref, id)}
                  fields={[
                    ...WEEKDAYS.map((d) => ({ name: d, label: d, type: 'select' as const, options: opt(WORK_PLACES), defaultValue: str(emp.data[`home${d}`]) || (d === 'Sat' || d === 'Sun' ? 'Not Working' : 'Office') })),
                    { name: 'otherLocation', label: 'Other location (where)', defaultValue: str(emp.data.otherLocation) },
                  ]}
                  label="Plan week"
                  submit="Save"
                  busy="Saving…"
                />
              </div>
              <ul className="grid grid-cols-7 gap-1 p-4 text-center text-xs">
                {WEEKDAYS.map((d, i) => {
                  const start = new Date(`${today}T00:00:00Z`);
                  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7) + i);
                  const day = start.toISOString().slice(0, 10);
                  const place = plannedPlace(emp, day);
                  return (
                    <li key={d} className={`rounded px-1 py-2 ${day === today ? 'ring-2 ring-el' : ''} ${place === 'Home' ? 'bg-cyan-50' : place === 'Office' ? 'bg-el-tint' : place === 'Not Working' ? 'bg-gray-100 text-muted' : 'bg-amber-50'}`}>
                      <div className="font-medium">{d}</div>
                      <div>{place === 'Other Location' ? str(emp.data.otherLocation) || 'Elsewhere' : place}</div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="card overflow-x-auto">
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
              <h2 className="font-semibold">Skills</h2>
              {near && types.length > 0 && (
                <MiniForm
                  action={setSkillLevel.bind(null, appHref, id)}
                  fields={[
                    { name: 'skill', label: 'Skill', type: 'select', options: types.flatMap((t) => skillsOf(t).map((sk) => ({ value: `${t.id}|${sk}`, label: `${t.name}: ${sk}` }))) },
                    { name: 'level', label: 'Level', type: 'select', options: opt([...new Set(types.flatMap((t) => levelsOf(t)))]) },
                  ]}
                  label="Set skill"
                  submit="Save"
                  busy="Saving…"
                />
              )}
            </div>
            {skills.length ? (
              <table className="w-full text-sm">
                <tbody className="divide-y divide-line">
                  {skills.map((sk) => (
                    <tr key={sk.id}>
                      <td className={TD}>{sk.name}</td>
                      <td className={TD}>{str(sk.data.level)}</td>
                      <td className={`${TD} w-40`}>
                        <div className="h-2 rounded bg-gray-100">
                          <div className="h-2 rounded bg-el" style={{ width: `${Math.min(100, num(sk.data.levelPct))}%` }} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="p-4 text-sm text-muted">No skills recorded yet.</p>
            )}
          </section>
          <section className="card overflow-x-auto">
            <h2 className="border-b border-line px-4 py-2.5 font-semibold">Resume</h2>
            {resume.length ? (
              <ul className="divide-y divide-line text-sm">
                {resume.map((r) => (
                  <li key={r.id} className="px-4 py-2">
                    <div className="font-medium">
                      {r.name} <span className="text-xs font-normal text-muted">{str(r.data.lineType)}</span>
                    </div>
                    <div className="text-xs text-muted">
                      {[str(r.data.organisation), [str(r.data.fromDate) && formatDateIN(r.data.fromDate), str(r.data.toDate) ? formatDateIN(r.data.toDate) : str(r.data.fromDate) ? 'now' : ''].filter(Boolean).join(' – ')].filter(Boolean).join(' · ')}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="p-4 text-sm text-muted">Add experience, education and certificates under Resume Lines below. Completed courses are added here by themselves.</p>
            )}
          </section>
        </div>
      </>
    );
  }
  if (object === 'PayrollRun' && hr) {
    const { runTotals } = await import('@/lib/hr/payroll');
    const { totals, slips } = await runTotals(cu, id, ['Draft', 'Approved', 'Paid', 'On Hold']);
    const flagged = slips.filter((s) => str(s.slip.data.checks) || s.slip.data.outdated === true);
    return (
      <>
        <section className="card overflow-x-auto">
          <h2 className="border-b border-line px-4 py-2.5 font-semibold">Totals</h2>
          <dl className="grid grid-cols-2 gap-3 p-4 text-sm sm:grid-cols-5">
            {(
              [
                ['Gross', totals.gross],
                ['Net pay', totals.net],
                ['PF (employee + employer)', totals.pfEmp + totals.pfEr + totals.pfCharges],
                ['ESI (employee + employer)', totals.esiEmp + totals.esiEr],
                ['Professional tax', totals.pt],
                ['TDS', totals.tds],
                ['Other deductions', totals.other],
                ['Reimbursements', totals.reimb],
                ['Company cost', totals.gross + totals.pfEr + totals.pfCharges + totals.esiEr],
                ['Payslips', slips.length],
              ] as [string, number][]
            ).map(([k, n]) => (
              <div key={k}>
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="font-semibold tabular-nums">{k === 'Payslips' ? n : formatINR(n)}</dd>
              </div>
            ))}
          </dl>
        </section>
        {flagged.length > 0 && (
          <section className="card overflow-x-auto">
            <h2 className="border-b border-line px-4 py-2.5 font-semibold">To check before approving ({flagged.length})</h2>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {flagged.map(({ slip }) => (
                  <tr key={slip.id}>
                    <td className={`${TD} whitespace-nowrap`}>
                      <Link className="text-el hover:underline" href={`${appHref}/Payslip/${slip.id}`}>
                        {slip.name}
                      </Link>
                    </td>
                    <td className={`${TD} whitespace-pre-line text-xs`}>{[slip.data.outdated === true ? 'Out of date: time off, attendance or inputs changed since it was computed' : '', str(slip.data.checks)].filter(Boolean).join('\n')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        <PayrollAssistant runId={id} />
      </>
    );
  }
  if (object === 'Payslip' && hr) {
    const [lines, entries] = await Promise.all([rawRecords(orgId, 'PayslipLine', eqData('payslip', id), 300), rawRecords(orgId, 'WorkEntryLine', eqData('payslip', id), 300)]);
    if (!lines.length && !entries.length) return null;
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card overflow-x-auto">
          <h2 className="border-b border-line px-4 py-2.5 font-semibold">Pay items</h2>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH}>Item</th>
                <th className={TH}>Category</th>
                <th className={THR}>Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {lines
                .sort((a, b) => num(a.data.sequence) - num(b.data.sequence))
                .map((l) => (
                  <tr key={l.id} title={str(l.data.basis)}>
                    <td className={TD}>
                      {l.name} <span className="text-xs text-muted">{str(l.data.code)}</span>
                    </td>
                    <td className={`${TD} text-xs text-muted`}>{str(l.data.category)}</td>
                    <td className={TDR}>{formatINR(num(l.data.amount))}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
        <section className="card overflow-x-auto">
          <h2 className="border-b border-line px-4 py-2.5 font-semibold">Worked days and hours</h2>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH}>Work entry</th>
                <th className={THR}>Days</th>
                <th className={THR}>Hours</th>
                <th className={THR}>Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className={TD}>
                    {e.name} <span className="text-xs text-muted">{str(e.data.code)}</span>
                  </td>
                  <td className={TDR}>{num(e.data.days) || ''}</td>
                  <td className={TDR}>{num(e.data.hours) || ''}</td>
                  <td className={TDR}>{num(e.data.amount) ? formatINR(num(e.data.amount)) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    );
  }
  if (object === 'Appraisal') {
    const emp = await rawRecord(orgId, 'Employee', v.employee);
    const manager = hr || v.reviewer === cu.user.id || (await managesEmployee(orgId, cu.user.id, emp));
    if (!manager) return null;
    const [fb, goals, logs] = await Promise.all([rawRecords(orgId, 'AppraisalFeedback', eqData('appraisal', id), 100), rawRecords(orgId, 'AppraisalGoal', eqData('employee', str(v.employee)), 100), rawRecords(orgId, 'SkillLog', eqData('appraisal', id), 100)]);
    const skillTypes = await rawRecords(orgId, 'SkillType', undefined, 200);
    const { hrToken } = await import('@/lib/hr/common');
    const { siteOrigin } = await import('@/lib/crm/share-link');
    const origin = await siteOrigin();
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card overflow-x-auto">
          <h2 className="border-b border-line px-4 py-2.5 font-semibold">360° feedback</h2>
          {fb.length ? (
            <ul className="divide-y divide-line text-sm">
              {fb.map((f) => (
                <li key={f.id} className="px-4 py-2">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="font-medium">{str(f.data.reviewerName)}</span>
                    <span className="text-xs text-muted">{str(f.data.relation)}</span>
                    <span className={`text-xs ${f.data.status === 'Submitted' ? 'text-emerald-700' : 'text-muted'}`}>{str(f.data.status)}</span>
                    {num(f.data.rating) > 0 && <span className="text-xs">{'★'.repeat(num(f.data.rating))}</span>}
                    {f.data.status === 'Requested' && (
                      <a className="ml-auto inline-flex items-center gap-1 text-xs text-el hover:underline" href={`${origin}/hr/feedback/${hrToken('feedback', f.id)}`} target="_blank" rel="noreferrer">
                        <ExternalLink className="h-3 w-3" /> Their link
                      </a>
                    )}
                  </div>
                  {str(f.data.answers) && <p className="mt-1 whitespace-pre-line text-xs">{str(f.data.answers)}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-4 text-sm text-muted">No feedback asked for yet: use Ask for feedback.</p>
          )}
        </section>
        <section className="card overflow-x-auto">
          <h2 className="border-b border-line px-4 py-2.5 font-semibold">Goals and skills</h2>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-line">
              {goals.map((g) => (
                <tr key={g.id}>
                  <td className={TD}>
                    <Link className="text-el hover:underline" href={`${appHref}/AppraisalGoal/${g.id}`}>
                      {g.name}
                    </Link>
                  </td>
                  <td className={`${TD} text-xs ${str(g.data.deadline) && str(g.data.deadline) < isoDay() && num(g.data.progress) < 100 ? 'text-red-700' : 'text-muted'}`}>{str(g.data.deadline) ? formatDateIN(g.data.deadline) : ''}</td>
                  <td className={`${TD} w-32`}>
                    <div className="h-2 rounded bg-gray-100">
                      <div className="h-2 rounded bg-el" style={{ width: `${Math.min(100, num(g.data.progress))}%` }} />
                    </div>
                  </td>
                </tr>
              ))}
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className={TD}>{str(l.data.skill)}</td>
                  <td className={`${TD} text-xs text-muted`} colSpan={2}>
                    {str(l.data.fromLevel) || 'new'} → {str(l.data.toLevel)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!goals.length && !logs.length && <p className="p-4 text-sm text-muted">Goals are added under Appraisal Goals; skills set from the employee page during the review are logged here.</p>}
          {emp && skillTypes.length > 0 && (
            <div className="border-t border-line px-4 py-2">
              <MiniForm
                action={setSkillLevel.bind(null, appHref, emp.id)}
                fields={[
                  { name: 'skill', label: 'Skill', type: 'select', options: skillTypes.flatMap((t) => skillsOf(t).map((sk) => ({ value: `${t.id}|${sk}`, label: `${t.name}: ${sk}` }))) },
                  { name: 'level', label: 'New level', type: 'select', options: opt([...new Set(skillTypes.flatMap((t) => levelsOf(t)))]) },
                  { name: 'appraisal', label: 'Logged against', type: 'select', options: [{ value: id, label: String(v.name ?? 'This appraisal') }] },
                ]}
                label="Update a skill"
                submit="Save"
                busy="Saving…"
              />
            </div>
          )}
        </section>
      </div>
    );
  }
  if (object === 'Vehicle') {
    const { fleetCosts } = await import('@/lib/fleet/core');
    const { months, rows } = await fleetCosts(orgId, 12);
    const r = rows.find((x) => x.v.id === id);
    if (!r || !r.total) return null;
    return (
      <section className="card overflow-x-auto">
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <h2 className="font-semibold">Costs, last 12 months</h2>
          <span className="text-sm text-muted">
            Contracts {formatINR(r.contracts)} · Services and logs {formatINR(r.services)} · Total {formatINR(r.total)}
          </span>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr>
              {months.map((m) => (
                <th key={m} className={THR}>
                  {m.slice(5)}/{m.slice(2, 4)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {months.map((m) => {
                const c = r.byMonth.get(m)!;
                return (
                  <td key={m} className={TDR} title={`Contracts ${formatINR(c.contract)}, services ${formatINR(c.service)}`}>
                    {c.contract + c.service ? formatINR(c.contract + c.service) : '·'}
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </section>
    );
  }
  if (object === 'Applicant' && objectAccess(cu, 'Applicant').read) {
    const links: [string, string][] = [];
    if (!['Hired', 'Rejected', 'Withdrawn'].includes(str(v.stage))) links.push(['Interview booking page', await interviewLink(id)]);
    if (v.offerStatus === 'Sent') links.push(['Offer page', await offerLink(id)]);
    if (!links.length && !str(v.screeningAnswers)) return null;
    return (
      <section className="card p-4 text-sm">
        {links.map(([label, href]) => (
          <p key={label}>
            <a className="inline-flex items-center gap-1 text-el hover:underline" href={href} target="_blank" rel="noreferrer">
              <ExternalLink className="h-3.5 w-3.5" /> {label}
            </a>
          </p>
        ))}
        {str(v.screeningAnswers) && <p className="mt-2 whitespace-pre-line text-xs">{str(v.screeningAnswers)}</p>}
      </section>
    );
  }
  return null;
}

