import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { sql } from 'drizzle-orm';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { isId, num, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { formatINR } from '@/lib/india';
import { invoiceProjectAction, postProjectUpdate, salesOrderFromProjectAction } from '@/lib/service/actions';
import { activeUsers, addDays, isDay, mondayOf, usersById } from '@/lib/service/common';
import { burndown, canSeeProject, projectProfit, stagesOf, tasksWithCreated } from '@/lib/service/projects';
import { dayIndex, daysFrom, holidaysIn, loggedByTask, taskTone, toCards, today, toList } from '@/lib/service/views';
import { PhoneRedirect } from '@/components/mobile/phone-redirect';
import { ActionButton } from '@/components/sales/sales-buttons';
import { MiniForm } from '@/components/manufacturing/mfg-controls';
import { DayChart, MonthCalendar, TaskBoard, TaskTable, type ChartRow } from '@/components/service/service-ui';
import { Bar, Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Project' };

const VIEWS = [
  ['board', 'Board'],
  ['list', 'List'],
  ['calendar', 'Calendar'],
  ['gantt', 'Gantt'],
  ['updates', 'Updates'],
  ['analysis', 'Budget & burndown'],
] as const;

export default function ProjectPage(props: PageProps<'/app/[app]/projects/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Project {...props} />
    </Suspense>
  );
}

type CUser = Awaited<ReturnType<typeof requireUser>>;

async function Project({ params, searchParams }: PageProps<'/app/[app]/projects/[id]'>) {
  const { app, id } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Project').read || !isId(id)) notFound();
  const p = await rawRecord(cu.org.id, 'Project', id);
  if (!p || !(await canSeeProject(cu, p))) notFound();
  const appHref = `/app/${app}`;
  const base = `${appHref}/projects/${id}`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'board';
  const tasks = (await rawRecords(cu.org.id, 'ProjectTask', sql`${records.data}->>'project' = ${id}`, 20000)).filter((t) => !t.data.isPrivate || t.ownerId === cu.user.id || t.data.assignedTo === cu.user.id);
  const live = tasks.filter((t) => !t.data.archived);
  const done = live.filter((t) => str(t.data.status) === 'Done').length;
  const manager = (await usersById(cu.org.id, [p.data.projectManager])).get(str(p.data.projectManager));
  const canTask = objectAccess(cu, 'ProjectTask');
  return (
    <div className="space-y-5">
      <Head
        title={p.name}
        facts
        text={[manager?.name && `Managed by ${manager.name}`, str(p.data.billing), str(p.data.status), str(p.data.endDate) && `deadline ${str(p.data.endDate)}`, `${done}/${live.length} tasks done`].filter(Boolean).join(' · ')}
        action={
          <div className="flex flex-wrap gap-2">
            {canTask.create && (
              <Link href={`${appHref}/ProjectTask/new?project=${id}`} className="btn-primary">
                New task
              </Link>
            )}
            {objectAccess(cu, 'ProjectUpdate').create && (
              <MiniForm
                action={postProjectUpdate.bind(null, id)}
                label="Post update"
                submit="Post"
                busy="Posting…"
                fields={[
                  { name: 'status', label: 'Status', type: 'select', options: ['On Track', 'At Risk', 'Off Track', 'On Hold', 'Done'].map((v) => ({ value: v, label: v })) },
                  { name: 'summary', label: 'What happened, what’s next', type: 'textarea' },
                ]}
              />
            )}
            {str(p.data.billing) !== 'Non-billable' && objectAccess(cu, 'Invoice').create && <ActionButton action={invoiceProjectAction.bind(null, id)} label="Invoice" busy="Invoicing…" title="Fixed price: from the sales order. Milestones: reached milestones. Time & material: hours not invoiced yet." />}
            {!isId(p.data.salesOrder) && isId(p.data.customer) && objectAccess(cu, 'SalesOrder').create && <ActionButton action={salesOrderFromProjectAction.bind(null, id)} label="Make sales order" busy="Making…" />}
            <Link href={`${appHref}/Project/${id}`} className="btn-secondary">
              Details
            </Link>
          </div>
        }
      />
      <Tabs base={base} views={VIEWS} current={view} label="Project views" />
      {view === 'board' && (
        <>
          {/* A phone opens a project on its task list. */}
          <PhoneRedirect to={`${base}?view=list`} />
          <div className="phone:hidden">
            <Board cu={cu} appHref={appHref} projectId={id} tasks={live} canEdit={canTask.edit} />
          </div>
        </>
      )}
      {view === 'list' && <List cu={cu} appHref={appHref} name={p.name} tasks={one(sp.show) === 'archived' ? tasks.filter((t) => t.data.archived) : live} archived={one(sp.show) === 'archived'} />}
      {view === 'calendar' && <Calendar cu={cu} appHref={appHref} tasks={live} month={/^\d{4}-\d{2}$/.test(one(sp.month)) ? one(sp.month) : today().slice(0, 7)} base={base} canEdit={canTask.edit} />}
      {view === 'gantt' && <Gantt cu={cu} appHref={appHref} tasks={live} from={isDay(one(sp.from)) ? one(sp.from) : addDays(mondayOf(today()), -7)} base={base} canEdit={canTask.edit} />}
      {view === 'updates' && <Updates cu={cu} projectId={id} />}
      {view === 'analysis' && <Analysis cu={cu} p={p} />}
    </div>
  );
}

async function Board({ cu, appHref, projectId, tasks, canEdit }: { cu: CUser; appHref: string; projectId: string; tasks: Awaited<ReturnType<typeof rawRecords>>; canEdit: boolean }) {
  const stages = await stagesOf(cu.org.id, projectId);
  const ids = new Set(stages.map((s) => s.id));
  const byName = new Map(stages.map((s) => [s.name.toLowerCase(), s.id]));
  const cards = await toCards(cu.org.id, tasks, { appHref, stageOf: (t) => (ids.has(str(t.data.stage)) ? str(t.data.stage) : (byName.get(str(t.data.status).toLowerCase()) ?? stages[0]?.id ?? '')), logged: await loggedByTask(cu.org.id, tasks.map((t) => t.id)) });
  return (
    <div>
      <p className="pb-2 text-xs text-muted">Drag cards between stages. Quick add: “Call the client #sales @asha 2h ! due:2026-12-31”. The bar on each stage: on track, waiting, overdue.</p>
      <TaskBoard projectId={projectId} stages={stages.map((s) => ({ id: s.id, name: s.name, folded: s.data.folded === true, isDone: s.data.isDone === true }))} cards={cards} canEdit={canEdit} />
    </div>
  );
}

async function List({ cu, appHref, name, tasks, archived }: { cu: CUser; appHref: string; name: string; tasks: Awaited<ReturnType<typeof rawRecords>>; archived: boolean }) {
  const users = await activeUsers(cu.org.id);
  const list = await toList(cu.org.id, tasks, { appHref, projectNames: new Map(), logged: await loggedByTask(cu.org.id, tasks.map((t) => t.id)) });
  const a = objectAccess(cu, 'ProjectTask');
  return (
    <Section
      title={`${tasks.length} ${archived ? 'archived ' : ''}tasks of ${name}`}
      hint="Sub-tasks sit under their task. Tick tasks to change them together."
      action={
        <Link href={archived ? '?view=list' : '?view=list&show=archived'} className="text-xs text-el hover:underline">
          {archived ? 'Back to open tasks' : 'Archived tasks'}
        </Link>
      }
    >
      {list.length ? <TaskTable tasks={list} users={users.map((u) => ({ id: u.id, name: u.name }))} canEdit={a.edit} canDelete={a.delete} /> : <Empty text="No tasks." />}
    </Section>
  );
}

async function Calendar({ appHref, tasks, month, base, canEdit }: { cu: CUser; appHref: string; tasks: Awaited<ReturnType<typeof rawRecords>>; month: string; base: string; canEdit: boolean }) {
  const first = `${month}-01`;
  const start = mondayOf(first);
  const weeks: string[][] = [];
  for (let d = start; d.slice(0, 7) <= month || weeks.length < 4; ) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
    d = addDays(d, 7);
    if (weeks.length >= 6) break;
  }
  const prev = addDays(first, -1).slice(0, 7);
  const next = addDays(`${month}-28`, 7).slice(0, 7);
  const items = tasks.filter((t) => str(t.data.dueDate)).map((t) => ({ id: t.id, day: str(t.data.dueDate), label: t.name, href: `${appHref}/ProjectTask/${t.id}`, tone: taskTone(t) }));
  return (
    <Section
      title={new Date(`${first}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
      hint="Tasks on their due date. Drag one to another day to move it."
      action={
        <div className="flex gap-2 text-sm">
          <Link href={`${base}?view=calendar&month=${prev}`} className="btn-secondary !py-1">
            ‹ Previous
          </Link>
          <Link href={`${base}?view=calendar`} className="btn-secondary !py-1">
            This month
          </Link>
          <Link href={`${base}?view=calendar&month=${next}`} className="btn-secondary !py-1">
            Next ›
          </Link>
        </div>
      }
    >
      <MonthCalendar weeks={weeks} items={items} month={month} today={today()} canEdit={canEdit} />
    </Section>
  );
}

async function Gantt({ cu, appHref, tasks, from, base, canEdit }: { cu: CUser; appHref: string; tasks: Awaited<ReturnType<typeof rawRecords>>; from: string; base: string; canEdit: boolean }) {
  const n = 42;
  const to = addDays(from, n - 1);
  const holidays = await holidaysIn(cu.org.id, from, to);
  const days = daysFrom(from, n, holidays);
  const logged = await loggedByTask(cu.org.id, tasks.map((t) => t.id));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const people = await usersById(cu.org.id, tasks.map((t) => t.data.assignedTo));
  const dated = tasks.filter((t) => str(t.data.dueDate) || str(t.data.startDate)).sort((a, b) => str(a.data.startDate || a.data.dueDate).localeCompare(str(b.data.startDate || b.data.dueDate)));
  const rows: ChartRow[] = dated.map((t) => {
    const end = str(t.data.dueDate) || str(t.data.startDate);
    const startDay = str(t.data.startDate) && str(t.data.startDate) <= end ? str(t.data.startDate) : end;
    const s = dayIndex(from, startDay);
    const span = dayIndex(startDay, end) + 1;
    const est = num(t.data.estimatedHours);
    const spent = Math.round((logged.get(t.id) ?? 0) * 10) / 10;
    const after = isId(t.data.dependsOn) ? byId.get(str(t.data.dependsOn))?.name : '';
    return {
      key: t.id,
      label: t.name,
      href: `${appHref}/ProjectTask/${t.id}`,
      sub: [people.get(str(t.data.assignedTo))?.name, est || spent ? `${spent}/${est || '–'} h` : '', after ? `after “${after}”` : ''].filter(Boolean).join(' · '),
      bars: [{ id: t.id, start: s, span, label: `${t.data.isMilestone ? '◆ ' : ''}${t.name}`, title: `${startDay} → ${end}. Planned ${est || '–'} h, logged ${spent} h${after ? `. Waits for ${after}` : ''}`, tone: taskTone(t), href: `${appHref}/ProjectTask/${t.id}`, movable: canEdit, warn: Boolean(est) && spent > est }],
    };
  });
  const undated = tasks.length - dated.length;
  return (
    <Section
      title="Gantt"
      hint="Drag a bar to another day: tasks waiting for it move along. Grey columns are Sundays and holidays; a red ring means more hours logged than planned."
      action={
        <div className="flex gap-2 text-sm">
          <Link href={`${base}?view=gantt&from=${addDays(from, -28)}`} className="btn-secondary !py-1">
            ‹ Earlier
          </Link>
          <Link href={`${base}?view=gantt`} className="btn-secondary !py-1">
            Now
          </Link>
          <Link href={`${base}?view=gantt&from=${addDays(from, 28)}`} className="btn-secondary !py-1">
            Later ›
          </Link>
        </div>
      }
    >
      {rows.length ? <DayChart days={days} rows={rows} mode="task" today={today()} /> : <Empty text="No task has a start or due date yet." />}
      {undated > 0 && <p className="px-4 py-2 text-xs text-muted">{undated} task(s) without dates are not shown.</p>}
    </Section>
  );
}

async function Updates({ cu, projectId }: { cu: CUser; projectId: string }) {
  const list = (await rawRecords(cu.org.id, 'ProjectUpdate', sql`${records.data}->>'project' = ${projectId}`, 500)).sort((a, b) => str(b.data.updateDate).localeCompare(str(a.data.updateDate)));
  const authors = await usersById(cu.org.id, list.map((u) => u.ownerId));
  const TONE: Record<string, string> = { 'On Track': 'bg-emerald-100 text-emerald-800', 'At Risk': 'bg-amber-100 text-amber-800', 'Off Track': 'bg-red-100 text-red-800', 'On Hold': 'bg-gray-100 text-gray-700', Done: 'bg-blue-100 text-blue-800' };
  return (
    <Section title="Project updates" hint="Each update records progress, hours and money on the day, and is emailed to the project's followers.">
      {list.length ? (
        <ul className="divide-y divide-line">
          {list.map((u) => (
            <li key={u.id} className="space-y-1 px-5 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded px-2 py-0.5 text-xs font-medium ${TONE[str(u.data.status)] ?? ''}`}>{str(u.data.status)}</span>
                <b>{u.name}</b>
                <span className="text-xs text-muted">
                  {str(u.data.updateDate)} · {authors.get(str(u.ownerId))?.name}
                </span>
              </div>
              <p className="text-xs text-muted">
                {num(u.data.progress)}% done · {num(u.data.hoursLogged)} h · revenue {formatINR(num(u.data.revenue), { decimals: 0 })} · cost {formatINR(num(u.data.cost), { decimals: 0 })} · margin {formatINR(num(u.data.margin), { decimals: 0 })}
              </p>
              {str(u.data.summary) && <p className="whitespace-pre-wrap">{str(u.data.summary)}</p>}
            </li>
          ))}
        </ul>
      ) : (
        <Empty text="No updates yet. Post one with the button above." />
      )}
    </Section>
  );
}

