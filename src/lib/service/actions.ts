'use server';

/**
 * Service actions from the Projects, Timesheets, Planning, Booking, Live Chat and Helpdesk pages
 * and from record pages: tasks and stages, the timer and the week grid, shifts, bookings, chat
 * replies and commands, what a ticket turns into, and the service settings.
 */
import { revalidatePath } from 'next/cache';
import { sql } from 'drizzle-orm';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { records } from '@/lib/db/schema';
import { objectAccess } from '@/lib/data/access';
import { notFor, recordFor } from '@/lib/data/record-guard';
import { deleteRecord, RecordError, saveRecord } from '@/lib/data/records';
import { isId, num, patchData, rawRecords, str, type CU } from '@/lib/finance/system';
import type { ActionResult } from '@/lib/sales/actions';
import { isDay, patchService, type Result } from './common';
import { istDay } from '@/lib/india';

async function run(fn: () => Promise<Result>): Promise<ActionResult> {
  try {
    const r = await fn();
    if (r.ok) revalidatePath('/app', 'layout');
    return r.ok ? { ok: true, message: r.message, href: r.href } : r;
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors).join('; ') || e.message };
    if (e instanceof Error && /not found/i.test(e.message)) return { ok: false, error: e.message };
    throw e;
  }
}
const bad = (error = 'Invalid request'): ActionResult => ({ ok: false, error });
async function can(object: string, what: 'read' | 'edit' | 'create' = 'edit') {
  const cu = await requireUser();
  return { cu, ok: objectAccess(cu, object)[what] };
}
const field = (v: unknown, k: string) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : v);

/* ------------------------------------------------------------------ */
/* Projects and tasks                                                  */
/* ------------------------------------------------------------------ */

/** A task typed on the board: "Title #tag @name 3h !". */
export async function quickTask(projectId: string, text: string, stageId?: string): Promise<ActionResult> {
  const { cu, ok } = await can('ProjectTask', 'create');
  if (!ok || !isId(projectId)) return bad('You can’t add tasks');
  const no = await notFor(cu, 'read', ['Project', projectId]);
  if (no) return no;
  const { parseQuickTask } = await import('./projects');
  const q = await parseQuickTask(cu.org.id, text);
  if (!q.name) return bad('Type the task');
  return run(async () => {
    const { id } = await saveRecord(cu, 'ProjectTask', null, { name: q.name.slice(0, 255), project: projectId, stage: isId(stageId) ? stageId : undefined, tags: q.tags.join(', ') || undefined, estimatedHours: q.hours, priority: q.priority, dueDate: q.due, assignedTo: q.assignee });
    return { ok: true, message: `Added${q.unknownHandle ? ` (nobody called @${q.unknownHandle})` : ''}`, id };
  });
}

/** A card dropped in a column (and before another card). */
export async function moveTask(taskId: string, stageId: string, beforeId?: string): Promise<ActionResult> {
  const { cu, ok } = await can('ProjectTask');
  if (!ok || !isId(taskId) || !isId(stageId)) return bad();
  return run(async () => {
    const t = await recordFor(cu, 'ProjectTask', taskId, 'edit');
    if (!t) return { ok: false, error: 'Task not found' };
    const peers = (await rawRecords(cu.org.id, 'ProjectTask', sql`${records.data}->>'stage' = ${stageId}`, 2000)).filter((x) => x.id !== taskId).sort((a, b) => num(a.data.sequence) - num(b.data.sequence));
    const i = isId(beforeId) ? peers.findIndex((p) => p.id === beforeId) : -1;
    const seq = i < 0 ? num(peers[peers.length - 1]?.data.sequence) + 10 : i === 0 ? num(peers[0].data.sequence) - 10 : (num(peers[i - 1].data.sequence) + num(peers[i].data.sequence)) / 2;
    if (t.data.stage === stageId) await patchData(cu.org.id, taskId, { sequence: seq });
    else await saveRecord(cu, 'ProjectTask', taskId, { stage: stageId, sequence: seq });
    return { ok: true, message: 'Moved' };
  });
}

