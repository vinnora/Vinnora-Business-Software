/**
 * Projects and tasks: board stages, quick entry with shortcuts, sub-tasks, dependencies that move
 * later tasks, recurring tasks, task → ticket, sales order ↔ project, invoicing hours and
 * milestones, profitability, burndown and status updates. Server-only.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { objects, records } from '@/lib/db/schema';
import { getRecord, saveRecord } from '@/lib/data/records';
import { isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { addDays, activeUsers, appOrigin, emailUsers, isDay, type Result, type Values } from './common';

export const DEFAULT_STAGES: { name: string; isDone?: boolean }[] = [{ name: 'To Do' }, { name: 'In Progress' }, { name: 'In Review' }, { name: 'Done', isDone: true }];
const STATUS_VALUES = ['To Do', 'In Progress', 'In Review', 'Blocked', 'Done'];

/* ------------------------------------------------------------------ */
/* Stages                                                              */
/* ------------------------------------------------------------------ */

export async function stagesOf(orgId: string, projectId: string): Promise<RawRecord[]> {
  const list = await rawRecords(orgId, 'ProjectStage', sql`${records.data}->>'project' = ${projectId}`, 100);
  return list.sort((a, b) => num(a.data.sequence) - num(b.data.sequence) || a.name.localeCompare(b.name));
}

/** The project's stages, made from the defaults the first time. */
export async function ensureStages(cu: CU, projectId: string): Promise<RawRecord[]> {
  const have = await stagesOf(cu.org.id, projectId);
  if (have.length) return have;
  for (const [i, s] of DEFAULT_STAGES.entries()) await saveRecord(cu, 'ProjectStage', null, { name: s.name, project: projectId, sequence: (i + 1) * 10, isDone: Boolean(s.isDone) }, { quiet: true, skipDuplicateCheck: true });
  return stagesOf(cu.org.id, projectId);
}

/** Someone's own board stages (My Tasks): stages without a project that they own. */
export async function personalStages(orgId: string, userId: string) {
  const list = await rawRecords(orgId, 'ProjectStage', sql`coalesce(${records.data}->>'project', '') = '' and ${records.ownerId} = ${userId}`, 50);
  return list.sort((a, b) => num(a.data.sequence) - num(b.data.sequence));
}

/* ------------------------------------------------------------------ */
/* Quick entry                                                         */
/* ------------------------------------------------------------------ */

/**
 * "Fix the login page #bug #web @asha 3h !" → title, tags bug, web, assigned to the user whose name
 * starts with asha, 3 hours allocated, high priority (!! urgent). Also: 30m, 1.5h, "due 2026-12-20".
 */
export async function parseQuickTask(orgId: string, text: string) {
  let t = ` ${str(text)} `;
  const tags: string[] = [];
  t = t.replace(/\s#([\p{L}\p{N}_-]+)/gu, (_, tag: string) => (tags.push(tag), ' '));
  let hours: number | undefined;
  t = t.replace(/\s(\d+(?:\.\d+)?)(h|m)(?=\s)/gi, (_, n: string, u: string) => ((hours = u.toLowerCase() === 'm' ? Number(n) / 60 : Number(n)), ' '));
  let priority: string | undefined;
  t = t.replace(/\s(!{1,3})(?=\s)/g, (_, b: string) => ((priority = b.length > 1 ? 'Urgent' : 'High'), ' '));
  let due: string | undefined;
  t = t.replace(/\sdue[: ](\d{4}-\d{2}-\d{2})(?=\s)/i, (_, d: string) => ((due = d), ' '));
  const handles: string[] = [];
  t = t.replace(/\s@([\p{L}\p{N}._-]+)/gu, (_, h: string) => (handles.push(h.toLowerCase()), ' '));
  let assignee: string | undefined;
  if (handles.length) {
    const people = await activeUsers(orgId);
    const h = handles[0];
    assignee = (people.find((u) => u.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(h))) ?? people.find((u) => u.email.toLowerCase().startsWith(h)))?.id;
  }
  return { name: t.replace(/\s+/g, ' ').trim(), tags, hours, priority, due, assignee, unknownHandle: handles.length && !assignee ? handles[0] : undefined };
}