function Burndown({ points }: { points: { day: string; left: number; ideal: number }[] }) {
  const W = 640;
  const H = 180;
  const max = Math.max(1, ...points.map((p) => Math.max(p.ideal, Number.isNaN(p.left) ? 0 : p.left)));
  const x = (i: number) => (points.length > 1 ? (i / (points.length - 1)) * (W - 40) + 30 : 30);
  const y = (v: number) => H - 20 - (v / max) * (H - 30);
  const line = (k: 'left' | 'ideal') =>
    points
      .map((p, i) => [i, p[k]] as const)
      .filter(([, v]) => !Number.isNaN(v))
      .map(([i, v]) => `${x(i)},${y(v)}`)
      .join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Burndown: hours of work left each day against the straight line to the deadline">
      <line x1={30} y1={H - 20} x2={W - 10} y2={H - 20} stroke="#e5e7eb" />
      <text x={2} y={y(max) + 4} fontSize={10} fill="#6b7280">
        {Math.round(max)}
      </text>
      <polyline points={line('ideal')} fill="none" stroke="#9ca3af" strokeDasharray="4 4" strokeWidth={1.5} />
      <polyline points={line('left')} fill="none" stroke="var(--el-primary)" strokeWidth={2.5} />
      <text x={30} y={H - 4} fontSize={10} fill="#6b7280">
        {points[0]?.day}
      </text>
      <text x={W - 80} y={H - 4} fontSize={10} fill="#6b7280">
        {points[points.length - 1]?.day}
      </text>
    </svg>
  );
}