/** Dates from the Gantt chart or the calendar (a bar dragged or stretched). */
export async function setTaskDates(taskId: string, start: string, due: string): Promise<ActionResult> {
  const { cu, ok } = await can('ProjectTask');
  if (!ok || !isId(taskId) || (!isDay(start) && start) || !isDay(due)) return bad();
  return run(async () => {
    await saveRecord(cu, 'ProjectTask', taskId, { ...(isDay(start) ? { startDate: start } : {}), dueDate: due });
    return { ok: true, message: `Due ${due}` };
  });
}

export async function addStage(projectId: string, input: string | { name?: string }): Promise<ActionResult> {
  const { cu, ok } = await can('ProjectStage', 'create');
  const name = str(field(input, 'name')).slice(0, 80);
  if (!ok || !name) return bad('Name the stage');
  return run(async () => {
    const { stagesOf, personalStages } = await import('./projects');
    const stages = isId(projectId) ? await stagesOf(cu.org.id, projectId) : await personalStages(cu.org.id, cu.user.id);
    await saveRecord(cu, 'ProjectStage', null, { name, project: isId(projectId) ? projectId : undefined, sequence: num(stages[stages.length - 1]?.data.sequence) + 10, isDone: /^(done|finished|closed)$/i.test(name) });
    return { ok: true, message: 'Stage added' };
  });
}

export async function setStage(stageId: string, input: { name?: string; folded?: boolean; isDone?: boolean; delete?: boolean; left?: boolean }): Promise<ActionResult> {
  const { cu, ok } = await can('ProjectStage');
  if (!ok || !isId(stageId)) return bad();
  return run(async () => {
    const s = await recordFor(cu, 'ProjectStage', stageId, 'edit');
    if (!s) return { ok: false, error: 'Stage not found' };
    if (input.delete) {
      const tasks = await rawRecords(cu.org.id, 'ProjectTask', sql`${records.data}->>'stage' = ${stageId}`, 1);
      if (tasks.length) return { ok: false, error: 'Move its tasks to another stage first' };
      await deleteRecord(cu, 'ProjectStage', stageId);
      return { ok: true, message: 'Stage removed' };
    }
    if (input.left !== undefined) {
      const { stagesOf, personalStages } = await import('./projects');
      const list = isId(s.data.project) ? await stagesOf(cu.org.id, str(s.data.project)) : await personalStages(cu.org.id, cu.user.id);
      const i = list.findIndex((x) => x.id === stageId);
      const j = input.left ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= list.length) return { ok: true, message: 'Already there' };
      await patchData(cu.org.id, stageId, { sequence: num(list[j].data.sequence) });
      await patchData(cu.org.id, list[j].id, { sequence: num(s.data.sequence) });
      return { ok: true, message: 'Moved' };
    }
    await saveRecord(cu, 'ProjectStage', stageId, { ...(str(input.name) ? { name: str(input.name).slice(0, 80) } : {}), ...(input.folded !== undefined ? { folded: Boolean(input.folded) } : {}), ...(input.isDone !== undefined ? { isDone: Boolean(input.isDone) } : {}) });
    return { ok: true, message: 'Saved' };
  });
}

/** Batch actions on tasks from the list view. */
export async function batchTasks(ids: string[], input: { status?: string; assignedTo?: string; priority?: string; archived?: boolean; dueDate?: string; delete?: boolean }): Promise<ActionResult> {
  const { cu, ok } = await can('ProjectTask');
  const list = (Array.isArray(ids) ? ids : []).filter(isId).slice(0, 500);
  if (!ok || !list.length) return bad('Choose tasks');
  if (input.delete && !objectAccess(cu, 'ProjectTask').delete) return bad('You can’t delete tasks');
  return run(async () => {
    let n = 0;
    const errors: string[] = [];
    for (const id of list) {
      try {
        if (input.delete) await deleteRecord(cu, 'ProjectTask', id);
        else {
          const patch: Record<string, unknown> = {};
          if (str(input.status)) patch.status = str(input.status);
          if (input.assignedTo !== undefined) patch.assignedTo = isId(input.assignedTo) ? input.assignedTo : null;
          if (str(input.priority)) patch.priority = str(input.priority);
          if (input.archived !== undefined) patch.archived = Boolean(input.archived);
          if (isDay(input.dueDate)) patch.dueDate = input.dueDate;
          if (!Object.keys(patch).length) return { ok: false, error: 'Nothing to change' };
          await saveRecord(cu, 'ProjectTask', id, patch);
        }
        n++;
      } catch (e) {
        if (!(e instanceof RecordError)) throw e;
        errors.push(Object.values(e.fieldErrors)[0] ?? e.message);
      }
    }
    return n ? { ok: true, message: `${n} task${n === 1 ? '' : 's'} ${input.delete ? 'deleted' : 'changed'}${errors.length ? `; ${errors.length} not: ${errors[0]}` : ''}` } : { ok: false, error: errors[0] ?? 'Nothing changed' };
  });
}