/* ------------------------------------------------------------------ */
/* Rules                                                               */
/* ------------------------------------------------------------------ */

export async function taskBeforeSave(cu: CU, id: string | null, next: Values, isNew: boolean, before: Values | null, errors: Record<string, string>) {
  const orgId = cu.org.id;
  const changed = (k: string) => !before || str(before[k]) !== str(next[k]);
  // Stage ↔ status: the board moves the stage, other screens the status; each follows the other.
  if (isId(next.stage) && changed('stage')) {
    const stage = await rawRecord(orgId, 'ProjectStage', next.stage);
    if (stage && isId(stage.data.project) && stage.data.project !== next.project) errors.stage ||= 'That stage belongs to another project';
    else if (stage) next.status = stage.data.isDone ? 'Done' : STATUS_VALUES.includes(stage.name) ? stage.name : str(next.status) === 'Done' || !str(next.status) ? 'In Progress' : next.status;
  } else if (isId(next.project) && (changed('status') || (isNew && !isId(next.stage)))) {
    const stages = await stagesOf(orgId, str(next.project));
    const target = str(next.status) === 'Done' ? stages.find((s) => s.data.isDone) : stages.find((s) => s.name === str(next.status)) ?? (isNew ? stages.find((s) => !s.data.isDone) : undefined);
    if (target) next.stage = target.id;
  }
  if (str(next.status) === 'Done' && !next.doneAt) next.doneAt = new Date().toISOString();
  if (str(next.status) !== 'Done' && next.doneAt) next.doneAt = null;
  // A task can't wait for itself, nor for a task that (in turn) waits for it.
  if (isId(next.dependsOn) && changed('dependsOn')) {
    let cur = str(next.dependsOn);
    for (let i = 0; i < 50 && isId(cur); i++) {
      if (cur === id) {
        errors.dependsOn ||= 'That would make the tasks wait for each other';
        break;
      }
      cur = str((await rawRecord(orgId, 'ProjectTask', cur))?.data.dependsOn);
    }
    const dep = await rawRecord(orgId, 'ProjectTask', next.dependsOn);
    // Starts after the task it waits for.
    const depEnd = str(dep?.data.dueDate);
    if (isDay(depEnd) && (!isDay(next.startDate) || str(next.startDate) <= depEnd)) {
      const len = isDay(next.startDate) && isDay(next.dueDate) ? (Date.parse(str(next.dueDate)) - Date.parse(str(next.startDate))) / 86400000 : 0;
      next.startDate = addDays(depEnd, 1);
      if (isDay(next.dueDate) || len) next.dueDate = addDays(str(next.startDate), Math.max(0, len));
    }
  }
  if (isId(next.parentTask) && (next.parentTask === id)) errors.parentTask ||= 'A task can’t be its own sub-task';
  if (isDay(next.startDate) && isDay(next.dueDate) && str(next.dueDate) < str(next.startDate)) errors.dueDate ||= 'Due before it starts';
}

export async function taskAfterSave(cu: CU, id: string, saved: Values, isNew: boolean, before: Values | null) {
  const orgId = cu.org.id;
  const changed = (k: string) => !before || str(before[k]) !== str(saved[k]);
  // Later tasks move with this one when its due date moves.
  if (!isNew && changed('dueDate') && isDay(saved.dueDate)) await rescheduleDependents(cu, id, str(saved.dueDate), new Set([id]));
  if (changed('status') && str(saved.status) === 'Done') {
    await repeatTask(cu, saved);
    // Someone waiting for this one: tell them they can start.
    const waiting = await rawRecords(orgId, 'ProjectTask', sql`${records.data}->>'dependsOn' = ${id}`, 100);
    const who = waiting.map((w) => w.data.assignedTo).filter(isId);
    if (who.length) await emailUsers(cu, who, `You can start: ${str(saved.name)} is done`, `${waiting.map((w) => `• ${w.name}`).join('\n')}\n\nwere waiting for “${str(saved.name)}”, which is now done.`);
  }
  if (changed('assignedTo') && isId(saved.assignedTo) && saved.assignedTo !== cu.user.id) {
    await emailUsers(cu, [saved.assignedTo], `Task for you: ${str(saved.name)}`, `${cu.user.name} gave you the task “${str(saved.name)}”${isDay(saved.dueDate) ? `, due ${saved.dueDate}` : ''}.${appOrigin() ? `\n\n${appOrigin()}/app/crm/ProjectTask/${id}` : ''}`);
  }
  if (!isNew && changed('stage') && isId(saved.stage)) await stageMessage(cu, id, saved);
}

