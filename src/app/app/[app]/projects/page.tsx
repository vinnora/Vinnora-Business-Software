import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { sql } from 'drizzle-orm';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { isId, num, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { activeUsers, usersById } from '@/lib/service/common';
import { canSeeProject, personalStages } from '@/lib/service/projects';
import { loggedByTask, nowMs, toCards, toList, today } from '@/lib/service/views';
import { TaskBoard, TaskTable } from '@/components/service/service-ui';
import { Bar, Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Projects' };

const VIEWS = [
  ['projects', 'Projects'],
  ['mine', 'My Tasks'],
  ['tasks', 'All tasks'],
  ['analysis', 'Task analysis'],
] as const;

export default function ProjectsPage(props: PageProps<'/app/[app]/projects'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Projects {...props} />
    </Suspense>
  );
}

const STATUS_TONE: Record<string, string> = { 'On Track': 'text-emerald-700', 'At Risk': 'text-amber-700', 'Off Track': 'text-red-700', 'On Hold': 'text-gray-600', Done: 'text-blue-700' };

async function visibleProjects(cu: Awaited<ReturnType<typeof requireUser>>) {
  const all = await rawRecords(cu.org.id, 'Project', undefined, 5000);
  const out: RawRecord[] = [];
  for (const p of all) if (await canSeeProject(cu, p)) out.push(p);
  return out;
}

async function Projects({ params, searchParams }: PageProps<'/app/[app]/projects'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Project').read) notFound();
  const appHref = `/app/${app}`;
  const base = `${appHref}/projects`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'projects';
  return (
    <div className="space-y-5">
      <Head
        title="Projects"
        text="Projects and their tasks: boards, lists, calendars, Gantt charts, hours and budgets."
        action={
          objectAccess(cu, 'Project').create ? (
            <Link href={`${appHref}/Project/new`} className="btn-primary">
              New project
            </Link>
          ) : undefined
        }
      />
      <Tabs base={base} views={VIEWS} current={view} label="Project views" />
      {view === 'projects' && <Overview cu={cu} appHref={appHref} tag={one(sp.tag)} />}
      {view === 'mine' && <Mine cu={cu} appHref={appHref} />}
      {view === 'tasks' && <AllTasks cu={cu} appHref={appHref} base={base} who={one(sp.who)} show={one(sp.show)} />}
      {view === 'analysis' && <Analysis cu={cu} appHref={appHref} />}
    </div>
  );
}

type CUser = Awaited<ReturnType<typeof requireUser>>;

async function Overview({ cu, appHref, tag }: { cu: CUser; appHref: string; tag: string }) {
  const orgId = cu.org.id;
  const projects = (await visibleProjects(cu)).filter((p) => !tag || str(p.data.tags).toLowerCase().split(',').map((x) => x.trim()).includes(tag.toLowerCase()));
  const ids = projects.map((p) => p.id);
  const [tasks, updates, sheets] = await Promise.all([
    ids.length ? rawRecords(orgId, 'ProjectTask', sql`${records.data}->>'project' = any(${`{${ids.join(',')}}`}::text[])`, 50000) : [],
    ids.length ? rawRecords(orgId, 'ProjectUpdate', sql`${records.data}->>'project' = any(${`{${ids.join(',')}}`}::text[])`, 5000) : [],
    ids.length ? rawRecords(orgId, 'Timesheet', sql`${records.data}->>'project' = any(${`{${ids.join(',')}}`}::text[])`, 100000) : [],
  ]);
  const managers = await usersById(orgId, projects.map((p) => p.data.projectManager));
  const allTags = [...new Set((await rawRecords(orgId, 'Project', undefined, 5000)).flatMap((p) => str(p.data.tags).split(',').map((x) => x.trim()).filter(Boolean)))].sort();
  const now = today();
  const COLS = ['Planned', 'In Progress', 'On Hold', 'Completed'];
  return (
    <div className="space-y-4">
      {allTags.length > 0 && (
        <div className="flex flex-wrap gap-1 text-xs">
          <Link href="?view=projects" className={`rounded-full border px-2 py-0.5 ${!tag ? 'border-el text-el' : 'border-line'}`}>
            All
          </Link>
          {allTags.map((t) => (
            <Link key={t} href={`?view=projects&tag=${encodeURIComponent(t)}`} className={`rounded-full border px-2 py-0.5 ${tag === t ? 'border-el text-el' : 'border-line'}`}>
              {t}
            </Link>
          ))}
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-4">
        {COLS.map((col) => {
          const list = projects.filter((p) => (str(p.data.status) || 'Planned') === col);
          return (
            <section key={col} className="rounded-lg bg-gray-100 p-2">
              <h2 className="px-1 pb-2 text-sm font-semibold">
                {col} <span className="font-normal text-muted">{list.length}</span>
              </h2>
              <ul className="space-y-2">
                {list.map((p) => {
                  const mine = tasks.filter((t) => t.data.project === p.id && !t.data.archived);
                  const done = mine.filter((t) => str(t.data.status) === 'Done').length;
                  const late = mine.filter((t) => str(t.data.dueDate) && str(t.data.dueDate) < now && str(t.data.status) !== 'Done').length;
                  const hours = sheets.filter((s) => s.data.project === p.id).reduce((a, s) => a + num(s.data.hours), 0);
                  const last = updates.filter((u) => u.data.project === p.id).sort((a, b) => str(b.data.updateDate).localeCompare(str(a.data.updateDate)))[0];
                  const pct = mine.length ? Math.round((done / mine.length) * 100) : 0;
                  return (
                    <li key={p.id} className="rounded-md border border-line bg-white p-3 text-sm shadow-sm">
                      <Link href={`${appHref}/projects/${p.id}`} className="font-semibold hover:text-el">
                        {p.name}
                      </Link>
                      <p className="text-xs text-muted">{[managers.get(str(p.data.projectManager))?.name, str(p.data.endDate) && `due ${str(p.data.endDate)}`, str(p.data.billing)].filter(Boolean).join(' · ')}</p>
                      <div className="my-2">
                        <Bar pct={pct} />
                      </div>
                      <div className="flex flex-wrap gap-x-3 text-xs text-muted">
                        <span>
                          {done}/{mine.length} tasks
                        </span>
                        {late > 0 && <span className="text-red-700">{late} overdue</span>}
                        <span>
                          {Math.round(hours * 10) / 10}
                          {num(p.data.budgetHours) ? ` / ${num(p.data.budgetHours)}` : ''} h
                        </span>
                        {last && <span className={STATUS_TONE[str(last.data.status)] ?? ''}>{str(last.data.status)}</span>}
                      </div>
                    </li>
                  );
                })}
                {!list.length && <li className="px-1 text-xs text-muted">None</li>}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** My Tasks: every task assigned to me, on my own board (stages only I see). */
async function Mine({ cu, appHref }: { cu: CUser; appHref: string }) {
  const orgId = cu.org.id;
  const key = `_my_${cu.user.id.replace(/-/g, '')}`;
  const [stages, tasks, projects] = await Promise.all([personalStages(orgId, cu.user.id), rawRecords(orgId, 'ProjectTask', sql`${records.data}->>'assignedTo' = ${cu.user.id} and coalesce(${records.data}->>'archived', 'false') <> 'true'`, 5000), rawRecords(orgId, 'Project', undefined, 5000)]);
  const open = tasks.filter((t) => str(t.data.status) !== 'Done' || (str(t.data.doneAt) && nowMs() - Date.parse(str(t.data.doneAt)) < 7 * 86400000));
  const first = stages[0]?.id ?? '';
  const ids = new Set(stages.map((s) => s.id));
  const cards = await toCards(orgId, open, { appHref, stageOf: (t) => (ids.has(str(t.data[key])) ? str(t.data[key]) : first), projectNames: new Map(projects.map((p) => [p.id, p.name])), logged: await loggedByTask(orgId, open.map((t) => t.id)) });
  return (
    <Section title="My Tasks" hint="Tasks assigned to you, in your own stages: only you see this board. Done tasks stay for a week.">
      <div className="p-3">
        {!stages.length && <p className="pb-2 text-sm text-muted">Add your first stages (for example Today, This Week, Later) to arrange your tasks.</p>}
        <TaskBoard projectId={null} personal stages={stages.map((s) => ({ id: s.id, name: s.name, folded: s.data.folded === true, isDone: s.data.isDone === true }))} cards={stages.length ? cards : []} canEdit />
        {!stages.length && open.length > 0 && <p className="text-sm">{open.length} task(s) are waiting for a stage.</p>}
      </div>
    </Section>
  );
}

async function AllTasks({ cu, appHref, base, who, show }: { cu: CUser; appHref: string; base: string; who: string; show: string }) {
  const orgId = cu.org.id;
  const projects = await visibleProjects(cu);
  const ids = projects.map((p) => p.id);
  let tasks = ids.length ? await rawRecords(orgId, 'ProjectTask', sql`${records.data}->>'project' = any(${`{${ids.join(',')}}`}::text[])`, 20000) : [];
  tasks = tasks.filter((t) => (show === 'archived' ? t.data.archived === true : !t.data.archived) && (!t.data.isPrivate || t.ownerId === cu.user.id || t.data.assignedTo === cu.user.id));
  if (isId(who)) tasks = tasks.filter((t) => t.data.assignedTo === who);
  if (show === 'overdue') tasks = tasks.filter((t) => str(t.data.dueDate) && str(t.data.dueDate) < today() && str(t.data.status) !== 'Done');
  if (show === 'open') tasks = tasks.filter((t) => str(t.data.status) !== 'Done');
  const users = await activeUsers(orgId);
  const list = await toList(orgId, tasks.slice(0, 2000), { appHref, projectNames: new Map(projects.map((p) => [p.id, p.name])), logged: await loggedByTask(orgId, tasks.map((t) => t.id)) });
  const access = objectAccess(cu, 'ProjectTask');
  const link = (k: string, v: string) => {
    const q = new URLSearchParams({ view: 'tasks', ...(who ? { who } : {}), ...(show ? { show } : {}) });
    if (v) q.set(k, v);
    else q.delete(k);
    return `${base}?${q}`;
  };
  return (
    <Section
      title={`${tasks.length} task${tasks.length === 1 ? '' : 's'}`}
      hint="Tick tasks to change their stage, person, priority or due date together, archive or delete them. Export and import from the Tasks list view."
      action={
        <div className="flex flex-wrap gap-1 text-xs">
          {[
            ['', 'All'],
            ['open', 'Open'],
            ['overdue', 'Overdue'],
            ['archived', 'Archived'],
          ].map(([k, l]) => (
            <Link key={k} href={link('show', k)} className={`rounded-full border px-2 py-0.5 ${show === k ? 'border-el text-el' : 'border-line'}`}>
              {l}
            </Link>
          ))}
          <Link href={link('who', who === cu.user.id ? '' : cu.user.id)} className={`rounded-full border px-2 py-0.5 ${who === cu.user.id ? 'border-el text-el' : 'border-line'}`}>
            Mine
          </Link>
          <Link href={`${appHref}/ProjectTask`} className="rounded-full border border-line px-2 py-0.5">
            List view, import & export
          </Link>
        </div>
      }
    >
      {list.length ? <TaskTable tasks={list} users={users.map((u) => ({ id: u.id, name: u.name }))} canEdit={access.edit} canDelete={access.delete} /> : <Empty text="No tasks here." />}
    </Section>
  );
}

async function Analysis({ cu, appHref }: { cu: CUser; appHref: string }) {
  const orgId = cu.org.id;
  const projects = await visibleProjects(cu);
  const ids = projects.map((p) => p.id);
  const tasks = (ids.length ? await rawRecords(orgId, 'ProjectTask', sql`${records.data}->>'project' = any(${`{${ids.join(',')}}`}::text[])`, 50000) : []).filter((t) => !t.data.archived);
  const logged = await loggedByTask(orgId, tasks.map((t) => t.id));
  const people = await usersById(orgId, tasks.map((t) => t.data.assignedTo));
  const now = today();
  const STATUSES = ['To Do', 'In Progress', 'In Review', 'Blocked', 'Done'];
  const late = (t: RawRecord) => Boolean(str(t.data.dueDate)) && str(t.data.dueDate) < now && str(t.data.status) !== 'Done';
  const doneOnTime = tasks.filter((t) => str(t.data.status) === 'Done' && str(t.data.dueDate) && str(t.data.doneAt)).map((t) => str(t.data.doneAt).slice(0, 10) <= str(t.data.dueDate));
  const byPerson = new Map<string, RawRecord[]>();
  for (const t of tasks) byPerson.set(str(t.data.assignedTo), [...(byPerson.get(str(t.data.assignedTo)) ?? []), t]);
  const tags = new Map<string, RawRecord[]>();
  for (const t of tasks) for (const g of str(t.data.tags).split(',').map((x) => x.trim()).filter(Boolean)) tags.set(g, [...(tags.get(g) ?? []), t]);
  const est = (l: RawRecord[]) => Math.round(l.reduce((a, t) => a + num(t.data.estimatedHours), 0) * 10) / 10;
  const spent = (l: RawRecord[]) => Math.round(l.reduce((a, t) => a + (logged.get(t.id) ?? 0), 0) * 10) / 10;
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-5">
        <Tile label="Open tasks" value={tasks.filter((t) => str(t.data.status) !== 'Done').length} />
        <Tile label="Overdue" value={tasks.filter(late).length} warn={tasks.some(late)} href="?view=tasks&show=overdue" />
        <Tile label="Done on time" value={doneOnTime.length ? `${Math.round((doneOnTime.filter(Boolean).length / doneOnTime.length) * 100)}%` : '—'} hint={`${doneOnTime.length} with a due date`} />
        <Tile label="Hours allocated" value={est(tasks)} />
        <Tile label="Hours logged on tasks" value={spent(tasks)} warn={spent(tasks) > est(tasks) && est(tasks) > 0} />
      </div>
      <Section title="By project and stage" hint="Tasks per stage (pivot).">
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Project</th>
              {STATUSES.map((s) => (
                <th key={s} className={THR}>
                  {s}
                </th>
              ))}
              <th className={THR}>Overdue</th>
              <th className={THR}>Allocated h</th>
              <th className={THR}>Logged h</th>
            </tr>
          </thead>
          <tbody>
            {projects.map((p) => {
              const l = tasks.filter((t) => t.data.project === p.id);
              if (!l.length) return null;
              return (
                <tr key={p.id} className="border-t border-line">
                  <td className={TD}>
                    <Link href={`${appHref}/projects/${p.id}?view=analysis`} className="text-el hover:underline">
                      {p.name}
                    </Link>
                  </td>
                  {STATUSES.map((s) => (
                    <td key={s} className={TDR}>
                      {l.filter((t) => str(t.data.status) === s).length || ''}
                    </td>
                  ))}
                  <td className={`${TDR} ${l.some(late) ? 'text-red-700' : ''}`}>{l.filter(late).length || ''}</td>
                  <td className={TDR}>{est(l) || ''}</td>
                  <td className={`${TDR} ${spent(l) > est(l) && est(l) ? 'text-red-700' : ''}`}>{spent(l) || ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="By person">
          {byPerson.size ? (
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className={TH}>Assigned to</th>
                  <th className={THR}>Open</th>
                  <th className={THR}>Overdue</th>
                  <th className={THR}>Done</th>
                  <th className={THR}>Logged h</th>
                </tr>
              </thead>
              <tbody>
                {[...byPerson.entries()].map(([k, l]) => (
                  <tr key={k || 'none'} className="border-t border-line">
                    <td className={TD}>{people.get(k)?.name ?? 'Nobody'}</td>
                    <td className={TDR}>{l.filter((t) => str(t.data.status) !== 'Done').length}</td>
                    <td className={`${TDR} ${l.some(late) ? 'text-red-700' : ''}`}>{l.filter(late).length}</td>
                    <td className={TDR}>{l.filter((t) => str(t.data.status) === 'Done').length}</td>
                    <td className={TDR}>{spent(l)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No tasks yet." />
          )}
        </Section>
        <Section title="By tag">
          {tags.size ? (
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className={TH}>Tag</th>
                  <th className={THR}>Tasks</th>
                  <th className={THR}>Open</th>
                  <th className={THR}>Logged h</th>
                </tr>
              </thead>
              <tbody>
                {[...tags.entries()]
                  .sort((a, b) => b[1].length - a[1].length)
                  .map(([g, l]) => (
                    <tr key={g} className="border-t border-line">
                      <td className={TD}>{g}</td>
                      <td className={TDR}>{l.length}</td>
                      <td className={TDR}>{l.filter((t) => str(t.data.status) !== 'Done').length}</td>
                      <td className={TDR}>{spent(l)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No tags yet. Type #tag in a quick-added task, or fill in Tags on a task." />
          )}
        </Section>
      </div>
    </div>
  );
}