/** Someone's own board: a task moved to one of their stages (private to them). */
export async function movePersonal(taskId: string, stageId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!isId(taskId) || !isId(stageId)) return bad();
  const s = await recordFor(cu, 'ProjectStage', stageId);
  if (!s || s.ownerId !== cu.user.id || isId(s.data.project)) return bad('Not your stage');
  const t = await recordFor(cu, 'ProjectTask', taskId);
  if (!t || t.data.assignedTo !== cu.user.id) return bad('Only your tasks');
  await patchData(cu.org.id, taskId, { [`_my_${cu.user.id.replace(/-/g, '')}`]: stageId });
  revalidatePath('/app', 'layout');
  return { ok: true, message: 'Moved' };
}

export async function taskToTicketAction(taskId: string): Promise<ActionResult> {
  const { cu, ok } = await can('Ticket', 'create');
  if (!ok || !isId(taskId)) return bad('You can’t make tickets');
  const no = await notFor(cu, 'read', ['ProjectTask', taskId]);
  if (no) return no;
  const { taskToTicket } = await import('./projects');
  return run(() => taskToTicket(cu, taskId));
}

export async function projectFromSalesOrderAction(soId: string): Promise<ActionResult> {
  const { cu, ok } = await can('Project', 'create');
  if (!ok || !isId(soId)) return bad('You can’t make projects');
  const no = await notFor(cu, 'read', ['SalesOrder', soId]);
  if (no) return no;
  const { projectFromSalesOrder } = await import('./projects');
  return run(() => projectFromSalesOrder(cu, soId));
}

export async function salesOrderFromProjectAction(projectId: string): Promise<ActionResult> {
  const { cu, ok } = await can('SalesOrder', 'create');
  if (!ok || !isId(projectId)) return bad('You can’t make sales orders');
  const no = await notFor(cu, 'read', ['Project', projectId]);
  if (no) return no;
  const { salesOrderFromProject } = await import('./projects');
  return run(() => salesOrderFromProject(cu, projectId));
}

export async function invoiceProjectAction(projectId: string): Promise<ActionResult> {
  const { cu, ok } = await can('Invoice', 'create');
  if (!ok || !isId(projectId)) return bad('You can’t make invoices');
  const no = await notFor(cu, 'read', ['Project', projectId]);
  if (no) return no;
  const { invoiceProject } = await import('./projects');
  return run(() => invoiceProject(cu, projectId));
}

export async function postProjectUpdate(projectId: string, input: { status?: string; summary?: string; name?: string }): Promise<ActionResult> {
  const { cu, ok } = await can('ProjectUpdate', 'create');
  if (!ok || !isId(projectId)) return bad('You can’t post updates');
  const no = await notFor(cu, 'read', ['Project', projectId]);
  if (no) return no;
  const { writeUpdate } = await import('./projects');
  return run(() => writeUpdate(cu, projectId, input ?? {}));
}

/* ------------------------------------------------------------------ */
/* Timesheets                                                          */
/* ------------------------------------------------------------------ */

export async function startTimerAction(on: { task?: string; ticket?: string; project?: string; jobCard?: string; description?: string }): Promise<ActionResult> {
  const { cu, ok } = await can('Timesheet', 'create');
  if (!ok) return bad('You can’t log time');
  const no = await notOn(cu, on);
  if (no) return no;
  const { startTimer } = await import('./timesheets');
  return run(() => startTimer(cu, on ?? {}));
}

export async function stopTimerAction(input?: string | { description?: string }): Promise<ActionResult> {
  const cu = await requireUser();
  const { stopTimer } = await import('./timesheets');
  return run(() => stopTimer(cu, str(field(input, 'description'))));
}

