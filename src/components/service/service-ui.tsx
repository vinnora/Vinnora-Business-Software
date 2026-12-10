'use client';

/**
 * Service controls: the task board (drag between stages, quick add), the task list with batch
 * actions, a day chart for tasks and shifts (drag to reschedule or reassign), the month calendar,
 * the week timesheet grid, the header timer, and the live chat console.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import type { ActionResult } from '@/lib/sales/actions';
import { addStage, batchTasks, closeChatAction, moveShiftAction, movePersonal, moveTask, operatorSend, quickTask, setGridCell, setStage, setTaskDates, startTimerAction, stopTimerAction } from '@/lib/service/actions';

type Msg = { ok: boolean; text: string } | null;

function Status({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p role="status" className={`text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {msg.text}
    </p>
  );
}

/** Runs an action, shows its outcome, and refreshes the page (or follows its link). */
function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<Msg>(null);
  const run = (fn: () => Promise<ActionResult>, after?: (r: ActionResult) => void) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: r.message ?? 'Done' } : { ok: false, text: r.error });
      after?.(r);
      if (r.ok) {
        if (r.href) router.push(r.href);
        else router.refresh();
      }
    });
  return { pending, msg, run, setMsg };
}

const addDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/* ------------------------------------------------------------------ */
/* Task board                                                          */
/* ------------------------------------------------------------------ */

export interface BoardStage {
  id: string;
  name: string;
  folded: boolean;
  isDone: boolean;
}
export interface BoardCard {
  id: string;
  name: string;
  stage: string;
  href: string;
  assignee: string;
  due: string;
  overdue: boolean;
  blocked: boolean;
  priority: string;
  tags: string[];
  hours: number;
  logged: number;
  milestone: boolean;
  subtasks: number;
  project?: string;
}

const PRIORITY_DOT: Record<string, string> = { Urgent: 'bg-red-500', High: 'bg-orange-400', Normal: 'bg-amber-300', Low: 'bg-gray-300' };

