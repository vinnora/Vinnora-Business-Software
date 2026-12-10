/**
 * What the service pages show, shaped from raw records: task cards and list rows, holidays in a
 * period, and parsed chat transcripts. Server-only.
 */
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { isId, num, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import type { BoardCard, ChartBar, ListTask } from '@/components/service/service-ui';
import { addDays, usersById } from './common';

export const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

export async function taskPeople(orgId: string, tasks: RawRecord[]) {
  return usersById(orgId, tasks.map((t) => t.data.assignedTo));
}

const blockedOf = (t: RawRecord, byId: Map<string, RawRecord>) => str(t.data.status) === 'Blocked' || (isId(t.data.dependsOn) && str(byId.get(str(t.data.dependsOn))?.data.status) !== 'Done' && byId.has(str(t.data.dependsOn)));

export async function toCards(orgId: string, tasks: RawRecord[], o: { appHref: string; stageOf: (t: RawRecord) => string; projectNames?: Map<string, string>; logged: Map<string, number> }): Promise<BoardCard[]> {
  const people = await taskPeople(orgId, tasks);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const subs = new Map<string, number>();
  for (const t of tasks) if (isId(t.data.parentTask)) subs.set(str(t.data.parentTask), (subs.get(str(t.data.parentTask)) ?? 0) + 1);
  const now = today();
  return tasks
    .slice()
    .sort((a, b) => num(a.data.sequence) - num(b.data.sequence) || str(a.data.dueDate || '9').localeCompare(str(b.data.dueDate || '9')))
    .map((t) => ({
      id: t.id,
      name: t.name,
      stage: o.stageOf(t),
      href: `${o.appHref}/ProjectTask/${t.id}`,
      assignee: people.get(str(t.data.assignedTo))?.name ?? '',
      due: str(t.data.dueDate),
      overdue: Boolean(str(t.data.dueDate)) && str(t.data.dueDate) < now && str(t.data.status) !== 'Done',
      blocked: blockedOf(t, byId),
      priority: str(t.data.priority),
      tags: str(t.data.tags).split(',').map((x) => x.trim()).filter(Boolean),
      hours: num(t.data.estimatedHours),
      logged: o.logged.get(t.id) ?? 0,
      milestone: t.data.isMilestone === true,
      subtasks: subs.get(t.id) ?? 0,
      project: o.projectNames?.get(str(t.data.project)),
    }));
}

/** Tasks with their sub-tasks right under them. */
export async function toList(orgId: string, tasks: RawRecord[], o: { appHref: string; projectNames: Map<string, string>; logged: Map<string, number> }): Promise<ListTask[]> {
  const people = await taskPeople(orgId, tasks);
  const ids = new Set(tasks.map((t) => t.id));
  const kids = new Map<string, RawRecord[]>();
  for (const t of tasks) if (isId(t.data.parentTask) && ids.has(str(t.data.parentTask))) kids.set(str(t.data.parentTask), [...(kids.get(str(t.data.parentTask)) ?? []), t]);
  const out: ListTask[] = [];
  const now = today();
  const add = (t: RawRecord, depth: number) => {
    out.push({
      id: t.id,
      name: t.name,
      href: `${o.appHref}/ProjectTask/${t.id}`,
      project: o.projectNames.get(str(t.data.project)) ?? '',
      status: str(t.data.status) + (t.data.archived ? ' (archived)' : ''),
      assignee: people.get(str(t.data.assignedTo))?.name ?? '',
      due: str(t.data.dueDate),
      overdue: Boolean(str(t.data.dueDate)) && str(t.data.dueDate) < now && str(t.data.status) !== 'Done',
      priority: str(t.data.priority),
      hours: num(t.data.estimatedHours),
      logged: o.logged.get(t.id) ?? 0,
      tags: str(t.data.tags),
      depth,
    });
    if (depth < 4) for (const k of kids.get(t.id) ?? []) add(k, depth + 1);
  };
  const sorted = tasks.slice().sort((a, b) => str(a.data.dueDate || '9').localeCompare(str(b.data.dueDate || '9')) || a.name.localeCompare(b.name));
  for (const t of sorted) if (!(isId(t.data.parentTask) && ids.has(str(t.data.parentTask)))) add(t, 0);
  return out;
}

/** Hours logged per task. */
export async function loggedByTask(orgId: string, taskIds: string[]): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  if (!taskIds.length) return m;
  for (const s of await rawRecords(orgId, 'Timesheet', sql`${records.data}->>'task' = any(${`{${taskIds.join(',')}}`}::text[])`, 100000)) m.set(str(s.data.task), (m.get(str(s.data.task)) ?? 0) + num(s.data.hours));
  return m;
}

/** Company holidays in a period (department-wide ones count too). */
export async function holidaysIn(orgId: string, from: string, to: string): Promise<Set<string>> {
  const list = await rawRecords(orgId, 'PublicHoliday', sql`${records.data}->>'holidayDate' <= ${to} and coalesce(${records.data}->>'toDate', ${records.data}->>'holidayDate') >= ${from} and ${records.data}->>'dayType' = 'Public Holiday'`, 500);
  const out = new Set<string>();
  for (const h of list) for (let d = str(h.data.holidayDate), i = 0; d <= (str(h.data.toDate) || str(h.data.holidayDate)) && i < 60; d = addDays(d, 1), i++) out.add(d);
  return out;
}

export const daysFrom = (from: string, n: number, holidays: Set<string>) =>
  Array.from({ length: n }, (_, i) => {
    const day = addDays(from, i);
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    return { day, label: new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: n > 10 ? 'short' : undefined, weekday: n <= 10 ? 'short' : undefined, timeZone: 'UTC' }), off: dow === 0 || holidays.has(day) };
  });

export const dayIndex = (from: string, day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

export function taskTone(t: RawRecord): ChartBar['tone'] {
  const s = str(t.data.status);
  if (s === 'Done') return 'green';
  if (s === 'Blocked') return 'amber';
  if (t.data.isMilestone === true) return 'purple';
  if (str(t.data.dueDate) && str(t.data.dueDate) < today()) return 'red';
  return s === 'In Progress' || s === 'In Review' ? 'blue' : 'grey';
}

/** "[10:42 am] Visitor: hello" lines of a chat transcript. */
export function transcriptLines(text: string) {
  const out: { at: string; who: string; text: string }[] = [];
  for (const raw of str(text).split('\n')) {
    const m = /^\[([^\]]{1,40})\]\s([^:]{1,60}):\s?(.*)$/.exec(raw);
    if (m) out.push({ at: m[1], who: m[2], text: m[3] });
    else if (out.length) out[out.length - 1].text += `\n${raw}`;
    else if (raw.trim()) out.push({ at: '', who: 'Note', text: raw });
  }
  return out;
}

/** The current time, for server components (kept out of render bodies for the purity rule). */
export const nowMs = () => Date.now();