/** Time is logged only on work this person can see. */
const notOn = (cu: CU, on: { task?: string; ticket?: string; project?: string; jobCard?: string } | undefined) =>
  notFor(cu, 'read', ...([['ProjectTask', on?.task], ['Ticket', on?.ticket], ['Project', on?.project], ['JobCard', on?.jobCard]] as [string, unknown][]).filter(([, id]) => isId(id)));

/** Logs time straight away on a task, ticket or job (no timer). */
export async function logTime(on: { task?: string; ticket?: string; project?: string; jobCard?: string }, input: { hours?: string | number; day?: string; description?: string }): Promise<ActionResult> {
  const { cu, ok } = await can('Timesheet', 'create');
  if (!ok) return bad('You can’t log time');
  const no = await notOn(cu, on);
  if (no) return no;
  const { employeeOfUser } = await import('@/lib/hr/common');
  const { parseHours, tsSettings } = await import('./common');
  const emp = await employeeOfUser(cu.org.id, cu.user.id);
  if (!emp) return bad('You need an employee record (People app) to log time');
  const h = parseHours(input?.hours, tsSettings(cu.org.settings).unit ?? 'hours');
  if (!h || h <= 0) return bad('Enter the time, e.g. 1:30 or 1.5');
  return run(async () => {
    const task = isId(on?.task) ? await recordFor(cu, 'ProjectTask', on.task) : null;
    const ticket = isId(on?.ticket) ? await recordFor(cu, 'Ticket', on.ticket) : null;
    await saveRecord(cu, 'Timesheet', null, { employee: emp.id, workDate: isDay(input?.day) ? input.day : istDay(), project: isId(on?.project) ? on.project : undefined, task: task?.id, ticket: ticket?.id, jobCard: isId(on?.jobCard) ? on.jobCard : undefined, hours: h, status: 'Draft', billable: ticket ? ticket.data.billable === true : undefined, description: str(input?.description).slice(0, 255) || task?.name || (ticket ? str(ticket.data.subject) : undefined) });
    return { ok: true, message: `${Math.round(h * 100) / 100} h logged` };
  });
}

export async function setGridCell(employeeId: string, day: string, rowKey: string, hours: string): Promise<ActionResult> {
  const { cu, ok } = await can('Timesheet');
  if (!ok || !isId(employeeId) || !isDay(day)) return bad();
  const [project, task, ticket] = str(rowKey).split('|');
  const { employeeOfUser } = await import('@/lib/hr/common');
  const me = await employeeOfUser(cu.org.id, cu.user.id);
  if (me?.id !== employeeId && !hasSystemPermission(cu, 'modifyAllData') && !objectAccess(cu, 'Timesheet').modifyAll) return bad('You can only fill your own timesheet');
  const no = await notOn(cu, { project, task, ticket });
  if (no) return no;
  const { setGridHours } = await import('./timesheets');
  return run(() => setGridHours(cu, { employee: employeeId, day, project: isId(project) ? project : undefined, task: isId(task) ? task : undefined, ticket: isId(ticket) ? ticket : undefined, hours: str(hours) }));
}

export async function submitWeekAction(employeeId: string, monday: string): Promise<ActionResult> {
  const { cu, ok } = await can('Timesheet');
  if (!ok || !isId(employeeId) || !isDay(monday)) return bad();
  const { submitWeek } = await import('./timesheets');
  return run(() => submitWeek(cu, employeeId, monday));
}

export async function decideWeekAction(employeeIds: string[], monday: string, approve: boolean): Promise<ActionResult> {
  const cu = await requireUser();
  if (!isDay(monday)) return bad();
  const { decideWeek } = await import('./timesheets');
  return run(() => decideWeek(cu, Array.isArray(employeeIds) ? employeeIds : [], monday, Boolean(approve)));
}

/* ------------------------------------------------------------------ */
/* Planning                                                            */
/* ------------------------------------------------------------------ */

export async function moveShiftAction(id: string, day: string, group: string, key: string): Promise<ActionResult> {
  const { cu, ok } = await can('Shift');
  if (!ok || !isId(id) || !['employee', 'role', 'project'].includes(group)) return bad('You can’t change shifts');
  const no = await notFor(cu, 'edit', ['Shift', id]);
  if (no) return no;
  const { moveShift } = await import('./planning');
  return run(() => moveShift(cu, id, { day, group: group as 'employee', key: str(key) }));
}