async function rescheduleDependents(cu: CU, id: string, due: string, seen: Set<string>) {
  const deps = await rawRecords(cu.org.id, 'ProjectTask', sql`${records.data}->>'dependsOn' = ${id}`, 200);
  for (const d of deps) {
    if (seen.has(d.id) || str(d.data.status) === 'Done') continue;
    seen.add(d.id);
    const start = str(d.data.startDate);
    if (isDay(start) && start > due) continue;
    const len = isDay(start) && isDay(d.data.dueDate) ? Math.max(0, (Date.parse(str(d.data.dueDate)) - Date.parse(start)) / 86400000) : 0;
    const newStart = addDays(due, 1);
    const newDue = isDay(d.data.dueDate) ? addDays(newStart, len) : undefined;
    await patchData(cu.org.id, d.id, { startDate: newStart, ...(newDue ? { dueDate: newDue } : {}) });
    if (newDue) await rescheduleDependents(cu, d.id, newDue, seen);
  }
}

/** The next occurrence of a recurring task, as soon as this one is done. */
async function repeatTask(cu: CU, t: Values) {
  const every = str(t.recurrence);
  if (!['Daily', 'Weekly', 'Monthly'].includes(every) || !isId(t.project)) return;
  const shift = (d: unknown) => {
    if (!isDay(d)) return undefined;
    if (every === 'Daily') return addDays(d, 1);
    if (every === 'Weekly') return addDays(d, 7);
    const x = new Date(`${d}T00:00:00Z`);
    const day = x.getUTCDate();
    x.setUTCDate(1);
    x.setUTCMonth(x.getUTCMonth() + 1);
    x.setUTCDate(Math.min(day, new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate()));
    return x.toISOString().slice(0, 10);
  };
  const due = shift(t.dueDate) ?? shift(isoDay());
  if (isDay(t.repeatUntil) && due && due > str(t.repeatUntil)) return;
  const copy: Values = { name: str(t.name), project: t.project, assignedTo: t.assignedTo, priority: t.priority, estimatedHours: t.estimatedHours, tags: t.tags, recurrence: every, repeatUntil: t.repeatUntil, description: t.description, isPrivate: t.isPrivate, parentTask: t.parentTask, status: 'To Do', startDate: shift(t.startDate), dueDate: due };
  await saveRecord(cu, 'ProjectTask', null, copy, { quiet: true, skipDuplicateCheck: true });
}

