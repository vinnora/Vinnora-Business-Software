import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { isId, num, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import { addDays } from '@/lib/inventory/stock';
import { siteOrigin } from '@/lib/crm/share-link';
import { employees, isCurrent, isHr, monthLabel, orgToken } from '@/lib/hr/common';
import { orgTree, whereToday, type OrgNode } from '@/lib/hr/people';
import { recruitmentStats } from '@/lib/hr/recruit';
import { skillsEvaluation } from '@/lib/hr/appraisal';
import { fleetCosts } from '@/lib/hr/fleet';
import { peopleTrends } from '@/lib/hr/reports';
import { todayIn } from '@/lib/hr/attendance';
import { Bar, Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'People' };

const VIEWS = [
  ['overview', 'Overview'],
  ['org', 'Organisation chart'],
  ['recruitment', 'Recruitment'],
  ['appraisals', 'Appraisals'],
  ['skills', 'Skills'],
  ['trends', 'Trends'],
  ['fleet', 'Fleet'],
] as const;

export default function PeoplePage(props: PageProps<'/app/[app]/hr'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <People {...props} />
    </Suspense>
  );
}

const PLACE_STYLE: Record<string, string> = { Office: 'bg-el-tint', Home: 'bg-cyan-50', 'Other Location': 'bg-amber-50', 'Time Off': 'bg-violet-50', 'Not Working': 'bg-gray-100 text-muted' };