export function TaskBoard({ projectId, stages, cards, canEdit, personal }: { projectId: string | null; stages: BoardStage[]; cards: BoardCard[]; canEdit: boolean; personal?: boolean }) {
  const { pending, msg, run } = useRun();
  const [over, setOver] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newStage, setNewStage] = useState('');
  const drop = (stageId: string, beforeId: string | undefined, id: string) => {
    if (!id) return;
    run(() => (personal ? movePersonal(id, stageId) : moveTask(id, stageId, beforeId)));
  };
  return (
    <div className={pending ? 'opacity-70' : ''}>
      <div className="px-1 pb-2">
        <Status msg={msg} />
      </div>
      <div className="flex gap-3 overflow-x-auto pb-3">
        {stages.map((s, si) => {
          const list = cards.filter((c) => c.stage === s.id);
          const late = list.filter((c) => c.overdue).length;
          const blocked = list.filter((c) => c.blocked).length;
          const fine = list.length - late - blocked;
          const hours = list.reduce((a, c) => a + c.hours, 0);
          if (s.folded)
            return (
              <div key={s.id} className="w-10 shrink-0 rounded-lg bg-gray-100 py-2 text-center" onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(s.id, undefined, e.dataTransfer.getData('text/task'))}>
                <button type="button" className="text-xs text-muted [writing-mode:vertical-rl]" onClick={() => canEdit && run(() => setStage(s.id, { folded: false }))} title="Unfold">
                  {s.name} ({list.length})
                </button>
              </div>
            );
          return (
            <section
              key={s.id}
              aria-label={s.name}
              className={`flex w-72 shrink-0 flex-col rounded-lg bg-gray-100 ${over === s.id ? 'ring-2 ring-el' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(s.id);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                drop(s.id, undefined, e.dataTransfer.getData('text/task'));
              }}
            >
              <header className="space-y-1 px-3 pt-2">
                <div className="flex items-center gap-1">
                  <h3 className="flex-1 truncate text-sm font-semibold">
                    {s.name} <span className="font-normal text-muted">{list.length}</span>
                  </h3>
                  {hours > 0 && <span className="text-xs text-muted">{Math.round(hours * 10) / 10} h</span>}
                  {canEdit && (
                    <span className="flex gap-0.5 text-xs">
                      <button type="button" className="rounded px-1 hover:bg-white" title="Move left" disabled={si === 0} onClick={() => run(() => setStage(s.id, { left: true }))}>
                        ‹
                      </button>
                      <button type="button" className="rounded px-1 hover:bg-white" title="Move right" disabled={si === stages.length - 1} onClick={() => run(() => setStage(s.id, { left: false }))}>
                        ›
                      </button>
                      <button type="button" className="rounded px-1 hover:bg-white" title="Fold" onClick={() => run(() => setStage(s.id, { folded: true }))}>
                        –
                      </button>
                      {!list.length && (
                        <button type="button" className="rounded px-1 text-red-700 hover:bg-white" title="Remove this stage" onClick={() => run(() => setStage(s.id, { delete: true }))}>
                          ×
                        </button>
                      )}
                    </span>
                  )}
                </div>
                {list.length > 0 && (
                  <div className="flex h-1.5 overflow-hidden rounded bg-white" title={`${fine} on track, ${blocked} blocked, ${late} overdue`}>
                    <div className="bg-emerald-400" style={{ width: `${(fine / list.length) * 100}%` }} />
                    <div className="bg-amber-400" style={{ width: `${(blocked / list.length) * 100}%` }} />
                    <div className="bg-red-400" style={{ width: `${(late / list.length) * 100}%` }} />
                  </div>
                )}
                {canEdit && !personal && projectId && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const text = drafts[s.id]?.trim();
                      if (text) run(() => quickTask(projectId, text, s.id), (r) => r.ok && setDrafts({ ...drafts, [s.id]: '' }));
                    }}
                  >
                    <input className="field-input w-full !py-1 text-sm" placeholder="+ Task  #tag @name 3h !" aria-label={`Quick add to ${s.name}`} value={drafts[s.id] ?? ''} onChange={(e) => setDrafts({ ...drafts, [s.id]: e.target.value })} />
                  </form>
                )}
              </header>
              <ul className="min-h-16 flex-1 space-y-2 p-2">
                {list.map((c) => (
                  <li
                    key={c.id}
                    draggable={canEdit}
                    onDragStart={(e) => e.dataTransfer.setData('text/task', c.id)}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setOver(null);
                      const id = e.dataTransfer.getData('text/task');
                      if (id !== c.id) drop(s.id, c.id, id);
                    }}
                    className={`rounded-md border bg-white p-2 text-sm shadow-sm ${c.overdue ? 'border-red-300' : c.blocked ? 'border-amber-300' : 'border-line'} ${canEdit ? 'cursor-grab' : ''}`}
                  >
                    <div className="flex items-start gap-1.5">
                      {c.priority && <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${PRIORITY_DOT[c.priority] ?? 'bg-gray-300'}`} title={`${c.priority} priority`} />}
                      <Link href={c.href} className="flex-1 font-medium hover:text-el">
                        {c.milestone && <span title="Milestone">◆ </span>}
                        {c.name}
                      </Link>
                    </div>
                    {c.project && <p className="text-xs text-muted">{c.project}</p>}
                    {c.tags.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {c.tags.map((t) => (
                          <span key={t} className="rounded bg-gray-100 px-1.5 text-[11px] text-gray-700">
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                      {c.assignee && <span>{c.assignee}</span>}
                      {c.due && <span className={c.overdue ? 'font-medium text-red-700' : ''}>due {c.due}</span>}
                      {c.hours > 0 && <span className={c.logged > c.hours ? 'text-red-700' : ''}>{Math.round(c.logged * 10) / 10}/{c.hours} h</span>}
                      {c.subtasks > 0 && <span>{c.subtasks} sub-tasks</span>}
                      {c.blocked && <span className="text-amber-700">waiting</span>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {canEdit && (
          <form
            className="w-56 shrink-0 space-y-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (newStage.trim()) run(() => addStage(projectId ?? '', { name: newStage.trim() }), (r) => r.ok && setNewStage(''));
            }}
          >
            <input className="field-input w-full" placeholder="+ Add a stage" aria-label="New stage" value={newStage} onChange={(e) => setNewStage(e.target.value)} />
          </form>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Task list with batch actions                                        */
/* ------------------------------------------------------------------ */

export interface ListTask {
  id: string;
  name: string;
  href: string;
  project: string;
  status: string;
  assignee: string;
  due: string;
  overdue: boolean;
  priority: string;
  hours: number;
  logged: number;
  tags: string;
  depth: number;
}

export function TaskTable({ tasks, users, canEdit, canDelete }: { tasks: ListTask[]; users: { id: string; name: string }[]; canEdit: boolean; canDelete: boolean }) {
  const { pending, msg, run } = useRun();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [field, setField] = useState('status');
  const [value, setValue] = useState('');
  const all = tasks.length > 0 && picked.size === tasks.length;
  const toggle = (id: string) => {
    const n = new Set(picked);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setPicked(n);
  };
  const choices: Record<string, { value: string; label: string }[]> = {
    status: ['To Do', 'In Progress', 'In Review', 'Blocked', 'Done'].map((v) => ({ value: v, label: v })),
    priority: ['Low', 'Normal', 'High', 'Urgent'].map((v) => ({ value: v, label: v })),
    assignedTo: [{ value: '', label: 'Nobody' }, ...users.map((u) => ({ value: u.id, label: u.name }))],
    archived: [
      { value: 'yes', label: 'Archive' },
      { value: 'no', label: 'Restore' },
    ],
  };
  const apply = () => {
    const ids = [...picked];
    const input = field === 'dueDate' ? { dueDate: value } : field === 'archived' ? { archived: value !== 'no' } : field === 'delete' ? { delete: true } : { [field]: value };
    if (field === 'delete' && !confirm(`Delete ${ids.length} task(s)?`)) return;
    run(() => batchTasks(ids, input), (r) => r.ok && setPicked(new Set()));
  };
  return (
    <div className={pending ? 'opacity-70' : ''}>
      {canEdit && picked.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-el-tint px-4 py-2 text-sm">
          <b>{picked.size} selected</b>
          <select className="field-input !py-1" value={field} onChange={(e) => (setField(e.target.value), setValue(e.target.value === 'archived' ? 'yes' : (choices[e.target.value]?.[0]?.value ?? '')))} aria-label="What to change">
            <option value="status">Set stage</option>
            <option value="assignedTo">Assign to</option>
            <option value="priority">Set priority</option>
            <option value="dueDate">Set due date</option>
            <option value="archived">Archive / restore</option>
            {canDelete && <option value="delete">Delete</option>}
          </select>
          {field === 'dueDate' ? (
            <input type="date" className="field-input !py-1" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Due date" />
          ) : choices[field] ? (
            <select className="field-input !py-1" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Value">
              {choices[field].map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : null}
          <button type="button" className="btn-primary !py-1" onClick={apply}>
            Apply
          </button>
          <Status msg={msg} />
        </div>
      )}
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-left text-xs text-muted">
          <tr>
            {canEdit && (
              <th className="w-8 px-3 py-2">
                <input type="checkbox" aria-label="Select all" checked={all} onChange={() => setPicked(all ? new Set() : new Set(tasks.map((t) => t.id)))} />
              </th>
            )}
            <th className="px-3 py-2 font-medium">Task</th>
            <th className="px-3 py-2 font-medium">Project</th>
            <th className="px-3 py-2 font-medium">Stage</th>
            <th className="px-3 py-2 font-medium">Assigned</th>
            <th className="px-3 py-2 font-medium">Due</th>
            <th className="px-3 py-2 font-medium">Priority</th>
            <th className="px-3 py-2 text-right font-medium">Hours</th>
            <th className="px-3 py-2 font-medium">Tags</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id} className="border-t border-line">
              {canEdit && (
                <td className="px-3 py-1.5">
                  <input type="checkbox" aria-label={`Select ${t.name}`} checked={picked.has(t.id)} onChange={() => toggle(t.id)} />
                </td>
              )}
              <td className="px-3 py-1.5" style={{ paddingLeft: `${0.75 + t.depth * 1.25}rem` }}>
                <Link href={t.href} className="text-el hover:underline">
                  {t.depth > 0 && '↳ '}
                  {t.name}
                </Link>
              </td>
              <td className="px-3 py-1.5">{t.project}</td>
              <td className="px-3 py-1.5">{t.status}</td>
              <td className="px-3 py-1.5">{t.assignee}</td>
              <td className={`px-3 py-1.5 ${t.overdue ? 'font-medium text-red-700' : ''}`}>{t.due}</td>
              <td className="px-3 py-1.5">{t.priority}</td>
              <td className={`px-3 py-1.5 text-right tabular-nums ${t.hours && t.logged > t.hours ? 'text-red-700' : ''}`}>{t.hours ? `${Math.round(t.logged * 10) / 10} / ${t.hours}` : t.logged ? Math.round(t.logged * 10) / 10 : ''}</td>
              <td className="px-3 py-1.5 text-xs text-muted">{t.tags}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Day chart (Gantt) for tasks and shifts                              */
/* ------------------------------------------------------------------ */

export interface ChartBar {
  id: string;
  /** Index of the first day shown (can be negative when it started earlier). */
  start: number;
  span: number;
  label: string;
  title: string;
  tone: 'grey' | 'blue' | 'amber' | 'green' | 'red' | 'purple';
  href: string;
  movable: boolean;
  warn?: boolean;
}
export interface ChartRow {
  key: string;
  label: string;
  sub?: string;
  href?: string;
  /** Day indexes the person is away. */
  off?: number[];
  bars: ChartBar[];
}
const TONE: Record<ChartBar['tone'], string> = {
  grey: 'bg-gray-200 text-gray-800',
  blue: 'bg-blue-200 text-blue-900',
  amber: 'bg-amber-200 text-amber-900',
  green: 'bg-emerald-200 text-emerald-900',
  red: 'bg-red-200 text-red-900',
  purple: 'bg-violet-200 text-violet-900',
};

export function DayChart({ days, rows, mode, group, today }: { days: { day: string; label: string; off: boolean }[]; rows: ChartRow[]; mode: 'task' | 'shift'; group?: string; today: string }) {
  const { pending, msg, run } = useRun();
  const [over, setOver] = useState<string | null>(null);
  const col = `13rem repeat(${days.length}, minmax(2.5rem, 1fr))`;
  const drop = (rowKey: string, idx: number, data: string) => {
    const [id, span] = data.split('|');
    if (!id) return;
    if (mode === 'shift') run(() => moveShiftAction(id, days[idx].day, group ?? 'employee', rowKey));
    else run(() => setTaskDates(id, days[idx].day, addDay(days[idx].day, Math.max(1, Number(span) || 1) - 1)));
  };
  return (
    <div className={pending ? 'opacity-60' : ''}>
      <div className="px-4 py-1">
        <Status msg={msg} />
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-max text-xs">
          <div className="grid border-b border-line bg-gray-50" style={{ gridTemplateColumns: col }}>
            <div className="px-3 py-2 font-medium text-muted">Drag a bar to {mode === 'shift' ? 'another day or row' : 'another day'}</div>
            {days.map((d) => (
              <div key={d.day} className={`border-l border-line px-1 py-2 text-center ${d.day === today ? 'font-semibold text-el' : d.off ? 'text-gray-400' : 'text-muted'}`}>
                {d.label}
              </div>
            ))}
          </div>
          {rows.map((r) => {
            const n = Math.max(1, r.bars.length);
            return (
              <div key={r.key} className="relative grid border-b border-line/70" style={{ gridTemplateColumns: col, gridAutoRows: 'minmax(1.8rem, auto)' }}>
                <div className="px-3 py-1.5" style={{ gridRow: `1 / span ${n}` }}>
                  {r.href ? (
                    <Link className="font-medium text-el hover:underline" href={r.href}>
                      {r.label}
                    </Link>
                  ) : (
                    <span className="font-medium">{r.label}</span>
                  )}
                  {r.sub && <div className="text-muted">{r.sub}</div>}
                </div>
                {days.map((d, i) => (
                  <div
                    key={d.day}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setOver(`${r.key}|${i}`);
                    }}
                    onDragLeave={() => setOver(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setOver(null);
                      drop(r.key, i, e.dataTransfer.getData('text/bar'));
                    }}
                    className={`border-l border-line/60 ${r.off?.includes(i) ? 'bg-[repeating-linear-gradient(45deg,#f3f4f6,#f3f4f6_4px,#e5e7eb_4px,#e5e7eb_8px)]' : d.off ? 'bg-gray-50' : ''} ${over === `${r.key}|${i}` ? '!bg-blue-50' : ''}`}
                    style={{ gridColumn: i + 2, gridRow: `1 / span ${n}` }}
                    title={r.off?.includes(i) ? 'Away' : undefined}
                  />
                ))}
                {r.bars.map((b, j) => {
                  const from = Math.max(0, b.start);
                  const to = Math.min(days.length, b.start + Math.max(1, b.span));
                  if (to <= from) return null;
                  return (
                    <Link
                      key={b.id}
                      href={b.href}
                      draggable={b.movable}
                      onDragStart={(e) => e.dataTransfer.setData('text/bar', `${b.id}|${b.span}`)}
                      title={b.title}
                      className={`relative z-10 m-0.5 truncate rounded px-1.5 py-1 ${TONE[b.tone]} ${b.warn ? 'ring-2 ring-red-400' : ''} ${b.movable ? 'cursor-grab' : ''}`}
                      style={{ gridColumn: `${from + 2} / span ${to - from}`, gridRow: j + 1 }}
                    >
                      {b.start < 0 && '‹ '}
                      {b.label}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Month calendar (drag a task to another day)                         */
/* ------------------------------------------------------------------ */

export function MonthCalendar({ weeks, items, month, today, canEdit }: { weeks: string[][]; items: { id: string; day: string; label: string; href: string; tone: ChartBar['tone'] }[]; month: string; today: string; canEdit: boolean }) {
  const { pending, msg, run } = useRun();
  const byDay = useMemo(() => {
    const m = new Map<string, typeof items>();
    for (const i of items) m.set(i.day, [...(m.get(i.day) ?? []), i]);
    return m;
  }, [items]);
  return (
    <div className={pending ? 'opacity-60' : ''}>
      <div className="px-4 py-1">
        <Status msg={msg} />
      </div>
      <div className="grid grid-cols-7 border-t border-line text-xs">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <div key={d} className="border-b border-line bg-gray-50 px-2 py-1 font-medium text-muted">
            {d}
          </div>
        ))}
        {weeks.flat().map((day) => (
          <div
            key={day}
            className={`min-h-24 border-b border-r border-line p-1 ${day.slice(0, 7) !== month ? 'bg-gray-50 text-gray-400' : ''}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const id = e.dataTransfer.getData('text/cal');
              if (id) run(() => setTaskDates(id, '', day));
            }}
          >
            <div className={`mb-1 text-right ${day === today ? 'font-semibold text-el' : ''}`}>{Number(day.slice(8))}</div>
            <ul className="space-y-0.5">
              {(byDay.get(day) ?? []).map((i) => (
                <li key={i.id} draggable={canEdit} onDragStart={(e) => e.dataTransfer.setData('text/cal', i.id)}>
                  <Link href={i.href} className={`block truncate rounded px-1 ${TONE[i.tone]} ${canEdit ? 'cursor-grab' : ''}`} title={i.label}>
                    {i.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Week timesheet grid                                                 */
/* ------------------------------------------------------------------ */

export interface GridLine {
  key: string;
  label: string;
  sub?: string;
  href?: string;
  cells: { hours: number; locked: boolean }[];
  allocated: number;
  logged: number;
}

const fmt = (h: number) => (h ? String(Math.round(h * 100) / 100) : '');

export function WeekGrid({ employeeId, days, lines, expected, canEdit, options }: { employeeId: string; days: { day: string; label: string }[]; lines: GridLine[]; expected: number[]; canEdit: boolean; options: { key: string; label: string }[] }) {
  const { pending, msg, run } = useRun();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(lines.flatMap((l) => l.cells.map((c, i) => [`${l.key}#${i}`, fmt(c.hours)]))));
  const [extra, setExtra] = useState<{ key: string; label: string }[]>([]);
  const [pick, setPick] = useState('');
  const all: GridLine[] = [...lines, ...extra.filter((x) => !lines.some((l) => l.key === x.key)).map((x) => ({ key: x.key, label: x.label, cells: days.map(() => ({ hours: 0, locked: false })), allocated: 0, logged: 0 }))];
  const hoursOf = (k: string) => {
    const v = values[k] ?? '';
    const m = /^(\d+):(\d{1,2})$/.exec(v.trim());
    return m ? Number(m[1]) + Number(m[2]) / 60 : Number(v) || 0;
  };
  const dayTotal = (i: number) => all.reduce((a, l) => a + hoursOf(`${l.key}#${i}`), 0);
  const save = (line: GridLine, i: number) => {
    const k = `${line.key}#${i}`;
    if ((values[k] ?? '') === fmt(line.cells[i]?.hours ?? 0)) return;
    run(() => setGridCell(employeeId, days[i].day, line.key, values[k] ?? ''));
  };
  return (
    <div className={pending ? 'opacity-80' : ''}>
      <div className="px-4 py-1">
        <Status msg={msg} />
      </div>
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-xs text-muted">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Project / task</th>
            {days.map((d) => (
              <th key={d.day} className="w-20 px-1 py-2 text-center font-medium">
                {d.label}
              </th>
            ))}
            <th className="w-20 px-3 py-2 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody>
          {all.map((l) => {
            const total = l.cells.reduce((a, _c, i) => a + hoursOf(`${l.key}#${i}`), 0);
            const usage = l.allocated ? (l.logged - l.cells.reduce((a, c) => a + c.hours, 0) + total) / l.allocated : 0;
            return (
              <tr key={l.key} className="border-t border-line">
                <td className="px-3 py-1">
                  {l.href ? (
                    <Link href={l.href} className="text-el hover:underline">
                      {l.label}
                    </Link>
                  ) : (
                    l.label
                  )}
                  {l.sub && <div className="text-xs text-muted">{l.sub}</div>}
                  {l.allocated > 0 && (
                    <div className={`text-xs ${usage > 1 ? 'text-red-700' : usage > 0.8 ? 'text-amber-700' : 'text-emerald-700'}`} title="Hours logged of the hours allocated to the task">
                      {Math.round(usage * l.allocated * 10) / 10} of {l.allocated} h allocated
                    </div>
                  )}
                </td>
                {l.cells.map((c, i) => (
                  <td key={days[i].day} className="px-1 py-1">
                    <input
                      className={`field-input w-full !px-1 text-center tabular-nums ${c.locked ? 'bg-gray-50 text-muted' : ''}`}
                      inputMode="decimal"
                      aria-label={`${l.label}, ${days[i].label}`}
                      disabled={!canEdit || c.locked}
                      title={c.locked ? 'Submitted or approved' : 'Hours: 1.5 or 1:30'}
                      value={values[`${l.key}#${i}`] ?? ''}
                      onChange={(e) => setValues({ ...values, [`${l.key}#${i}`]: e.target.value })}
                      onBlur={() => save(l, i)}
                      onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                    />
                  </td>
                ))}
                <td className="px-3 py-1 text-right font-medium tabular-nums">{fmt(total) || '0'}</td>
              </tr>
            );
          })}
          <tr className="border-t-2 border-line bg-gray-50 text-xs">
            <td className="px-3 py-1.5 font-medium">Day total (expected)</td>
            {days.map((d, i) => {
              const t = dayTotal(i);
              const exp = expected[i] ?? 0;
              return (
                <td key={d.day} className={`px-1 py-1.5 text-center tabular-nums ${t > exp && t > 0 ? 'font-semibold text-amber-700' : t && t < exp ? 'text-muted' : ''}`} title={t > exp ? `${fmt(t - exp)} h overtime` : undefined}>
                  {fmt(t) || '0'}
                  <span className="text-muted"> ({exp})</span>
                </td>
              );
            })}
            <td className="px-3 py-1.5 text-right font-semibold tabular-nums">
              {fmt(days.reduce((a, _d, i) => a + dayTotal(i), 0)) || '0'}
              <span className="font-normal text-muted"> ({expected.reduce((a, b) => a + b, 0)})</span>
            </td>
          </tr>
        </tbody>
      </table>
      {canEdit && options.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2 text-sm">
          <select className="field-input !py-1" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Add a line">
            <option value="">Add a line: choose a project or task…</option>
            {options
              .filter((o) => !all.some((l) => l.key === o.key))
              .map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
          </select>
          <button
            type="button"
            className="btn-secondary !py-1"
            disabled={!pick}
            onClick={() => {
              const o = options.find((x) => x.key === pick);
              if (o) setExtra([...extra, o]);
              setPick('');
            }}
          >
            Add line
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Header timer: log time from anywhere                                */
/* ------------------------------------------------------------------ */

function Ticking({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  return (
    <span className="font-mono tabular-nums">
      {Math.floor(s / 3600)}:{String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:{String(s % 60).padStart(2, '0')}
    </span>
  );
}

export function HeaderTimer({ running }: { running: { since: string; label: string } | null }) {
  const { pending, msg, run } = useRun();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  return (
    <span className="relative">
      {running ? (
        <button type="button" className="flex h-9 items-center gap-1.5 rounded-lg bg-white/15 px-2 text-xs hover:bg-white/25" title={`Running: ${running.label}. Click to stop.`} disabled={pending} onClick={() => run(() => stopTimerAction())}>
          <span className="h-2 w-2 animate-pulse rounded-full bg-red-400" />
          <Ticking since={running.since} />
          <span className="hidden sm:inline">Stop</span>
        </button>
      ) : (
        <button type="button" className="grid h-9 w-9 place-items-center rounded-lg text-lg hover:bg-white/15" title="Start a timer" aria-label="Start a timer" aria-expanded={open} onClick={() => setOpen(!open)}>
          ⏱
        </button>
      )}
      {open && !running && (
        <form
          className="absolute right-0 top-full z-50 mt-1 w-72 space-y-2 rounded-lg border border-line bg-white p-3 text-sm text-gray-900 shadow-lg"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => startTimerAction({ description: text }), (r) => r.ok && (setOpen(false), setText('')));
          }}
        >
          <label className="block text-xs text-muted">
            What are you working on?
            <input className="field-input mt-1 w-full" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Client call" autoFocus />
          </label>
          <p className="text-xs text-muted">To log time on a task or ticket, start the timer from its page.</p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={pending}>
              Start
            </button>
          </div>
        </form>
      )}
      {msg && !msg.ok && <span className="absolute right-0 top-full mt-1 w-64 rounded bg-white p-2 text-xs text-red-700 shadow">{msg.text}</span>}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Live chat console                                                   */
/* ------------------------------------------------------------------ */

export function ChatConsole({ convoId, lines, canned, open, canReply }: { convoId: string; lines: { at: string; who: string; text: string }[]; canned: { name: string; body: string }[]; open: boolean; canReply: boolean }) {
  const router = useRouter();
  const { pending, msg, run, setMsg } = useRun();
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [open, router]);
  const word = /(?:^|\s)([:/][a-z0-9-]*)$/i.exec(text)?.[1] ?? '';
  const hints = word.startsWith(':') ? canned.filter((c) => c.name.startsWith(word.slice(1).toLowerCase())).slice(0, 6) : word.startsWith('/') && !text.includes(' ') ? ['/help', '/lead', '/ticket', '/tickets', '/history', '/leave'].filter((c) => c.startsWith(word)) : [];
  return (
    <div className="flex h-[32rem] flex-col">
      <ol className="flex-1 space-y-1.5 overflow-y-auto p-4 text-sm" aria-live="polite">
        {lines.map((l, i) => (
          <li key={i} className={`flex ${l.who === 'Visitor' ? '' : 'justify-end'}`}>
            <div className={`max-w-[80%] rounded-lg px-3 py-1.5 ${l.who === 'Visitor' ? 'bg-gray-100' : l.who === 'Bot' ? 'bg-violet-50' : 'bg-el-tint'}`}>
              <div className="text-[11px] text-muted">
                {l.who} {l.at}
              </div>
              <div className="whitespace-pre-wrap">{l.text}</div>
            </div>
          </li>
        ))}
        {!lines.length && <li className="text-muted">No messages yet.</li>}
      </ol>
      {note && <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap border-t border-line bg-amber-50 px-4 py-2 text-xs">{note}</pre>}
      {canReply && open && (
        <form
          className="relative border-t border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            run(async () => {
              const r = await operatorSend(convoId, text);
              if (r.ok) {
                setText('');
                setNote(r.note ?? '');
              }
              return r;
            });
          }}
        >
          {hints.length > 0 && (
            <ul className="absolute bottom-full left-3 mb-1 w-80 rounded border border-line bg-white text-sm shadow">
              {hints.map((h) =>
                typeof h === 'string' ? (
                  <li key={h}>
                    <button type="button" className="block w-full px-3 py-1 text-left hover:bg-gray-50" onClick={() => setText(`${h} `)}>
                      {h}
                    </button>
                  </li>
                ) : (
                  <li key={h.name}>
                    <button type="button" className="block w-full px-3 py-1 text-left hover:bg-gray-50" onClick={() => setText(text.replace(/:[a-z0-9-]*$/i, h.body))}>
                      <b>:{h.name}</b> <span className="text-muted">{h.body.slice(0, 60)}</span>
                    </button>
                  </li>
                ),
              )}
            </ul>
          )}
          <div className="flex gap-2">
            <textarea
              className="field-input flex-1"
              rows={2}
              value={text}
              onChange={(e) => (setText(e.target.value), setMsg(null))}
              placeholder="Reply…  :shortcut for a canned response, /help for commands"
              aria-label="Reply"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <div className="flex flex-col gap-1">
              <button type="submit" className="btn-primary" disabled={pending}>
                Send
              </button>
              <button type="button" className="btn-secondary" disabled={pending} onClick={() => run(() => closeChatAction(convoId))}>
                Close
              </button>
            </div>
          </div>
          <Status msg={msg} />
        </form>
      )}
    </div>
  );
}

/** Refreshes the page every few seconds (queues that change on their own). */
export function AutoRefresh({ seconds = 10 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}