/** A task entering a stage that emails the customer (and maybe asks for a rating). */
async function stageMessage(cu: CU, id: string, t: Values) {
  const orgId = cu.org.id;
  const stage = await rawRecord(orgId, 'ProjectStage', t.stage);
  if (!stage || (!isId(stage.data.emailTemplate) && !stage.data.askRating)) return;
  const project = isId(t.project) ? await rawRecord(orgId, 'Project', t.project) : null;
  const { reachOf, messageCustomer, ratingLink } = await import('./helpdesk');
  const to = await reachOf(orgId, { customer: project?.data.customer });
  if (!to.email) return;
  const tpl = isId(stage.data.emailTemplate) ? await rawRecord(orgId, 'EmailTemplate', stage.data.emailTemplate) : null;
  const { fillVars } = await import('./common');
  const vars = { name: to.name || 'there', task: str(t.name), project: project?.name ?? '', stage: stage.name, rating_link: ratingLink('k', id) };
  const subject = tpl ? fillVars(str(tpl.data.subject) || tpl.name, vars) : `${str(t.name)}: ${stage.name}`;
  let body = tpl ? fillVars(str(tpl.data.body).replace(/<[^>]+>/g, ''), vars) : `Hello ${vars.name},\n\n“${str(t.name)}” (${vars.project}) is now ${stage.name}.`;
  if (stage.data.askRating && !/rating_link|\/rate\//.test(body)) body += `\n\nHow happy are you with it? One click: ${vars.rating_link}`;
  await messageCustomer(cu, 'Email', to, subject, `${body}\n\n${cu.org.name}`, { object: 'ProjectTask', id });
}

/* ------------------------------------------------------------------ */
/* Conversions                                                         */
/* ------------------------------------------------------------------ */

export async function taskToTicket(cu: CU, taskId: string): Promise<Result> {
  const t = await rawRecord(cu.org.id, 'ProjectTask', taskId);
  if (!t) return { ok: false, error: 'Task not found' };
  if (isId(t.data.ticket)) return { ok: true, message: 'Already a ticket', href: `/app/crm/Ticket/${t.data.ticket}` };
  const project = await rawRecord(cu.org.id, 'Project', t.data.project);
  const pri = ({ Low: 'Low', Normal: 'Medium', High: 'High', Urgent: 'Critical' } as Record<string, string>)[str(t.data.priority)] ?? 'Medium';
  const { id } = await saveRecord(cu, 'Ticket', null, { subject: t.name.slice(0, 255), description: str(t.data.description) || `From task ${t.name}`, customer: project?.data.customer, project: project?.id, fromTask: t.id, priority: pri, ticketType: 'Service Request', channel: 'Task', ownerId: isId(t.data.assignedTo) ? t.data.assignedTo : cu.user.id });
  await patchData(cu.org.id, t.id, { ticket: id, archived: true });
  return { ok: true, message: 'Ticket made; the task is archived', href: `/app/crm/Ticket/${id}` };
}

/** A project (and a task per service item, with its hours) from a confirmed sales order. */
export async function projectFromSalesOrder(cu: CU, soId: string): Promise<Result> {
  const { record: so } = await getRecord(cu, 'SalesOrder', soId);
  const [have] = await rawRecords(cu.org.id, 'Project', sql`${records.data}->>'salesOrder' = ${soId}`, 1);
  if (have) return { ok: true, message: 'The project already exists', href: `/app/crm/Project/${have.id}` };
  const lines = await rawRecords(cu.org.id, 'SalesOrderLine', sql`${records.data}->>'salesOrder' = ${soId}`, 500);
  const products = await rawRecords(cu.org.id, 'Product', sql`${records.id} in (${sql.join([...new Set(lines.map((l) => str(l.data.product)).filter(isId))].map((p) => sql`${p}::uuid`).concat([sql`'00000000-0000-0000-0000-000000000000'::uuid`]), sql`, `)})`, 500);
  const pById = new Map(products.map((p) => [p.id, p]));
  const isHours = (l: RawRecord) => ['Hour', 'Day'].includes(str(l.data.unit) || str(pById.get(str(l.data.product))?.data.unit));
  const services = lines.filter((l) => isHours(l) || str(pById.get(str(l.data.product))?.data.productType) === 'Service');
  const hourly = services.filter(isHours);
  const hours = hourly.reduce((s, l) => s + num(l.data.quantity) * (str(l.data.unit) === 'Day' ? 8 : 1), 0);
  const rate = hourly.length ? hourly.reduce((s, l) => s + num(l.data.unitPrice), 0) / hourly.length : 0;
  const { id } = await saveRecord(cu, 'Project', null, {
    name: `${str(so.values.name)}: ${str(so.values.customerName) || str(so.values.name)}`.slice(0, 255),
    customer: so.values.customer,
    salesOrder: soId,
    deal: so.values.deal,
    projectManager: cu.user.id,
    status: 'Planned',
    billing: hourly.length ? 'Time & Material' : 'Fixed Price',
    startDate: isoDay(),
    budget: num(so.values.subtotal) || undefined,
    budgetHours: hours || undefined,
    hourlyRate: rate || undefined,
    expectedRevenue: num(so.values.subtotal) || undefined,
  });
  await ensureStages(cu, id);
  for (const l of services) {
    await saveRecord(cu, 'ProjectTask', null, { name: (str(l.data.description) || pById.get(str(l.data.product))?.name || l.name).slice(0, 255), project: id, status: 'To Do', estimatedHours: isHours(l) ? num(l.data.quantity) * (str(l.data.unit) === 'Day' ? 8 : 1) : undefined, salesOrderLine: l.id }, { quiet: true, skipDuplicateCheck: true });
  }
  return { ok: true, message: `Project made with ${services.length} task${services.length === 1 ? '' : 's'}`, href: `/app/crm/Project/${id}` };
}

/** The service product hours are invoiced as: made once. */
async function hoursProduct(cu: CU): Promise<string> {
  const [p] = await rawRecords(cu.org.id, 'Product', sql`${records.data}->>'sku' = 'SERVICE-HOURS'`, 1);
  if (p) return p.id;
  const { id } = await saveRecord(cu, 'Product', null, { name: 'Services (per hour)', sku: 'SERVICE-HOURS', productType: 'Service', unit: 'Hour', hsnCode: '998313', gstRate: '18', isActive: true }, { quiet: true, skipDuplicateCheck: true });
  return id;
}

/** A sales order for a project's budgeted hours at its rate. */
export async function salesOrderFromProject(cu: CU, projectId: string): Promise<Result> {
  const p = await rawRecord(cu.org.id, 'Project', projectId);
  if (!p) return { ok: false, error: 'Project not found' };
  if (isId(p.data.salesOrder)) return { ok: true, message: 'The project has a sales order', href: `/app/crm/SalesOrder/${p.data.salesOrder}` };
  if (!isId(p.data.customer)) return { ok: false, error: 'Set the project’s customer first' };
  const hours = num(p.data.budgetHours);
  const rate = num(p.data.hourlyRate);
  if (!(hours > 0 && rate > 0) && !(num(p.data.budget) > 0)) return { ok: false, error: 'Set the budgeted hours and hourly rate (or the budget) first' };
  const { id } = await saveRecord(cu, 'SalesOrder', null, { customer: p.data.customer, orderDate: isoDay(), status: 'Draft' });
  const product = await hoursProduct(cu);
  if (hours > 0 && rate > 0) await saveRecord(cu, 'SalesOrderLine', null, { salesOrder: id, product, quantity: hours, unit: 'Hour', unitPrice: rate, gstRate: '18', description: `${p.name}: services` });
  else await saveRecord(cu, 'SalesOrderLine', null, { salesOrder: id, product, quantity: 1, unit: 'Service', unitPrice: num(p.data.budget), gstRate: '18', description: p.name });
  await patchData(cu.org.id, projectId, { salesOrder: id });
  return { ok: true, message: 'Sales order drafted', href: `/app/crm/SalesOrder/${id}` };
}

/**
 * Timesheets on a draft invoice: one line per sales order item (its product and price) or per hourly
 * rate. The timesheets are marked Invoiced and linked to the invoice.
 */
export async function invoiceHours(cu: CU, customerId: string, sheets: RawRecord[], o: { project?: string; ticket?: string; label: string }): Promise<Result> {
  const project = o.project ? await rawRecord(cu.org.id, 'Project', o.project) : null;
  const soLines = await rawRecords(cu.org.id, 'SalesOrderLine', sql`${records.id} in (${sql.join([...new Set(sheets.map((s) => str(s.data.salesOrderLine)).filter(isId))].map((x) => sql`${x}::uuid`).concat([sql`'00000000-0000-0000-0000-000000000000'::uuid`]), sql`, `)})`, 500);
  const soLine = new Map(soLines.map((l) => [l.id, l]));
  const groups = new Map<string, { product?: string; rate: number; hours: number; gst: string; text: string }>();
  for (const s of sheets) {
    const line = soLine.get(str(s.data.salesOrderLine));
    const rate = line ? num(line.data.unitPrice) : num(s.data.hourlyRate) || num(project?.data.hourlyRate);
    const key = line ? `so:${line.id}` : `r:${rate}`;
    const g = groups.get(key) ?? { product: line ? str(line.data.product) : undefined, rate, hours: 0, gst: line ? str(line.data.gstRate) || '18' : '18', text: line ? str(line.data.description) || o.label : o.label };
    g.hours += num(s.data.hours);
    groups.set(key, g);
  }
  if ([...groups.values()].every((g) => !(g.rate > 0))) return { ok: false, error: 'These hours have no rate: set an hourly rate on the project or the timesheets' };
  const { id } = await saveRecord(cu, 'Invoice', null, { customer: customerId, invoiceDate: isoDay(), project: project?.id, salesOrder: project?.data.salesOrder, notes: o.label });
  const product = await hoursProduct(cu);
  for (const g of groups.values()) await saveRecord(cu, 'InvoiceLine', null, { invoice: id, product: g.product || product, quantity: round2(g.hours), unit: 'Hour', unitPrice: g.rate, gstRate: g.gst, description: g.text.slice(0, 250) });
  for (const s of sheets) await patchData(cu.org.id, s.id, { invoice: id, status: 'Invoiced' });
  if (o.ticket) await patchData(cu.org.id, o.ticket, { invoice: id });
  const total = sheets.reduce((x, s) => x + num(s.data.hours), 0);
  return { ok: true, message: `${round2(total)} hours on a draft invoice`, href: `/app/crm/Invoice/${id}` };
}

/** Invoices what the project's billing allows: hours (by its policy) or reached milestones. */
export async function invoiceProject(cu: CU, projectId: string): Promise<Result> {
  const p = await rawRecord(cu.org.id, 'Project', projectId);
  if (!p) return { ok: false, error: 'Project not found' };
  if (!isId(p.data.customer)) return { ok: false, error: 'Set the project’s customer first' };
  const billing = str(p.data.billing) || 'Fixed Price';
  if (billing === 'Non-billable') return { ok: false, error: 'This project isn’t billed' };
  if (billing === 'Fixed Price') return isId(p.data.salesOrder) ? { ok: true, message: 'Fixed price: invoice it from its sales order', href: `/app/crm/SalesOrder/${p.data.salesOrder}` } : { ok: false, error: 'Fixed price: make its sales order first' };
  if (billing === 'Milestones') {
    const ms = (await rawRecords(cu.org.id, 'ProjectTask', sql`${records.data}->>'project' = ${projectId} and ${records.data}->>'isMilestone' = 'true' and ${records.data}->>'status' = 'Done'`, 200)).filter((m) => !isId(m.data._invoice));
    if (!ms.length) return { ok: false, error: 'No reached milestone left to invoice' };
    const lines = await rawRecords(cu.org.id, 'SalesOrderLine', sql`${records.id} in (${sql.join(ms.map((m) => str(m.data.salesOrderLine)).filter(isId).map((x) => sql`${x}::uuid`).concat([sql`'00000000-0000-0000-0000-000000000000'::uuid`]), sql`, `)})`, 200);
    const byId = new Map(lines.map((l) => [l.id, l]));
    const priced = ms.filter((m) => byId.has(str(m.data.salesOrderLine)));
    if (!priced.length) return { ok: false, error: 'Link each milestone to the sales order item it bills (Sales Order Item on the task)' };
    const { id } = await saveRecord(cu, 'Invoice', null, { customer: p.data.customer, invoiceDate: isoDay(), project: projectId, salesOrder: p.data.salesOrder, notes: `${p.name}: milestones` });
    for (const m of priced) {
      const l = byId.get(str(m.data.salesOrderLine))!;
      await saveRecord(cu, 'InvoiceLine', null, { invoice: id, product: l.data.product, quantity: l.data.quantity, unit: l.data.unit, unitPrice: l.data.unitPrice, gstRate: l.data.gstRate, discount: l.data.discount, hsnCode: l.data.hsnCode, description: `Milestone: ${m.name}`.slice(0, 250) });
      await patchData(cu.org.id, m.id, { _invoice: id });
    }
    return { ok: true, message: `${priced.length} milestone${priced.length === 1 ? '' : 's'} on a draft invoice${priced.length < ms.length ? ` (${ms.length - priced.length} without a sales order item left out)` : ''}`, href: `/app/crm/Invoice/${id}` };
  }
  const policy = str(p.data.invoiceTimesheets) || 'When Approved';
  if (policy === 'Never') return { ok: false, error: 'This project’s hours are not invoiced (Invoice Hours: Never)' };
  const ok = policy === 'When Recorded' ? ['Draft', 'Submitted', 'Approved'] : ['Approved'];
  const sheets = (await rawRecords(cu.org.id, 'Timesheet', sql`${records.data}->>'project' = ${projectId}`, 20000)).filter((s) => s.data.billable !== false && ok.includes(str(s.data.status)) && !isId(s.data.invoice));
  if (!sheets.length) return { ok: false, error: policy === 'When Approved' ? 'No approved billable hours left to invoice' : 'No billable hours left to invoice' };
  return invoiceHours(cu, str(p.data.customer), sheets, { project: projectId, label: `${p.name}: services` });
}

/* ------------------------------------------------------------------ */
/* Figures                                                             */
/* ------------------------------------------------------------------ */

/** Cost of an hour of each employee: yearly CTC over their working hours a year (or ₹0 when unknown). */
export async function hourlyCosts(orgId: string): Promise<Map<string, number>> {
  const emps = await rawRecords(orgId, 'Employee', undefined, 20000);
  const schedules = new Map((await rawRecords(orgId, 'WorkSchedule', undefined, 200)).map((w) => [w.id, w]));
  const out = new Map<string, number>();
  for (const e of emps) {
    const weekly = num(schedules.get(str(e.data.workSchedule))?.data.weeklyHours) || 48;
    const ctc = num(e.data.ctc);
    if (ctc > 0) out.set(e.id, round2(ctc / (weekly * 52)));
  }
  return out;
}

export interface Profit {
  hours: number;
  billableHours: number;
  invoicedHours: number;
  toInvoiceHours: number;
  hoursValue: number;
  cost: number;
  revenue: number;
  expectedRevenue: number;
  expectedCost: number;
  margin: number;
  budget: number;
  budgetHours: number;
}

export async function projectProfit(cu: CU, p: RawRecord): Promise<Profit> {
  const orgId = cu.org.id;
  const sheets = await rawRecords(orgId, 'Timesheet', sql`${records.data}->>'project' = ${p.id}`, 50000);
  const costs = await hourlyCosts(orgId);
  let hours = 0, billableHours = 0, invoicedHours = 0, toInvoiceHours = 0, hoursValue = 0, cost = 0;
  for (const s of sheets) {
    const h = num(s.data.hours);
    hours += h;
    cost += h * (costs.get(str(s.data.employee)) ?? 0);
    if (s.data.billable === false) continue;
    billableHours += h;
    hoursValue += h * (num(s.data.hourlyRate) || num(p.data.hourlyRate));
    if (str(s.data.status) === 'Invoiced') invoicedHours += h;
    else if (str(s.data.status) !== 'Rejected') toInvoiceHours += h;
  }
  // Revenue: invoices of the project (and of its sales order), before GST.
  const invIds = (await rawRecords(orgId, 'Invoice', isId(p.data.salesOrder) ? sql`(${records.data}->>'project' = ${p.id} or ${records.data}->>'salesOrder' = ${str(p.data.salesOrder)})` : sql`${records.data}->>'project' = ${p.id}`, 500)).filter((i) => !['Cancelled', 'Draft'].includes(str(i.data.status)) && str(i.data.invoiceType) !== 'Proforma');
  let revenue = 0;
  for (const i of invIds) revenue += num((await getRecord(cu, 'Invoice', i.id).catch(() => null))?.record.values.subtotal);
  return {
    hours: round2(hours),
    billableHours: round2(billableHours),
    invoicedHours: round2(invoicedHours),
    toInvoiceHours: round2(toInvoiceHours),
    hoursValue: round2(hoursValue),
    cost: round2(cost),
    revenue: round2(revenue),
    expectedRevenue: num(p.data.expectedRevenue) || num(p.data.budget),
    expectedCost: num(p.data.expectedCost),
    margin: round2(revenue - cost),
    budget: num(p.data.budget),
    budgetHours: num(p.data.budgetHours),
  };
}

/** Tasks of projects with their creation time (records' own column). */
export async function tasksWithCreated(orgId: string, projectIds: string[]): Promise<(RawRecord & { createdAt: Date })[]> {
  if (!projectIds.length) return [];
  const db = await getDb();
  return db
    .select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data, createdAt: records.createdAt })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(records.orgId, orgId), eq(objects.apiName, 'ProjectTask'), eq(records.isDeleted, false), inArray(sql`${records.data}->>'project'`, projectIds)))
    .limit(20000);
}