export async function shiftFromTemplateAction(input: { template?: string; day?: string; employee?: string }): Promise<ActionResult> {
  const { cu, ok } = await can('Shift', 'create');
  if (!ok) return bad('You can’t plan shifts');
  const { shiftFromTemplate } = await import('./planning');
  return run(() => shiftFromTemplate(cu, str(input?.template), str(input?.day), str(input?.employee) || undefined));
}

export async function copyWeekAction(monday: string): Promise<ActionResult> {
  const { cu, ok } = await can('Shift', 'create');
  if (!ok || !isDay(monday)) return bad('You can’t plan shifts');
  const { copyPreviousWeek } = await import('./planning');
  return run(() => copyPreviousWeek(cu, monday));
}

export async function repeatShiftAction(id: string, input: { every?: string; times?: number }): Promise<ActionResult> {
  const { cu, ok } = await can('Shift', 'create');
  if (!ok || !isId(id)) return bad('You can’t plan shifts');
  const no = await notFor(cu, 'read', ['Shift', id]);
  if (no) return no;
  const { repeatShift } = await import('./planning');
  return run(() => repeatShift(cu, id, input?.every === 'day' ? 'day' : 'week', num(input?.times) || 4));
}

export async function sendScheduleAction(from: string, days: number): Promise<ActionResult> {
  const { cu, ok } = await can('Shift');
  if (!ok || !isDay(from)) return bad('You can’t send schedules');
  const { sendSchedule } = await import('./planning');
  return run(() => sendSchedule(cu, from, Math.min(31, Math.max(1, num(days) || 7))));
}

export async function takeOpenShiftAction(id: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!isId(id)) return bad();
  const { takeOpenShift } = await import('./planning');
  return run(() => takeOpenShift(cu, id));
}

export async function giveUpShiftAction(id: string, input?: string | { reason?: string }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!isId(id)) return bad();
  const { giveUpShift } = await import('./planning');
  return run(() => giveUpShift(cu, id, str(field(input, 'reason'))));
}

export async function planJobCardAction(jobCardId: string, input: { employee?: string; day?: string; start?: string; hours?: number }): Promise<ActionResult> {
  const { cu, ok } = await can('Shift', 'create');
  if (!ok || !isId(jobCardId)) return bad('You can’t plan visits');
  const no = await notFor(cu, 'read', ['JobCard', jobCardId]);
  if (no) return no;
  const { planJobCard } = await import('./planning');
  return run(() => planJobCard(cu, jobCardId, input ?? {}));
}

/* ------------------------------------------------------------------ */
/* Booking                                                             */
/* ------------------------------------------------------------------ */

export async function setAppointmentStatus(id: string, status: string): Promise<ActionResult> {
  const { cu, ok } = await can('Appointment');
  if (!ok || !isId(id) || !['Confirmed', 'Completed', 'No-show', 'Cancelled'].includes(status)) return bad();
  return run(async () => {
    await saveRecord(cu, 'Appointment', id, { status });
    return { ok: true, message: status };
  });
}

/* ------------------------------------------------------------------ */
/* Live chat                                                           */
/* ------------------------------------------------------------------ */

export async function operatorSend(convoId: string, text: string): Promise<ActionResult & { note?: string }> {
  const { cu, ok } = await can('ChatConversation');
  if (!ok || !isId(convoId)) return bad('You can’t answer chats');
  const no = await notFor(cu, 'edit', ['ChatConversation', convoId]);
  if (no) return no;
  const { operatorSays } = await import('./livechat');
  try {
    const r = await operatorSays(cu, convoId, text);
    if (r.ok) revalidatePath('/app', 'layout');
    return r.ok ? { ok: true, message: r.message, href: r.href, note: r.note } : r;
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors).join('; ') || e.message };
    throw e;
  }
}

export async function closeChatAction(convoId: string): Promise<ActionResult> {
  const { cu, ok } = await can('ChatConversation');
  if (!ok || !isId(convoId)) return bad();
  const no = await notFor(cu, 'edit', ['ChatConversation', convoId]);
  if (no) return no;
  const { closeChat } = await import('./livechat');
  return run(() => closeChat(cu, convoId));
}

/* ------------------------------------------------------------------ */
/* Helpdesk                                                            */
/* ------------------------------------------------------------------ */

