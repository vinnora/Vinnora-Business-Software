import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { sql } from 'drizzle-orm';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { isId, num, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { employeeOfUser } from '@/lib/hr/common';
import { decideWeekAction, saveServiceSettings, stopTimerAction, submitWeekAction } from '@/lib/service/actions';
import { addDays, isDay, mondayOf, tsSettings } from '@/lib/service/common';
import { expectedHours, hoursByPerson, runningTimer, scheduleOf, weekGrid } from '@/lib/service/timesheets';
import { holidaysIn, today } from '@/lib/service/views';
import { ActionButton } from '@/components/sales/sales-buttons';
import { MiniForm } from '@/components/manufacturing/mfg-controls';
import { WeekGrid } from '@/components/service/service-ui';
import { Bar, Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Timesheets' };

const VIEWS = [
  ['week', 'My week'],
  ['team', 'To approve'],
  ['analysis', 'Analysis'],
  ['leaderboard', 'Billing leaderboard'],
  ['settings', 'Settings'],
] as const;

export default function TimesheetsPage(props: PageProps<'/app/[app]/timesheets'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Timesheets {...props} />
    </Suspense>
  );
}

type CUser = Awaited<ReturnType<typeof requireUser>>;
const r1 = (n: number) => Math.round(n * 10) / 10;
const WEEKDAYS = ['Off', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

async function Timesheets({ params, searchParams }: PageProps<'/app/[app]/timesheets'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Timesheet').read) notFound();
  const appHref = `/app/${app}`;
  const base = `${appHref}/timesheets`;
  const isAdmin = hasSystemPermission(cu, 'customizeApplication');
  const views = VIEWS.filter(([k]) => k !== 'settings' || isAdmin);
  const view = views.find(([k]) => k === one(sp.view))?.[0] ?? 'week';
  const monday = mondayOf(isDay(one(sp.week)) ? one(sp.week) : today());
  const timer = await runningTimer(cu.org.id, cu.user.id);
  return (
    <div className="space-y-5">
      <Head
        title="Timesheets"
        text="Hours on projects, tasks and tickets: fill in your week, submit it, approve your team's, and see who bills what."
        action={
          timer ? (
            <ActionButton action={stopTimerAction.bind(null, undefined)} label={`Stop timer (${str(timer.data.description) || timer.name})`} busy="Stopping…" primary />
          ) : undefined
        }
      />
      <Tabs base={base} views={views} current={view} label="Timesheet views" />
      {view === 'week' && <Week cu={cu} appHref={appHref} base={base} monday={monday} empParam={one(sp.emp)} />}
      {view === 'team' && <Team cu={cu} appHref={appHref} base={base} monday={monday} />}
      {view === 'analysis' && <Analysis cu={cu} base={base} days={Math.min(366, Math.max(7, num(one(sp.days)) || 30))} />}
      {view === 'leaderboard' && <Leaderboard cu={cu} />}
      {view === 'settings' && isAdmin && <Settings cu={cu} />}
    </div>
  );
}

function WeekNav({ base, monday, extra = '' }: { base: string; monday: string; extra?: string }) {
  return (
    <div className="flex gap-2 text-sm">
      <Link href={`${base}&week=${addDays(monday, -7)}${extra}`} className="btn-secondary !py-1">
        ‹ Week before
      </Link>
      <Link href={`${base}${extra}`} className="btn-secondary !py-1">
        This week
      </Link>
      <Link href={`${base}&week=${addDays(monday, 7)}${extra}`} className="btn-secondary !py-1">
        Next ›
      </Link>
    </div>
  );
}

async function Week({ cu, appHref, base, monday, empParam }: { cu: CUser; appHref: string; base: string; monday: string; empParam: string }) {
  const orgId = cu.org.id;
  const me = await employeeOfUser(orgId, cu.user.id);
  const canAll = hasSystemPermission(cu, 'viewAllData') || objectAccess(cu, 'Timesheet').viewAll;
  const emps = canAll ? (await rawRecords(orgId, 'Employee', undefined, 5000)).filter((e) => !['Resigned', 'Terminated'].includes(str(e.data.status))) : [];
  const emp: RawRecord | null | undefined = isId(empParam) && canAll ? emps.find((e) => e.id === empParam) : me;
  if (!emp) return <Empty text="You need an employee record in the People app to keep a timesheet." />;
  const [grid, schedule, holidays, leave, projects, myTasks] = await Promise.all([
    weekGrid(orgId, emp.id, monday),
    scheduleOf(orgId, emp),
    holidaysIn(orgId, monday, addDays(monday, 6)),
    rawRecords(orgId, 'LeaveRequest', sql`${records.data}->>'employee' = ${emp.id} and ${records.data}->>'status' = 'Approved' and ${records.data}->>'fromDate' <= ${addDays(monday, 6)} and ${records.data}->>'toDate' >= ${monday}`, 50),
    rawRecords(orgId, 'Project', sql`coalesce(${records.data}->>'status', '') not in ('Completed', 'Cancelled')`, 1000),
    isId(emp.data.user) ? rawRecords(orgId, 'ProjectTask', sql`${records.data}->>'assignedTo' = ${str(emp.data.user)} and coalesce(${records.data}->>'status', '') <> 'Done'`, 500) : Promise.resolve([] as RawRecord[]),
  ]);
  const away = (day: string) => leave.some((l) => str(l.data.fromDate) <= day && str(l.data.toDate) >= day);
  const days = grid.days.map((d) => ({ day: d, label: `${new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })}${holidays.has(d) ? ' (holiday)' : away(d) ? ' (leave)' : ''}` }));
  const expected = grid.days.map((d) => (holidays.has(d) || away(d) ? 0 : expectedHours(schedule, d)));
  const projName = new Map(projects.map((p) => [p.id, p.name]));
  const lines = grid.rows.map((r) => ({
    key: r.key,
    label: r.task?.name ?? r.ticket?.name ?? r.project?.name ?? 'Other work',
    sub: r.task || r.ticket ? r.project?.name : undefined,
    href: r.task ? `${appHref}/ProjectTask/${r.task.id}` : r.ticket ? `${appHref}/Ticket/${r.ticket.id}` : r.project ? `${appHref}/projects/${r.project.id}` : undefined,
    cells: r.days.map((c) => ({ hours: c.hours, locked: c.locked })),
    allocated: r.task?.allocated ?? 0,
    logged: r.task?.logged ?? 0,
  }));
  const options = [...myTasks.map((t) => ({ key: `${str(t.data.project)}|${t.id}|`, label: `${projName.get(str(t.data.project)) ?? 'Project'} › ${t.name}` })), ...projects.map((p) => ({ key: `${p.id}||`, label: p.name }))];
  const total = grid.rows.reduce((a, r) => a + r.total, 0);
  const exp = expected.reduce((a, b) => a + b, 0);
  const statuses = [...grid.statuses];
  const isMine = emp.id === me?.id;
  const canEdit = objectAccess(cu, 'Timesheet').edit && (isMine || canAll);
  const extra = isId(empParam) ? `&emp=${empParam}` : '';
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Tile label="This week" value={`${r1(total)} h`} hint={`of ${exp} h expected`} warn={total > exp} />
        <Tile label="Overtime" value={`${r1(Math.max(0, total - exp))} h`} />
        <Tile label="Status" value={statuses.join(', ') || 'Nothing yet'} />
        <Tile label="Leave / holidays" value={days.filter((d, i) => !expected[i] && /\(/.test(d.label)).length} hint="days this week" />
      </div>
      <Section
        title={`${emp.name}: week of ${monday}`}
        hint="Type hours as 1.5 or 1:30 and press Enter. Amber totals are overtime. Locked cells are submitted or approved."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {canAll && (
              <form className="flex gap-1" action={`${base}`}>
                <input type="hidden" name="view" value="week" />
                <input type="hidden" name="week" value={monday} />
                <select name="emp" defaultValue={emp.id} className="field-input !py-1 text-sm" aria-label="Employee">
                  {emps.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
                <button className="btn-secondary !py-1">Show</button>
              </form>
            )}
            <WeekNav base={`${base}?view=week`} monday={monday} extra={extra} />
            {canEdit && (statuses.includes('Draft') || statuses.includes('Rejected')) && <ActionButton action={submitWeekAction.bind(null, emp.id, monday)} label="Submit week" busy="Submitting…" primary />}
          </div>
        }
      >
        <WeekGrid key={`${emp.id}-${monday}-${grid.sheets.length}-${total}`} employeeId={emp.id} days={days} lines={lines} expected={expected} canEdit={canEdit} options={options} />
      </Section>
    </div>
  );
}

async function Team({ cu, appHref, base, monday }: { cu: CUser; appHref: string; base: string; monday: string }) {
  const orgId = cu.org.id;
  const all = hasSystemPermission(cu, 'viewAllData') || hasSystemPermission(cu, 'modifyAllData');
  const sheets = (await rawRecords(orgId, 'Timesheet', sql`${records.data}->>'workDate' between ${monday} and ${addDays(monday, 6)} and ${records.data}->>'status' = 'Submitted'`, 20000)).filter((s) => all || s.data.approver === cu.user.id);
  const emps = await rawRecords(orgId, 'Employee', undefined, 5000);
  const by = new Map<string, RawRecord[]>();
  for (const s of sheets) by.set(str(s.data.employee), [...(by.get(str(s.data.employee)) ?? []), s]);
  const projects = new Map((await rawRecords(orgId, 'Project', undefined, 5000)).map((p) => [p.id, p.name]));
  return (
    <Section
      title={`Submitted for the week of ${monday}`}
      hint={all ? 'Everyone’s submitted hours.' : 'Hours of the people you approve.'}
      action={
        <div className="flex flex-wrap gap-2">
          <WeekNav base={`${base}?view=team`} monday={monday} />
          {by.size > 1 && <ActionButton action={decideWeekAction.bind(null, [...by.keys()], monday, true)} label="Approve all" busy="Approving…" primary />}
        </div>
      }
    >
      {by.size ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Employee</th>
              <th className={TH}>Projects</th>
              <th className={THR}>Hours</th>
              <th className={THR}>Billable</th>
              <th className={TH} />
            </tr>
          </thead>
          <tbody>
            {[...by.entries()].map(([e, list]) => (
              <tr key={e} className="border-t border-line">
                <td className={TD}>
                  <Link className="text-el hover:underline" href={`${base}?view=week&week=${monday}&emp=${e}`}>
                    {emps.find((x) => x.id === e)?.name ?? 'Someone'}
                  </Link>
                </td>
                <td className={`${TD} text-xs text-muted`}>{[...new Set(list.map((s) => projects.get(str(s.data.project)) ?? 'Other'))].join(', ')}</td>
                <td className={TDR}>{r1(list.reduce((a, s) => a + num(s.data.hours), 0))}</td>
                <td className={TDR}>{r1(list.filter((s) => s.data.billable !== false).reduce((a, s) => a + num(s.data.hours), 0))}</td>
                <td className={`${TD} text-right`}>
                  <span className="inline-flex gap-2">
                    <ActionButton action={decideWeekAction.bind(null, [e], monday, true)} label="Approve" busy="Approving…" primary />
                    <ActionButton action={decideWeekAction.bind(null, [e], monday, false)} label="Send back" busy="Sending back…" />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty text="Nothing waiting for approval this week." />
      )}
      <p className="px-5 py-2 text-xs text-muted">
        All entries:{' '}
        <Link href={`${appHref}/Timesheet`} className="text-el hover:underline">
          Timesheet list (filters, grouping, export)
        </Link>
      </p>
    </Section>
  );
}

async function Analysis({ cu, base, days }: { cu: CUser; base: string; days: number }) {
  const orgId = cu.org.id;
  const to = today();
  const from = addDays(to, -(days - 1));
  const [people, sheets, projects] = await Promise.all([hoursByPerson(orgId, from, to, cu.org.timezone || undefined), rawRecords(orgId, 'Timesheet', sql`${records.data}->>'workDate' between ${from} and ${to}`, 100000), rawRecords(orgId, 'Project', undefined, 5000)]);
  const byProject = new Map<string, RawRecord[]>();
  for (const s of sheets) byProject.set(str(s.data.project), [...(byProject.get(str(s.data.project)) ?? []), s]);
  const projName = new Map(projects.map((p) => [p.id, p.name]));
  const sum = (l: RawRecord[], f: (s: RawRecord) => boolean = () => true) => r1(l.filter(f).reduce((a, s) => a + num(s.data.hours), 0));
  const total = sum(sheets);
  return (
    <div className="space-y-5">
      <div className="flex gap-1 text-xs">
        {[7, 30, 90, 365].map((d) => (
          <Link key={d} href={`${base}?view=analysis&days=${d}`} className={`rounded-full border px-2 py-0.5 ${days === d ? 'border-el text-el' : 'border-line'}`}>
            {d} days
          </Link>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Tile label="Hours logged" value={total} />
        <Tile label="Billable" value={sum(sheets, (s) => s.data.billable !== false)} hint={total ? `${Math.round((sum(sheets, (s) => s.data.billable !== false) / total) * 100)}%` : undefined} />
        <Tile label="Waiting for approval" value={sum(sheets, (s) => str(s.data.status) === 'Submitted')} />
        <Tile label="Invoiced" value={sum(sheets, (s) => str(s.data.status) === 'Invoiced')} />
      </div>
      <Section title="Timesheets, planning and attendance" hint={`Per person, ${from} to ${to}: hours expected by work schedule, planned in shifts, attended (check-in to check-out) and logged.`}>
        {people.length ? (
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Employee</th>
                <th className={THR}>Expected</th>
                <th className={THR}>Planned</th>
                <th className={THR}>Attended</th>
                <th className={THR}>Logged</th>
                <th className={THR}>Billable</th>
                <th className={THR}>Logged vs attended</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.employee.id} className="border-t border-line">
                  <td className={TD}>{p.employee.name}</td>
                  <td className={TDR}>{p.expected}</td>
                  <td className={TDR}>{p.planned || ''}</td>
                  <td className={TDR}>{p.attended || ''}</td>
                  <td className={`${TDR} ${p.logged > p.expected ? 'text-amber-700' : ''}`}>{p.logged}</td>
                  <td className={TDR}>{p.billable}</td>
                  <td className={`${TDR} ${p.attended && Math.abs(p.logged - p.attended) > p.attended * 0.15 ? 'text-red-700' : ''}`}>{p.attended ? `${r1(p.logged - p.attended)} h` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty text="No hours in this period." />
        )}
      </Section>
      <Section title="By project">
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Project</th>
              <th className={THR}>Hours</th>
              <th className={THR}>Billable</th>
              <th className={THR}>Approved</th>
              <th className={THR}>Invoiced</th>
            </tr>
          </thead>
          <tbody>
            {[...byProject.entries()]
              .sort((a, b) => sum(b[1]) - sum(a[1]))
              .map(([k, l]) => (
                <tr key={k || 'none'} className="border-t border-line">
                  <td className={TD}>{projName.get(k) ?? 'No project'}</td>
                  <td className={TDR}>{sum(l)}</td>
                  <td className={TDR}>{sum(l, (s) => s.data.billable !== false)}</td>
                  <td className={TDR}>{sum(l, (s) => str(s.data.status) === 'Approved')}</td>
                  <td className={TDR}>{sum(l, (s) => str(s.data.status) === 'Invoiced')}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </Section>
    </div>
  );
}

async function Leaderboard({ cu }: { cu: CUser }) {
  const to = today();
  const from = `${to.slice(0, 7)}-01`;
  const target = tsSettings(cu.org.settings).billingTarget ?? 80;
  const people = (await hoursByPerson(cu.org.id, from, to, cu.org.timezone || undefined)).map((p) => ({ ...p, rate: p.expected ? Math.round((p.billable / p.expected) * 100) : 0 })).sort((a, b) => b.rate - a.rate);
  return (
    <Section title={`Billing rate this month (target ${target}%)`} hint="Billable hours as a share of the hours each person is expected to work. Set the target in Settings.">
      {people.length ? (
        <ol className="divide-y divide-line">
          {people.map((p, i) => (
            <li key={p.employee.id} className="flex items-center gap-3 px-5 py-2 text-sm">
              <span className="w-6 text-right font-semibold text-muted">{i + 1}</span>
              <span className="w-48 truncate">
                {i === 0 && p.rate >= target ? '🏆 ' : ''}
                {p.employee.name}
              </span>
              <div className="flex-1">
                <Bar pct={p.rate} colour={p.rate >= target ? '#059669' : p.rate >= target * 0.75 ? '#d97706' : '#dc2626'} />
              </div>
              <span className="w-28 text-right tabular-nums">
                {p.rate}% <span className="text-xs text-muted">({p.billable} h)</span>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <Empty text="No hours logged this month yet." />
      )}
    </Section>
  );
}

function Settings({ cu }: { cu: CUser }) {
  const s = tsSettings(cu.org.settings);
  const yn = (b?: boolean) => (b ? 'yes' : '');
  return (
    <Section title="Timesheet settings" hint="How time is typed and rounded, when entries lock, reminders, and the billing target.">
      <dl className="grid gap-x-6 gap-y-2 p-5 text-sm sm:grid-cols-2">
        <dt className="text-muted">Entered in</dt>
        <dd>{s.unit === 'days' ? 'Days' : 'Hours'}</dd>
        <dt className="text-muted">Rounding</dt>
        <dd>{s.roundMinutes ? `${s.roundMinutes} minutes, ${s.roundUp ? 'always up' : 'to the nearest'}` : 'None'}</dd>
        <dt className="text-muted">Locked before</dt>
        <dd>{s.lockBefore || 'Not locked'}</dd>
        <dt className="text-muted">Approved entries</dt>
        <dd>{s.lockApproved ? 'Can’t be changed' : 'Approvers can still change them'}</dd>
        <dt className="text-muted">Reminders</dt>
        <dd>
          Employees: {WEEKDAYS[s.remindDay ?? 0]}. Approvers: {WEEKDAYS[s.remindApproversDay ?? 0]}.
        </dd>
        <dt className="text-muted">Timer starts at check-in</dt>
        <dd>{s.startOnCheckIn ? 'Yes' : 'No'}</dd>
        <dt className="text-muted">Billing target</dt>
        <dd>{s.billingTarget ?? 80}%</dd>
      </dl>
      <div className="px-5 pb-5">
        <MiniForm
          action={saveServiceSettings}
          label="Change settings"
          submit="Save"
          busy="Saving…"
          primary
          fields={[
            { name: 'unit', label: 'Enter time in', type: 'select', defaultValue: s.unit ?? 'hours', options: [{ value: 'hours', label: 'Hours' }, { value: 'days', label: 'Days' }] },
            { name: 'roundMinutes', label: 'Round to (minutes)', type: 'select', defaultValue: String(s.roundMinutes ?? 0), options: ['0', '5', '6', '10', '15', '30', '60'].map((v) => ({ value: v, label: v === '0' ? 'No rounding' : `${v} minutes` })) },
            { name: 'roundUp', label: 'Always round up', type: 'check', defaultValue: yn(s.roundUp) },
            { name: 'lockBefore', label: 'Lock entries before', type: 'date', defaultValue: s.lockBefore ?? '' },
            { name: 'lockApproved', label: 'Approved entries can’t be changed', type: 'check', defaultValue: yn(s.lockApproved) },
            { name: 'remindDay', label: 'Remind employees on', type: 'select', defaultValue: String(s.remindDay ?? 0), options: WEEKDAYS.map((d, i) => ({ value: String(i), label: i ? d : 'Never' })) },
            { name: 'remindApproversDay', label: 'Remind approvers on', type: 'select', defaultValue: String(s.remindApproversDay ?? 0), options: WEEKDAYS.map((d, i) => ({ value: String(i), label: i ? d : 'Never' })) },
            { name: 'billingTarget', label: 'Billing target (%)', type: 'number', defaultValue: String(s.billingTarget ?? 80) },
            { name: 'startOnCheckIn', label: 'Start the timer at check-in', type: 'check', defaultValue: yn(s.startOnCheckIn) },
          ]}
        />
      </div>
    </Section>
  );
}