async function Analysis({ cu, p }: { cu: CUser; p: NonNullable<Awaited<ReturnType<typeof rawRecord>>> }) {
  const [f, tasks] = await Promise.all([projectProfit(cu, p), tasksWithCreated(cu.org.id, [p.id])]);
  const live = tasks.filter((t) => !t.data.archived);
  const from = str(p.data.startDate) || (live.length ? live.map((t) => t.createdAt.toISOString().slice(0, 10)).sort()[0] : today());
  const to = str(p.data.endDate) && str(p.data.endDate) > from ? str(p.data.endDate) : addDays(today(), 14);
  const points = burndown(live, from, to);
  const money = (n: number) => formatINR(n, { decimals: 0 });
  const budgetUsed = f.budget ? Math.round((f.cost / f.budget) * 100) : 0;
  const hoursUsed = f.budgetHours ? Math.round((f.hours / f.budgetHours) * 100) : 0;
  const milestones = live.filter((t) => t.data.isMilestone === true);
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label="Hours logged" value={f.hours} hint={f.budgetHours ? `${hoursUsed}% of ${f.budgetHours} h budgeted` : undefined} warn={hoursUsed > 100} />
        <Tile label="Billable hours" value={f.billableHours} hint={`${f.invoicedHours} invoiced, ${f.toInvoiceHours} to invoice`} />
        <Tile label="Revenue (invoiced)" value={money(f.revenue)} hint={f.expectedRevenue ? `expected ${money(f.expectedRevenue)}` : undefined} />
        <Tile label="Cost of time" value={money(f.cost)} hint={f.budget ? `${budgetUsed}% of the ${money(f.budget)} budget` : 'From employees’ CTC'} warn={budgetUsed > 100} />
        <Tile label="Margin" value={money(f.margin)} warn={f.margin < 0} />
        <Tile label="Value of billable hours" value={money(f.hoursValue)} />
      </div>
      {(f.budget > 0 || f.budgetHours > 0) && (
        <Section title="Budget">
          <div className="space-y-3 p-5 text-sm">
            {f.budgetHours > 0 && (
              <div>
                <div className="mb-1 flex justify-between">
                  <span>Hours</span>
                  <span className="tabular-nums">
                    {f.hours} / {f.budgetHours}
                  </span>
                </div>
                <Bar pct={hoursUsed} colour={hoursUsed > 100 ? '#dc2626' : undefined} />
              </div>
            )}
            {f.budget > 0 && (
              <div>
                <div className="mb-1 flex justify-between">
                  <span>Cost</span>
                  <span className="tabular-nums">
                    {money(f.cost)} / {money(f.budget)}
                  </span>
                </div>
                <Bar pct={budgetUsed} colour={budgetUsed > 100 ? '#dc2626' : undefined} />
              </div>
            )}
          </div>
        </Section>
      )}
      <Section title="Burndown" hint="Hours of work left (estimated hours, or 1 per task without an estimate) against the straight line to the deadline.">
        <div className="p-4">{live.length ? <Burndown points={points} /> : <Empty text="No tasks yet." />}</div>
      </Section>
      {milestones.length > 0 && (
        <Section title="Milestones">
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Milestone</th>
                <th className={TH}>Due</th>
                <th className={TH}>Status</th>
                <th className={THR}>Invoiced</th>
              </tr>
            </thead>
            <tbody>
              {milestones.map((m) => (
                <tr key={m.id} className="border-t border-line">
                  <td className={TD}>{m.name}</td>
                  <td className={TD}>{str(m.data.dueDate)}</td>
                  <td className={TD}>{str(m.data.status)}</td>
                  <td className={TDR}>{m.data._invoice ? 'Yes' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
    </div>
  );
}