/** Remaining estimated hours each day (and the straight line to zero at the deadline). */
export function burndown(tasks: (RawRecord & { createdAt: Date })[], from: string, to: string) {
  const days: { day: string; left: number; ideal: number }[] = [];
  const total = (day: string) => tasks.filter((t) => t.createdAt.toISOString().slice(0, 10) <= day).reduce((s, t) => s + (num(t.data.estimatedHours) || 1), 0);
  const left = (day: string) => tasks.filter((t) => t.createdAt.toISOString().slice(0, 10) <= day && !(str(t.data.doneAt) && str(t.data.doneAt).slice(0, 10) <= day)).reduce((s, t) => s + (num(t.data.estimatedHours) || 1), 0);
  const n = Math.max(1, Math.min(180, Math.round((Date.parse(to) - Date.parse(from)) / 86400000)));
  const start = total(from) || total(to);
  for (let i = 0; i <= n; i++) {
    const day = addDays(from, i);
    days.push({ day, left: day <= isoDay() ? round2(left(day)) : NaN, ideal: round2(start * (1 - i / n)) });
  }
  return days;
}

/** A status update with the day's figures. */
export async function writeUpdate(cu: CU, projectId: string, input: { status?: string; summary?: string; name?: string }): Promise<Result> {
  const p = await rawRecord(cu.org.id, 'Project', projectId);
  if (!p) return { ok: false, error: 'Project not found' };
  const f = await projectProfit(cu, p);
  const tasks = await rawRecords(cu.org.id, 'ProjectTask', sql`${records.data}->>'project' = ${projectId}`, 20000);
  const live = tasks.filter((t) => !t.data.archived);
  const progress = live.length ? Math.round((live.filter((t) => str(t.data.status) === 'Done').length / live.length) * 100) : 0;
  const status = ['On Track', 'At Risk', 'Off Track', 'On Hold', 'Done'].includes(str(input.status)) ? str(input.status) : 'On Track';
  const { id } = await saveRecord(cu, 'ProjectUpdate', null, {
    name: str(input.name).slice(0, 255) || `${p.name}: ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`,
    project: projectId,
    status,
    updateDate: isoDay(),
    progress,
    hoursLogged: f.hours,
    revenue: f.revenue,
    cost: f.cost,
    margin: f.margin,
    summary: str(input.summary).slice(0, 20000) || undefined,
  });
  // Everyone following the project hears about it.
  const follows = await rawRecords(cu.org.id, 'RecordFollow', sql`${records.data}->>'relatedObject' = 'Project' and ${records.data}->>'relatedId' = ${projectId}`, 200);
  await emailUsers(cu, [p.data.projectManager, ...follows.map((x) => x.data.user)], `${p.name}: ${status}`, `${status}, ${progress}% done, ${f.hours} hours logged.\n\n${str(input.summary)}${appOrigin() ? `\n\n${appOrigin()}/app/crm/projects/${projectId}?view=updates` : ''}`);
  return { ok: true, message: 'Update posted', id };
}

/** Who can see a project on the project pages: its visibility, people on it and followers. */
export async function canSeeProject(cu: CU, p: RawRecord): Promise<boolean> {
  if (str(p.data.visibility) !== 'Followers Only') return true;
  if (p.ownerId === cu.user.id || p.data.projectManager === cu.user.id) return true;
  const { hasSystemPermission } = await import('@/lib/auth/current');
  if (hasSystemPermission(cu, 'viewAllData')) return true;
  const [f] = await rawRecords(cu.org.id, 'RecordFollow', sql`${records.data}->>'relatedObject' = 'Project' and ${records.data}->>'relatedId' = ${p.id} and ${records.data}->>'user' = ${cu.user.id}`, 1);
  if (f) return true;
  const [t] = await rawRecords(cu.org.id, 'ProjectTask', sql`${records.data}->>'project' = ${p.id} and ${records.data}->>'assignedTo' = ${cu.user.id}`, 1);
  return Boolean(t);
}
