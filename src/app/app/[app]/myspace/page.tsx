import Link from 'next/link';
import { Suspense } from 'react';
import { ExternalLink, FileDown } from 'lucide-react';
import { requireUser } from '@/lib/auth/current';
import { isId, num, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN } from '@/lib/india';
import { eqData } from '@/lib/inventory/stock';
import { siteOrigin } from '@/lib/crm/share-link';
import { decideLeave, decideTimesheet, offerShiftSwap, requestAllocation, requestTimeOff, takeShift } from '@/lib/hr/actions';
import { giveUpShiftAction, takeOpenShiftAction } from '@/lib/service/actions';
import { employeeOfUser, employees, hrToken, isHr, managesEmployee, teamBelow } from '@/lib/hr/common';
import { balances, canDecide } from '@/lib/hr/leave';
import { openEntry, todayIn } from '@/lib/hr/attendance';
import { ActionButton } from '@/components/sales/sales-buttons';
import { ConfirmActionButton } from '@/components/marketing/confirm-action-button';
import { MiniForm } from '@/components/manufacturing/mfg-controls';
import { timeOffFields } from '@/components/hr/record-extras';
import { AppraisalAnswers, ClockButton, MyProfileForm } from '@/components/hr/hr-controls';
import { Bar, Empty, Head, Section, TD, TDR, TH, THR } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'My Space' };

export default function MySpacePage(props: PageProps<'/app/[app]/myspace'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <MySpace {...props} />
    </Suspense>
  );
}

const time = (iso: string, tz: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: tz });
const when = (iso: string, tz: string) => new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz });

async function MySpace({ params }: PageProps<'/app/[app]/myspace'>) {
  const { app } = await params;
  const cu = await requireUser();
  const orgId = cu.org.id;
  const appHref = `/app/${app}`;
  const tz = cu.org.timezone || 'Asia/Kolkata';
  const me = await employeeOfUser(orgId, cu.user.id);
  const today = todayIn(cu);
  const hr = isHr(cu);
  const all = await employees(orgId);
  const team = me ? teamBelow(all, me.id) : [];

  // Waiting for me: time off and timesheets I approve.
  const pendingLeave = [];
  for (const r of (await rawRecords(orgId, 'LeaveRequest', eqData('status', 'Submitted'), 2000)).sort((a, b) => str(a.data.fromDate).localeCompare(str(b.data.fromDate)))) {
    const emp = all.find((e) => e.id === r.data.employee) ?? null;
    if (emp?.data.user === cu.user.id) continue;
    if (!hr && r.data.approver !== cu.user.id && !(emp && team.some((t) => t.id === emp.id))) continue;
    if (!(await canDecide(cu, r.data, emp))) pendingLeave.push({ r, emp });
  }
  const sheets = (await rawRecords(orgId, 'Timesheet', eqData('status', 'Submitted'), 2000)).filter((t) => t.data.approver === cu.user.id || team.some((e) => e.id === t.data.employee));
  const allocations = hr ? await rawRecords(orgId, 'LeaveAllocation', eqData('status', 'Requested'), 500) : [];

  // Appraisals I review.
  const reviewing = [];
  for (const a of await rawRecords(orgId, 'Appraisal', undefined, 5000)) {
    if (['Completed', 'Not Started'].includes(str(a.data.status))) continue;
    const emp = all.find((e) => e.id === a.data.employee) ?? null;
    if (!emp || emp.data.user === cu.user.id) continue;
    if (a.data.reviewer === cu.user.id || (await managesEmployee(orgId, cu.user.id, emp))) reviewing.push({ a, emp });
  }

  const approvals = (
    <Section title="Waiting for you" hint="Time off, allocations and timesheets you approve">
      {pendingLeave.length + sheets.length + allocations.length ? (
        <table className="w-full text-sm">
          <tbody className="divide-y divide-line">
            {pendingLeave.map(({ r, emp }) => (
              <tr key={r.id}>
                <td className={TD}>
                  <Link className="text-el hover:underline" href={`${appHref}/LeaveRequest/${r.id}`}>
                    {emp?.name ?? r.name}
                  </Link>
                  <span className="block text-xs text-muted">
                    Time off {formatDateIN(r.data.fromDate)}
                    {str(r.data.toDate) && r.data.toDate !== r.data.fromDate ? ` – ${formatDateIN(r.data.toDate)}` : ''} · {num(r.data.durationDays) || ''} day(s){str(r.data.approvalStage) === 'HR' ? ' · HR approval' : ''}
                  </span>
                </td>
                <td className={`${TD} text-right`}>
                  <span className="inline-flex flex-wrap justify-end gap-1">
                    <ActionButton primary action={decideLeave.bind(null, appHref, r.id, 'approve', undefined)} label="Approve" busy="Approving…" />
                    <MiniForm danger action={decideLeave.bind(null, appHref, r.id, 'refuse')} fields={[{ name: 'comment', label: 'Why?', type: 'textarea', required: true }]} label="Refuse" submit="Refuse" busy="Refusing…" />
                  </span>
                </td>
              </tr>
            ))}
            {allocations.map((a) => (
              <tr key={a.id}>
                <td className={TD}>
                  <Link className="text-el hover:underline" href={`${appHref}/LeaveAllocation/${a.id}`}>
                    {all.find((e) => e.id === a.data.employee)?.name ?? a.name}
                  </Link>
                  <span className="block text-xs text-muted">
                    Asks for {num(a.data.days)} more day(s){str(a.data.reason) ? `: ${str(a.data.reason)}` : ''}
                  </span>
                </td>
                <td className={`${TD} text-right`}>
                  <Link className="btn-secondary" href={`${appHref}/LeaveAllocation/${a.id}`}>
                    Decide
                  </Link>
                </td>
              </tr>
            ))}
            {sheets.map((t) => (
              <tr key={t.id}>
                <td className={TD}>
                  <Link className="text-el hover:underline" href={`${appHref}/Timesheet/${t.id}`}>
                    {all.find((e) => e.id === t.data.employee)?.name ?? t.name}
                  </Link>
                  <span className="block text-xs text-muted">
                    Timesheet {formatDateIN(t.data.workDate)} · {num(t.data.hours)} h{str(t.data.description) ? ` · ${str(t.data.description)}` : ''}
                  </span>
                </td>
                <td className={`${TD} text-right`}>
                  <span className="inline-flex gap-1">
                    <ActionButton primary action={decideTimesheet.bind(null, appHref, t.id, true)} label="Approve" busy="Approving…" />
                    <ActionButton action={decideTimesheet.bind(null, appHref, t.id, false)} label="Refuse" busy="Refusing…" />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty text="Nothing waiting for you." />
      )}
    </Section>
  );

  const reviews =
    reviewing.length > 0 ? (
      <Section title="Appraisals you review">
        <div className="divide-y divide-line">
          {reviewing.map(({ a, emp }) => (
            <details key={a.id}>
              <summary className="cursor-pointer px-5 py-3 text-sm">
                <span className="font-medium">{emp.name}</span> · {str(a.data.reviewPeriod)} · <span className="text-muted">{str(a.data.status)}</span>
                {str(a.data.meetingAt) && <span className="text-muted"> · meeting {when(str(a.data.meetingAt), tz)}</span>}
              </summary>
              <AppraisalAnswers
                appHref={appHref}
                id={a.id}
                role="manager"
                initial={{ employeeAnswers: str(a.data.employeeAnswers), feedbackOnManager: str(a.data.feedbackOnManager), managerAnswers: str(a.data.managerAnswers), privateNotes: str(a.data.privateNotes), selfRating: num(a.data.selfRating), managerRating: num(a.data.managerRating), status: str(a.data.status) }}
              />
            </details>
          ))}
        </div>
      </Section>
    ) : null;

  if (!me) {
    return (
      <div className="space-y-4">
        <Head title="My Space" text="Your time off, attendance, shifts, appraisals, training and pay." />
        <div className="card p-5 text-sm">Your user isn’t linked to an employee record yet. HR links it with the Vinnora User field on your employee record.</div>
        {approvals}
        {reviews}
      </div>
    );
  }

  const [bal, myLeave, open, shifts, swaps, goals, courses, signers, slips, myAppraisals] = await Promise.all([
    balances(orgId, me.id, today),
    rawRecords(orgId, 'LeaveRequest', eqData('employee', me.id), 500),
    openEntry(orgId, me.id),
    rawRecords(orgId, 'Shift', eqData('employee', me.id), 500),
    rawRecords(orgId, 'Shift', eqData('status', 'Swap Requested'), 500),
    rawRecords(orgId, 'AppraisalGoal', eqData('employee', me.id), 200),
    rawRecords(orgId, 'CourseEnrolment', eqData('employee', me.id), 200),
    rawRecords(orgId, 'SignRequest', eqData('employee', me.id), 200),
    rawRecords(orgId, 'Payslip', eqData('employee', me.id), 60),
    rawRecords(orgId, 'Appraisal', eqData('employee', me.id), 50),
  ]);
  const roles = Array.isArray(me.data.planningRoles) ? (me.data.planningRoles as string[]) : [];
  const now = new Date().toISOString();
  const myShifts = shifts.filter((s) => str(s.data.endAt) >= now && !['Cancelled', 'Done'].includes(str(s.data.status))).sort((a, b) => str(a.data.startAt).localeCompare(str(b.data.startAt)));
  const openShifts = await (await import('@/lib/service/planning')).openShiftsFor(cu);
  const openSwaps = swaps.filter((s) => s.data.employee !== me.id && str(s.data.startAt) >= now && (!str(s.data.role) || !roles.length || roles.includes(str(s.data.role))));
  const types = await rawRecords(orgId, 'LeaveType', undefined, 200);
  const requestable = types.filter((t) => t.data.allowAllocationRequests === true && t.data.isActive !== false);
  const origin = await siteOrigin();
  const toSign: { name: string; href: string }[] = [];
  for (const r of signers.filter((x) => ['Sent', 'Partly Signed'].includes(str(x.data.status)))) {
    const mine = (await rawRecords(orgId, 'Signer', eqData('signRequest', r.id), 20)).find((s) => s.data.status === 'Pending' && [str(me.data.workEmail).toLowerCase(), str(me.data.personalEmail).toLowerCase()].includes(str(s.data.email).toLowerCase()));
    if (mine) toSign.push({ name: r.name, href: `${origin}/hr/sign/${hrToken('sign', mine.id)}` });
  }
  const mySelf = myAppraisals.filter((a) => a.data.status === 'Self Review' || a.data.status === 'Manager Review');
  const done = myAppraisals.filter((a) => a.data.status === 'Completed').sort((a, b) => b.name.localeCompare(a.name));
  const paid = slips.filter((s) => ['Approved', 'Paid'].includes(str(s.data.status))).sort((a, b) => b.name.localeCompare(a.name)).slice(0, 12);
  const editing = cu.org.settings?.hr?.employeeEditing === true;

  return (
    <div className="space-y-4">
      <Head title={`Hello, ${me.name.split(' ')[0]}`} text={`${str(me.data.designation)}${me.data.department ? ` · ${(await rawRecord(orgId, 'Department', me.data.department))?.name ?? ''}` : ''}`} action={<ClockButton appHref={appHref} checkedIn={Boolean(open)} since={open ? time(str(open.data.checkIn), tz) : undefined} />} />

      <Section
        title="My time off"
        action={
          <span className="flex flex-wrap gap-2">
            <MiniForm primary action={requestTimeOff.bind(null, appHref, '')} fields={await timeOffFields(orgId)} label="Request time off" submit="Request" busy="Requesting…" />
            {requestable.length > 0 && (
              <MiniForm
                action={requestAllocation.bind(null, appHref)}
                fields={[
                  { name: 'leaveType', label: 'Type', type: 'select', options: requestable.map((t) => ({ value: t.id, label: t.name })) },
                  { name: 'days', label: 'Days', type: 'number', required: true },
                  { name: 'reason', label: 'Why?', type: 'textarea' },
                ]}
                label="Ask for more days"
                submit="Ask HR"
                busy="Sending…"
              />
            )}
          </span>
        }
      >
        {bal.length ? (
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
                      left of {b.allocated} · {b.taken} taken · {b.planned} planned{b.pending ? ` · ${b.pending} pending` : ''}
                      {b.expires ? ` · until ${formatDateIN(b.expires)}` : ''}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-muted">
                    {b.taken} taken · {b.planned} planned
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <Empty text="No time off allocated yet." />
        )}
        {myLeave.length > 0 && (
          <table className="w-full border-t border-line text-sm">
            <tbody className="divide-y divide-line">
              {myLeave
                .sort((a, b) => str(b.data.fromDate).localeCompare(str(a.data.fromDate)))
                .slice(0, 8)
                .map((r) => (
                  <tr key={r.id}>
                    <td className={TD}>{types.find((t) => t.id === r.data.leaveType)?.name ?? ''}</td>
                    <td className={TD}>
                      {formatDateIN(r.data.fromDate)}
                      {str(r.data.toDate) && r.data.toDate !== r.data.fromDate ? ` – ${formatDateIN(r.data.toDate)}` : ''}
                    </td>
                    <td className={TDR}>{num(r.data.durationDays) || ''}</td>
                    <td className={TD}>
                      <span className={r.data.status === 'Approved' ? 'text-emerald-700' : r.data.status === 'Rejected' ? 'text-red-700' : 'text-muted'}>{str(r.data.status)}</span>
                      {r.data.status === 'Submitted' && str(r.data.approvalStage) && <span className="text-xs text-muted"> · with {str(r.data.approvalStage) === 'HR' ? 'HR' : 'manager'}</span>}
                    </td>
                    <td className={`${TD} text-right`}>{['Submitted', 'Approved'].includes(str(r.data.status)) && str(r.data.fromDate) > today && <ConfirmActionButton action={decideLeave.bind(null, appHref, r.id, 'cancel', undefined)} label="Cancel" busy="Cancelling…" confirm={r.data.status === 'Approved' ? 'Cancel this approved time off?' : 'Cancel this time off request?'} />}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </Section>

      {approvals}
      {reviews}

      {mySelf.length > 0 && (
        <Section title="Your appraisal" hint="Answer your self-assessment, then send it to your manager">
          {mySelf.map((a) => (
            <div key={a.id} className="border-b border-line last:border-0">
              <p className="px-5 pt-3 text-sm">
                {str(a.data.reviewPeriod)} · <span className="text-muted">{str(a.data.status)}</span>
                {str(a.data.meetingAt) && <span className="text-muted"> · review meeting {when(str(a.data.meetingAt), tz)}</span>}
              </p>
              {a.data.status === 'Self Review' ? (
                <AppraisalAnswers appHref={appHref} id={a.id} role="self" initial={{ employeeAnswers: str(a.data.employeeAnswers), feedbackOnManager: str(a.data.feedbackOnManager), managerAnswers: '', privateNotes: '', selfRating: num(a.data.selfRating), managerRating: 0, status: str(a.data.status) }} />
              ) : (
                <p className="px-5 pb-3 text-sm text-muted">With your manager now.</p>
              )}
            </div>
          ))}
        </Section>
      )}
      {done.length > 0 && (
        <Section title="Past appraisals">
          <div className="divide-y divide-line">
            {done.slice(0, 5).map((a) => (
              <details key={a.id} className="px-5 py-2 text-sm">
                <summary className="cursor-pointer">
                  {str(a.data.reviewPeriod)} · {str(a.data.finalRating) || (num(a.data.managerRating) ? `${num(a.data.managerRating)}/5` : 'Completed')}
                </summary>
                <p className="mt-2 whitespace-pre-line text-xs">{str(a.data.managerAnswers) || str(a.data.managerFeedback) || 'No written assessment.'}</p>
              </details>
            ))}
          </div>
        </Section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="My shifts" hint="Offer a shift you can’t do; colleagues with the same role can take it">
          {myShifts.length + openSwaps.length + openShifts.length ? (
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {myShifts.slice(0, 10).map((s) => (
                  <tr key={s.id}>
                    <td className={TD}>{when(str(s.data.startAt), tz)}</td>
                    <td className={TD}>{str(s.data.role)}</td>
                    <td className={`${TD} text-xs text-muted`}>{str(s.data.status)}</td>
                    <td className={`${TD} text-right`}>
                      {s.data.status !== 'Swap Requested' && (
                        <span className="inline-flex gap-1">
                          <ActionButton action={offerShiftSwap.bind(null, appHref, s.id)} label="Offer" busy="Offering…" title="Offer it to a colleague; it stays yours until someone takes it" />
                          <ActionButton action={giveUpShiftAction.bind(null, s.id, undefined)} label="Give up" busy="Giving up…" title="Makes it an open shift and tells your manager" />
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {openSwaps.slice(0, 10).map((s) => (
                  <tr key={s.id} className="bg-amber-50/50">
                    <td className={TD}>{when(str(s.data.startAt), tz)}</td>
                    <td className={TD}>{str(s.data.role)}</td>
                    <td className={`${TD} text-xs text-muted`}>Offered by {all.find((e) => e.id === s.data.employee)?.name ?? 'a colleague'}</td>
                    <td className={`${TD} text-right`}>
                      <ActionButton primary action={takeShift.bind(null, appHref, s.id)} label="Take" busy="Taking…" />
                    </td>
                  </tr>
                ))}
                {openShifts.slice(0, 10).map((s) => (
                  <tr key={s.id} className="bg-violet-50/50">
                    <td className={TD}>{when(str(s.data.startAt), tz)}</td>
                    <td className={TD}>{str(s.data.role)}</td>
                    <td className={`${TD} text-xs text-muted`}>Open shift</td>
                    <td className={`${TD} text-right`}>
                      <ActionButton primary action={takeOpenShiftAction.bind(null, s.id)} label="Take" busy="Taking…" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No shifts planned." />
          )}
        </Section>
        <Section title="Goals and training">
          {goals.length + courses.length ? (
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {goals
                  .filter((g) => !['Done', 'Dropped'].includes(str(g.data.status)))
                  .map((g) => (
                    <tr key={g.id}>
                      <td className={TD}>{g.name}</td>
                      <td className={`${TD} text-xs ${str(g.data.deadline) && str(g.data.deadline) < today ? 'text-red-700' : 'text-muted'}`}>{str(g.data.deadline) ? formatDateIN(g.data.deadline) : ''}</td>
                      <td className={`${TD} w-32`}>
                        <Bar pct={num(g.data.progress)} />
                      </td>
                    </tr>
                  ))}
                {courses.map((c) => (
                  <tr key={c.id}>
                    <td className={TD}>
                      <Link className="text-el hover:underline" href={`${appHref}/CourseEnrolment/${c.id}`}>
                        {c.name}
                      </Link>
                    </td>
                    <td className={`${TD} text-xs text-muted`}>{str(c.data.status)}</td>
                    <td className={`${TD} w-32`}>
                      <Bar pct={num(c.data.progress)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No goals or courses yet." />
          )}
        </Section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="My payslips">
          {paid.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>Payslip</th>
                  <th className={TH}>Status</th>
                  <th className={THR} />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {paid.map((p) => (
                  <tr key={p.id}>
                    <td className={TD}>{p.name}</td>
                    <td className={`${TD} text-xs text-muted`}>
                      {str(p.data.status)}
                      {str(p.data.paidOn) ? ` ${formatDateIN(p.data.paidOn)}` : ''}
                    </td>
                    <td className={`${TD} text-right`}>
                      <a className="inline-flex items-center gap-1 text-el hover:underline" href={`/print/payslip/${p.id}`} target="_blank">
                        <FileDown className="h-3.5 w-3.5" /> PDF
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No payslips yet." />
          )}
        </Section>
        <Section title="Documents to sign">
          {toSign.length ? (
            <ul className="divide-y divide-line text-sm">
              {toSign.map((d) => (
                <li key={d.href} className="flex items-center justify-between px-5 py-2">
                  {d.name}
                  <a className="btn-primary" href={d.href} target="_blank" rel="noreferrer">
                    <ExternalLink className="h-4 w-4" /> Sign
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <Empty text="Nothing to sign." />
          )}
        </Section>
      </div>

      {editing && (
        <Section title="My details" hint="Kept by HR; you can change these yourself">
          <MyProfileForm
            appHref={appHref}
            initial={Object.fromEntries(['mobile', 'personalEmail', 'addressStreet', 'addressCity', 'addressState', 'addressPincode', 'emergencyContact', 'emergencyPhone', 'bloodGroup', 'pan', 'uan', 'ifsc'].map((k) => [k, str(me.data[k])]))}
          />
        </Section>
      )}
      {isId(me.id) && (
        <p className="text-sm">
          <Link className="text-el hover:underline" href={`${appHref}/Employee/${me.id}`}>
            My employee record
          </Link>
          {team.length > 0 && (
            <>
              {' · '}
              <Link className="text-el hover:underline" href={`${appHref}/timeoff?view=team`}>
                My team’s time off
              </Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}