export async function ticketAction(id: string, what: 'credit' | 'return' | 'repair' | 'visit' | 'coupon' | 'invoice', input?: { amount?: number; percent?: number; days?: number; product?: string }): Promise<ActionResult> {
  const object = { credit: 'CreditNote', return: 'ReturnOrder', repair: 'RepairOrder', visit: 'JobCard', coupon: 'Promotion', invoice: 'Invoice' }[what];
  const cu = await requireUser();
  if (!object || !isId(id) || !objectAccess(cu, object).create || !objectAccess(cu, 'Ticket').edit) return bad('You can’t do this');
  const no = await notFor(cu, 'edit', ['Ticket', id]);
  if (no) return no;
  const h = await import('./helpdesk');
  return run(() => {
    switch (what) {
      case 'credit':
        return h.ticketToCreditNote(cu, id, num(input?.amount));
      case 'return':
        return h.ticketToReturn(cu, id);
      case 'repair':
        return h.ticketToRepair(cu, id, str(input?.product) || undefined);
      case 'visit':
        return h.ticketToJobCard(cu, id);
      case 'coupon':
        return h.ticketCoupon(cu, id, { percent: num(input?.percent), amount: num(input?.amount), days: num(input?.days) });
      case 'invoice':
        return h.invoiceTicketTime(cu, id);
    }
  });
}

/** A reply to the customer of a ticket (canned responses expand); the first one counts as the first response. */
export async function replyToTicket(id: string, input: { text?: string; channel?: string }): Promise<ActionResult> {
  const { cu, ok } = await can('Ticket');
  if (!ok || !isId(id)) return bad();
  const text0 = str(input?.text);
  if (!text0) return bad('Write the reply');
  return run(async () => {
    const t = await recordFor(cu, 'Ticket', id, 'edit');
    if (!t) return { ok: false, error: 'Ticket not found' };
    const { expandCanned } = await import('./livechat');
    const { messageCustomer, reachOf } = await import('./helpdesk');
    const text = await expandCanned(cu.org.id, text0, 'Tickets');
    const to = await reachOf(cu.org.id, t.data);
    const channel = ['Email', 'SMS', 'WhatsApp'].includes(str(input?.channel)) ? str(input.channel) : 'Email';
    const sent = await messageCustomer(cu, channel, to, `Re: ${t.name} ${str(t.data.subject)}`, `${text}\n\n${cu.user.name}\n${cu.org.name}`, { object: 'Ticket', id });
    const patch: Record<string, unknown> = {};
    if (!str(t.data.firstResponseAt)) patch.firstResponseAt = new Date().toISOString();
    if (['New', 'Assigned'].includes(str(t.data.status))) patch.status = 'In Progress';
    if (Object.keys(patch).length) await saveRecord(cu, 'Ticket', id, patch);
    return { ok: true, message: sent };
  });
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export async function saveServiceSettings(input: { unit?: string; roundMinutes?: number; roundUp?: boolean | string; lockBefore?: string; lockApproved?: boolean | string; remindDay?: number; remindApproversDay?: number; billingTarget?: number; startOnCheckIn?: boolean | string }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication')) return bad('Only administrators can change this');
  const yes = (v: unknown) => v === true || v === 'yes' || v === 'on' || v === 'true';
  const day = (v: unknown) => Math.min(7, Math.max(0, Math.round(num(v))));
  if (str(input?.lockBefore) && !isDay(input.lockBefore)) return bad('Lock date: YYYY-MM-DD');
  await patchService(cu.org.id, (m) => ({
    ...m,
    timesheet: {
      unit: input?.unit === 'days' ? 'days' : 'hours',
      roundMinutes: [0, 5, 6, 10, 15, 30, 60].includes(num(input?.roundMinutes)) ? num(input?.roundMinutes) : 0,
      roundUp: yes(input?.roundUp),
      lockBefore: isDay(input?.lockBefore) ? input.lockBefore : undefined,
      lockApproved: yes(input?.lockApproved),
      remindDay: day(input?.remindDay),
      remindApproversDay: day(input?.remindApproversDay),
      billingTarget: Math.min(100, Math.max(0, num(input?.billingTarget))) || undefined,
      startOnCheckIn: yes(input?.startOnCheckIn),
    },
  }));
  revalidatePath('/app', 'layout');
  revalidatePath('/setup', 'layout');
  return { ok: true, message: 'Saved' };
}

export type { CU };