function Tree({ nodes, appHref, depth = 0 }: { nodes: OrgNode[]; appHref: string; depth?: number }) {
  return (
    <ul className={depth ? 'ml-5 border-l border-line pl-3' : ''}>
      {nodes.map((n) => (
        <li key={n.e.id} className="py-1">
          <Link className="text-el hover:underline" href={`${appHref}/Employee/${n.e.id}`}>
            {n.e.name}
          </Link>{' '}
          <span className="text-xs text-muted">{str(n.e.data.designation)}</span>
          {n.children.length > 0 && <Tree nodes={n.children} appHref={appHref} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  );
}

async function People({ params, searchParams }: PageProps<'/app/[app]/hr'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Employee').read) notFound();
  const orgId = cu.org.id;
  const appHref = `/app/${app}`;
  const tz = cu.org.timezone || 'Asia/Kolkata';
  const base = `${appHref}/hr`;
  const hr = isHr(cu);
  const views = VIEWS.filter(([k]) => (k === 'trends' || k === 'appraisals' ? hr : k === 'recruitment' ? objectAccess(cu, 'Applicant').read : k === 'fleet' ? objectAccess(cu, 'Vehicle').read : true));
  const view = views.find(([k]) => k === one(sp.view))?.[0] ?? 'overview';
  const today = todayIn(cu);
  const all = await employees(orgId);
  const deps = new Map((await rawRecords(orgId, 'Department', undefined, 500)).map((d) => [d.id, d]));
  const empName = (id: unknown) => all.find((e) => e.id === id)?.name ?? '';
  let body: React.ReactNode = null;

  if (view === 'overview') {
    const current = all.filter((e) => isCurrent(e, today));
    const where = await whereToday(orgId, today);
    const counts = new Map<string, number>();
    for (const w of where) counts.set(w.place, (counts.get(w.place) ?? 0) + 1);
    const joining = all.filter((e) => str(e.data.dateOfJoining) > today && str(e.data.dateOfJoining) <= addDays(today, 30));
    const leaving = all.filter((e) => str(e.data.lastWorkingDay) >= today && str(e.data.lastWorkingDay) <= addDays(today, 30));
    const probation = current.filter((e) => e.data.status === 'On Probation' && str(e.data.confirmationDate) && str(e.data.confirmationDate) <= addDays(today, 30));
    const md = (d: string) => d.slice(5);
    const soon = (d: string) => {
      const m = md(d);
      const a = md(today);
      const b = md(addDays(today, 14));
      return a <= b ? m >= a && m <= b : m >= a || m <= b;
    };
    const birthdays = current.filter((e) => str(e.data.dateOfBirth) && soon(str(e.data.dateOfBirth)));
    const anniversaries = current.filter((e) => str(e.data.dateOfJoining) && str(e.data.dateOfJoining) < today.slice(0, 4) && soon(str(e.data.dateOfJoining)));
    const onboarding = (await rawRecords(orgId, 'FollowUp', undefined, 20000)).filter((f) => f.data.relatedObject === 'Employee' && f.data.status === 'Open');
    body = (
      <>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Tile label="Employees" value={current.length} href={`${appHref}/Employee`} />
          {['Office', 'Home', 'Other Location', 'Time Off'].map((p) => (
            <Tile key={p} label={p === 'Other Location' ? 'Elsewhere today' : p === 'Time Off' ? 'Off today' : `${p} today`} value={counts.get(p) ?? 0} />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Section title="Where everyone is today" hint="From check-ins, time off and each person’s planned week">
            <div className="flex flex-wrap gap-1.5 p-4">
              {where.map((w) => (
                <Link key={w.e.id} href={`${appHref}/Employee/${w.e.id}`} className={`rounded-full px-2.5 py-1 text-xs ${PLACE_STYLE[w.place] ?? 'bg-gray-100'}`} title={`${w.place}${w.in ? ' · checked in' : ''}`}>
                  {w.in && <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-emerald-600 align-middle" />}
                  {w.e.name}
                </Link>
              ))}
              {!where.length && <span className="text-sm text-muted">No employees yet.</span>}
            </div>
          </Section>
          <Section title="Next 30 days">
            <ul className="divide-y divide-line text-sm">
              {joining.map((e) => (
                <li key={`j${e.id}`} className="px-5 py-2">
                  Joining: {e.name} on {formatDateIN(e.data.dateOfJoining)}
                </li>
              ))}
              {leaving.map((e) => (
                <li key={`l${e.id}`} className="px-5 py-2">
                  Leaving: {e.name} on {formatDateIN(e.data.lastWorkingDay)}
                </li>
              ))}
              {probation.map((e) => (
                <li key={`p${e.id}`} className="px-5 py-2">
                  Probation ends: {e.name} on {formatDateIN(e.data.confirmationDate)}
                </li>
              ))}
              {birthdays.map((e) => (
                <li key={`b${e.id}`} className="px-5 py-2">
                  Birthday: {e.name}, {formatDateIN(`${today.slice(0, 4)}-${md(str(e.data.dateOfBirth))}`)}
                </li>
              ))}
              {anniversaries.map((e) => (
                <li key={`a${e.id}`} className="px-5 py-2">
                  Work anniversary: {e.name}, {Number(today.slice(0, 4)) - Number(str(e.data.dateOfJoining).slice(0, 4))} year(s)
                </li>
              ))}
              {!joining.length && !leaving.length && !probation.length && !birthdays.length && !anniversaries.length && <li className="px-5 py-3 text-muted">Nothing coming up.</li>}
            </ul>
          </Section>
        </div>
        <Section title="Onboarding and offboarding activities" hint="Open to-dos from launched plans">
          {onboarding.length ? (
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {onboarding
                  .sort((a, b) => str(a.data.dueDate).localeCompare(str(b.data.dueDate)))
                  .slice(0, 30)
                  .map((f) => (
                    <tr key={f.id}>
                      <td className={TD}>
                        <Link className="text-el hover:underline" href={`${appHref}/FollowUp/${f.id}`}>
                          {f.name}
                        </Link>
                      </td>
                      <td className={`${TD} text-xs ${str(f.data.dueDate) < today ? 'text-red-700' : 'text-muted'}`}>{str(f.data.dueDate) ? formatDateIN(f.data.dueDate) : ''}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No open activities." />
          )}
        </Section>
      </>
    );
  } else if (view === 'org') {
    const tree = orgTree(all);
    const byDep = new Map<string, RawRecord[]>();
    for (const e of all.filter((x) => isCurrent(x, today))) byDep.set(str(e.data.department), [...(byDep.get(str(e.data.department)) ?? []), e]);
    const depTree = (parent: string, depth: number): React.ReactNode => (
      <ul className={depth ? 'ml-5 border-l border-line pl-3' : ''}>
        {[...deps.values()]
          .filter((d) => str(d.data.parentDepartment) === parent || (!parent && isId(d.data.parentDepartment) && !deps.has(str(d.data.parentDepartment))))
          .map((d) => (
            <li key={d.id} className="py-1">
              <Link className="font-medium text-el hover:underline" href={`${appHref}/Department/${d.id}`}>
                {d.name}
              </Link>{' '}
              <span className="text-xs text-muted">
                {byDep.get(d.id)?.length ?? 0} people{isId(d.data.head) ? ` · head ${empName(d.data.head)}` : ''}
              </span>
              {depth < 8 && depTree(d.id, depth + 1)}
            </li>
          ))}
      </ul>
    );
    body = (
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Reporting lines">
          <div className="p-4 text-sm">{tree.length ? <Tree nodes={tree} appHref={appHref} /> : <span className="text-muted">No employees yet.</span>}</div>
        </Section>
        <Section title="Departments" hint="Each department under its parent">
          <div className="p-4 text-sm">{deps.size ? depTree('', 0) : <span className="text-muted">No departments yet.</span>}</div>
        </Section>
      </div>
    );
  } else if (view === 'recruitment') {
    const s = await recruitmentStats(orgId);
    const apps = (await rawRecords(orgId, 'Applicant', undefined, 20000)).filter((a) => !['Hired', 'Rejected', 'Withdrawn'].includes(str(a.data.stage)));
    const job = isId(one(sp.job)) ? one(sp.job) : '';
    const shown = apps.filter((a) => !job || a.data.jobOpening === job);
    const stages = ['New', 'Screening', 'Interview', 'Technical Round', 'HR Round', 'Offer Made'];
    const careers = cu.org.settings?.hr?.careers ? `${await siteOrigin()}/hr/careers/${orgToken('careers', orgId)}` : '';
    body = (
      <>
        <Section
          title="Job positions"
          action={
            careers ? (
              <a className="inline-flex items-center gap-1 text-sm text-el hover:underline" href={careers} target="_blank" rel="noreferrer">
                <ExternalLink className="h-3.5 w-3.5" /> Careers page
              </a>
            ) : (
              <span className="text-xs text-muted">Careers page off: Settings → People</span>
            )
          }
        >
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH}>Job</th>
                <th className={TH}>Status</th>
                <th className={THR}>Positions</th>
                <th className={THR}>Employees</th>
                <th className={THR}>Applied</th>
                <th className={THR}>In progress</th>
                <th className={THR}>Hired</th>
                <th className={THR}>Nothing planned</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {s.jobs.map(({ j, applied, open, hired, toPlan }) => (
                <tr key={j.id} className={job === j.id ? 'bg-el-tint/40' : ''}>
                  <td className={TD}>
                    <Link className="text-el hover:underline" href={`${base}?view=recruitment&job=${j.id}`}>
                      {j.name}
                    </Link>
                    {j.data.isPublished === true && <span className="ml-2 rounded bg-emerald-50 px-1.5 text-xs text-emerald-700">published</span>}
                  </td>
                  <td className={`${TD} text-xs`}>{str(j.data.status)}</td>
                  <td className={TDR}>{num(j.data.openings) || 1}</td>
                  <td className={TDR}>{all.filter((e) => e.data.jobPosition === j.id && isCurrent(e, today)).length}</td>
                  <td className={TDR}>{applied}</td>
                  <td className={TDR}>{open}</td>
                  <td className={TDR}>{hired}</td>
                  <td className={`${TDR} ${toPlan ? 'text-amber-700' : ''}`}>{toPlan}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!s.jobs.length && <Empty text="No job positions yet." />}
        </Section>
        <Section title={`Pipeline${job ? `: ${s.jobs.find((x) => x.j.id === job)?.j.name ?? ''}` : ''}`} hint="Days in stage shown on each card; open the applicant to move them on" action={job ? <Link className="text-sm text-el hover:underline" href={`${base}?view=recruitment`}>All jobs</Link> : undefined}>
          <div className="grid min-w-[900px] grid-cols-6 gap-2 p-3">
            {stages.map((st) => {
              const list = shown.filter((a) => (str(a.data.stage) || 'New') === st);
              return (
                <div key={st} className="rounded-lg bg-gray-50 p-2">
                  <div className="mb-2 flex justify-between text-xs font-medium">
                    {st} <span className="text-muted">{list.length}</span>
                  </div>
                  <div className="space-y-1.5">
                    {list.slice(0, 30).map((a) => {
                      const days = str(a.data.stageChangedOn) ? Math.round((Date.parse(today) - Date.parse(str(a.data.stageChangedOn))) / 86400000) : null;
                      return (
                        <Link key={a.id} href={`${appHref}/Applicant/${a.id}`} className="block rounded border border-line bg-white p-2 text-xs hover:ring-1 hover:ring-el">
                          <div className="font-medium">{a.name}</div>
                          <div className="text-muted">{s.jobs.find((x) => x.j.id === a.data.jobOpening)?.j.name}</div>
                          <div className="mt-1 flex flex-wrap gap-1 text-[10px]">
                            {num(a.data.screeningScore) > 0 && <span className="rounded bg-el-tint px-1">{num(a.data.screeningScore)}%</span>}
                            {str(a.data.interviewAt) && <span className="rounded bg-cyan-50 px-1" title={`Interview ${new Date(str(a.data.interviewAt)).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz })}`}>{new Date(str(a.data.interviewAt)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: tz })}</span>}
                            {days !== null && <span className={`rounded px-1 ${days > 7 ? 'bg-red-50 text-red-700' : 'bg-gray-100'}`}>{days} d</span>}
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </Section>
        <div className="grid gap-4 lg:grid-cols-2">
          <Section title="Where applicants come from">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>Source</th>
                  <th className={THR}>Applied</th>
                  <th className={THR}>In progress</th>
                  <th className={THR}>Hired</th>
                  <th className={THR}>Hire rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {s.bySource.map(([src, x]) => (
                  <tr key={src}>
                    <td className={TD}>{src}</td>
                    <td className={TDR}>{x.applied}</td>
                    <td className={TDR}>{x.open}</td>
                    <td className={TDR}>{x.hired}</td>
                    <td className={TDR}>{x.applied ? `${Math.round((x.hired / x.applied) * 100)}%` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!s.bySource.length && <Empty text="No applicants yet." />}
          </Section>
          <Section title="Time in stage">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>Stage</th>
                  <th className={THR}>Applicants</th>
                  <th className={THR}>Average days</th>
                  <th className={THR}>Over 7 days</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {s.byStage.map((x) => (
                  <tr key={x.stage}>
                    <td className={TD}>{x.stage}</td>
                    <td className={TDR}>{x.count}</td>
                    <td className={TDR}>{x.avgDays ?? ''}</td>
                    <td className={`${TDR} ${x.stuck ? 'text-red-700' : ''}`}>{x.stuck}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        </div>
      </>
    );
  } else if (view === 'appraisals') {
    const list = (await rawRecords(orgId, 'Appraisal', undefined, 5000)).sort((a, b) => str(a.data.dueDate).localeCompare(str(b.data.dueDate)));
    const fb = await rawRecords(orgId, 'AppraisalFeedback', undefined, 20000);
    const goals = await rawRecords(orgId, 'AppraisalGoal', undefined, 20000);
    const statuses = ['Not Started', 'Self Review', 'Manager Review', 'Calibration', 'Completed'];
    body = (
      <>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {statuses.map((st) => (
            <Tile key={st} label={st} value={list.filter((a) => (str(a.data.status) || 'Not Started') === st).length} />
          ))}
        </div>
        <Section title="Appraisals" hint="Feedback received of asked, and open goals">
          {list.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>Employee</th>
                  <th className={TH}>Period</th>
                  <th className={TH}>Status</th>
                  <th className={TH}>Due</th>
                  <th className={THR}>Feedback</th>
                  <th className={THR}>Goals</th>
                  <th className={THR}>Rating</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.map((a) => {
                  const mine = fb.filter((f) => f.data.appraisal === a.id);
                  const g = goals.filter((x) => x.data.employee === a.data.employee && !['Done', 'Dropped'].includes(str(x.data.status)));
                  return (
                    <tr key={a.id}>
                      <td className={TD}>
                        <Link className="text-el hover:underline" href={`${appHref}/Appraisal/${a.id}`}>
                          {empName(a.data.employee) || a.name}
                        </Link>
                      </td>
                      <td className={TD}>{str(a.data.reviewPeriod)}</td>
                      <td className={`${TD} text-xs`}>{str(a.data.status)}</td>
                      <td className={`${TD} text-xs ${str(a.data.dueDate) && str(a.data.dueDate) < today && a.data.status !== 'Completed' ? 'text-red-700' : 'text-muted'}`}>{str(a.data.dueDate) ? formatDateIN(a.data.dueDate) : ''}</td>
                      <td className={TDR}>{mine.length ? `${mine.filter((f) => f.data.status === 'Submitted').length}/${mine.length}` : ''}</td>
                      <td className={TDR}>{g.length || ''}</td>
                      <td className={TDR}>{str(a.data.finalRating) || (num(a.data.managerRating) ? `${num(a.data.managerRating)}/5` : '')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <Empty text="No appraisals yet." />
          )}
        </Section>
      </>
    );
  } else if (view === 'skills') {
    const to = /^\d{4}-\d{2}-\d{2}$/.test(one(sp.to)) ? one(sp.to) : today;
    const from = /^\d{4}-\d{2}-\d{2}$/.test(one(sp.from)) ? one(sp.from) : addDays(today, -365);
    const rows = await skillsEvaluation(orgId, from, to);
    body = (
      <Section
        title="Skills evaluation"
        hint="Each person’s level at the start and end of the period, against their department’s average change"
        action={
          <form className="flex items-center gap-2 text-sm" action={base}>
            <input type="hidden" name="view" value="skills" />
            <input type="date" name="from" defaultValue={from} className="field-input w-auto" aria-label="From" />
            <input type="date" name="to" defaultValue={to} className="field-input w-auto" aria-label="To" />
            <button className="btn-secondary">Show</button>
          </form>
        }
      >
        {rows.length ? (
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH}>Employee</th>
                <th className={TH}>Skill</th>
                <th className={TH}>Level</th>
                <th className={THR}>Start</th>
                <th className={THR}>End</th>
                <th className={THR}>Change</th>
                <th className={THR}>Team average</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={`${r.employee.id}${r.skill}`}>
                  <td className={TD}>{r.employee.name}</td>
                  <td className={TD}>{r.skill}</td>
                  <td className={`${TD} w-40`}>
                    <span className="text-xs">{r.level}</span>
                    <Bar pct={r.end} />
                  </td>
                  <td className={TDR}>{r.start}%</td>
                  <td className={TDR}>{r.end}%</td>
                  <td className={`${TDR} ${r.change > 0 ? 'text-emerald-700' : r.change < 0 ? 'text-red-700' : ''}`}>{r.change > 0 ? `+${r.change}` : r.change}</td>
                  <td className={TDR}>{r.teamAvg}</td>
                  <td className={`${TD} text-xs`}>{r.ahead ? <span className="rounded bg-emerald-50 px-1.5 text-emerald-700">ahead of team</span> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty text="No skills recorded yet." />
        )}
      </Section>
    );
  } else if (view === 'trends') {
    const groupBy = one(sp.group) === 'employmentType' ? 'employmentType' : 'department';
    const t = await peopleTrends(cu, 12, groupBy);
    body = (
      <>
        <Section title="Headcount, joiners and leavers" hint="By month; turnover is leavers over average headcount">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH}>Month</th>
                <th className={THR}>Headcount</th>
                <th className={THR}>Joined</th>
                <th className={THR}>Left</th>
                <th className={THR}>Turnover</th>
                <th className={THR}>Absence (days)</th>
                <th className={THR}>Gross pay</th>
                <th className={THR}>Company cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {t.rows.map((r) => (
                <tr key={r.month}>
                  <td className={TD}>{monthLabel(r.month)}</td>
                  <td className={TDR}>{r.headcount}</td>
                  <td className={TDR}>{r.joiners || ''}</td>
                  <td className={TDR}>{r.leavers || ''}</td>
                  <td className={TDR}>{r.turnoverPct ? `${r.turnoverPct}%` : ''}</td>
                  <td className={TDR}>{r.absenceDays || ''}</td>
                  <td className={TDR}>{r.gross ? formatINR(r.gross) : ''}</td>
                  <td className={TDR}>{r.companyCost ? formatINR(r.companyCost) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
        <Section
          title={`Headcount by ${groupBy === 'department' ? 'department' : 'employment type'}`}
          action={
            <Link className="text-sm text-el hover:underline" href={`${base}?view=trends&group=${groupBy === 'department' ? 'employmentType' : 'department'}`}>
              By {groupBy === 'department' ? 'employment type' : 'department'}
            </Link>
          }
        >
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH} />
                {t.rows.map((r) => (
                  <th key={r.month} className={THR}>
                    {r.month.slice(5)}/{r.month.slice(2, 4)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {t.groupNames.map((g) => (
                <tr key={g}>
                  <td className={TD}>{g}</td>
                  {t.rows.map((r) => (
                    <td key={r.month} className={TDR}>
                      {r.groups.get(g) ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </>
    );
  } else {
    const vehicles = await rawRecords(orgId, 'Vehicle', undefined, 2000);
    const stages = ['Requested', 'Ordered', 'Active', 'In Service', 'Idle', 'Sold'];
    const { months, rows } = await fleetCosts(orgId, 12);
    const contracts = await rawRecords(orgId, 'FleetContract', undefined, 5000);
    const expiring = contracts.filter((c) => c.data.status === 'Running' && str(c.data.endDate) && str(c.data.endDate) <= addDays(today, 30));
    body = (
      <>
        <Section title="Vehicles by stage" hint="From request and order to service and sale">
          <div className="grid min-w-[900px] grid-cols-6 gap-2 p-3">
            {stages.map((st) => {
              const list = vehicles.filter((v) => (str(v.data.status) || 'Active') === st);
              return (
                <div key={st} className="rounded-lg bg-gray-50 p-2">
                  <div className="mb-2 flex justify-between text-xs font-medium">
                    {st} <span className="text-muted">{list.length}</span>
                  </div>
                  <div className="space-y-1.5">
                    {list.map((v) => (
                      <Link key={v.id} href={`${appHref}/Vehicle/${v.id}`} className="block rounded border border-line bg-white p-2 text-xs hover:ring-1 hover:ring-el">
                        <div className="font-medium">{v.name}</div>
                        <div className="text-muted">{[str(v.data.make), str(v.data.model)].filter(Boolean).join(' ')}</div>
                        <div className="mt-1 text-[10px] text-muted">
                          {isId(v.data.driver) ? empName(v.data.driver) : 'No driver'}
                          {isId(v.data.futureDriver) ? ` → ${empName(v.data.futureDriver)}` : ''}
                          {num(v.data.horsepower) ? ` · ${num(v.data.horsepower)} hp` : ''}
                          {num(v.data.co2) ? ` · ${num(v.data.co2)} g/km` : ''}
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </Section>
        {expiring.length > 0 && (
          <Section title="Contracts ending in 30 days">
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {expiring.map((c) => (
                  <tr key={c.id}>
                    <td className={TD}>
                      <Link className="text-el hover:underline" href={`${appHref}/FleetContract/${c.id}`}>
                        {c.name}
                      </Link>
                    </td>
                    <td className={TD}>{str(c.data.contractType)}</td>
                    <td className={TD}>{vehicles.find((v) => v.id === c.data.vehicle)?.name}</td>
                    <td className={TD}>{formatDateIN(c.data.endDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}
        <Section
          title="Costs by vehicle, last 12 months"
          hint="Contracts (lease, insurance…) as they fall due; services, fuel and other logs as they happened"
          action={
            <a className="inline-flex items-center gap-1 text-sm text-el hover:underline" href="/api/hr/fleet-costs">
              <Download className="h-3.5 w-3.5" /> Export CSV
            </a>
          }
        >
          {rows.some((r) => r.total) ? (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>Vehicle</th>
                  {months.map((m) => (
                    <th key={m} className={THR}>
                      {m.slice(5)}/{m.slice(2, 4)}
                    </th>
                  ))}
                  <th className={THR}>Contracts</th>
                  <th className={THR}>Services</th>
                  <th className={THR}>Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows
                  .filter((r) => r.total)
                  .map((r) => (
                    <tr key={r.v.id}>
                      <td className={TD}>
                        <Link className="text-el hover:underline" href={`${appHref}/Vehicle/${r.v.id}`}>
                          {r.v.name}
                        </Link>
                      </td>
                      {months.map((m) => {
                        const c = r.byMonth.get(m)!;
                        return (
                          <td key={m} className={TDR}>
                            {c.contract + c.service ? formatINR(c.contract + c.service) : '·'}
                          </td>
                        );
                      })}
                      <td className={TDR}>{formatINR(r.contracts)}</td>
                      <td className={TDR}>{formatINR(r.services)}</td>
                      <td className={`${TDR} font-semibold`}>{formatINR(r.total)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No costs recorded yet." />
          )}
        </Section>
      </>
    );
  }

  return (
    <div className="space-y-4">
      <Head title="People" text="Who is where, the organisation, hiring, appraisals, skills, trends and the fleet." />
      <Tabs base={base} views={views} current={view} label="People views" />
      {body}
    </div>
  );
}
