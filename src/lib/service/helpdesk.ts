/**
 * Helpdesk: who gets a new ticket (round robin or least busy among the team's agents), SLA deadlines
 * counted in working hours, first response and breaches, messages to the customer as the ticket
 * moves stage, rating requests, closing resolved tickets, and what a ticket can turn into: a refund,
 * a return, a repair, a field visit, a coupon, an invoice for the time spent. Server-only.
 */
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { records } from '@/lib/db/schema';
import { saveRecord } from '@/lib/data/records';
import { isId, isoDay, num, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { shortCode } from '@/lib/marketing/common';
import { reportError } from '@/lib/ops/report';
import { appOrigin, emailUsers, fillVars, rateToken, usersById, type Result, type Values } from './common';

export const OPEN_TICKET = ['New', 'Assigned', 'In Progress', 'Waiting on Customer', 'Escalated'];
const DONE_TICKET = ['Resolved', 'Closed'];

/* ------------------------------------------------------------------ */
/* Working hours                                                       */
/* ------------------------------------------------------------------ */

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
interface Hours {
  days: Set<number>;
  from: number; // minutes after midnight
  to: number;
}

/** "Mon–Sat, 9:30 am – 6:30 pm" → Mon..Sat, 570..1110. Anything unreadable: Mon–Sat 9:30–18:30. */
export function parseWorkingHours(text: string): Hours {
  const t = str(text).toLowerCase().replace(/[–—]/g, '-');
  const days = new Set<number>();
  const range = /(sun|mon|tue|wed|thu|fri|sat)[a-z]*\s*-\s*(sun|mon|tue|wed|thu|fri|sat)/.exec(t);
  if (range) {
    const a = DAYS.indexOf(range[1]);
    const b = DAYS.indexOf(range[2]);
    for (let i = a; ; i = (i + 1) % 7) {
      days.add(i);
      if (i === b) break;
    }
  } else for (const d of t.matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)/g)) days.add(DAYS.indexOf(d[1]));
  const times = [...t.matchAll(/(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?/g)].filter((m) => m[2] || m[3]);
  const mins = (m: RegExpMatchArray) => {
    let h = Number(m[1]);
    if (m[3] === 'pm' && h < 12) h += 12;
    if (m[3] === 'am' && h === 12) h = 0;
    return h * 60 + Number(m[2] ?? 0);
  };
  const from = times[0] ? mins(times[0]) : 570;
  const to = times[1] ? mins(times[1]) : 1110;
  return { days: days.size ? days : new Set([1, 2, 3, 4, 5, 6]), from, to: to > from ? to : 1110 };
}

const IST = 330; // minutes ahead of UTC
/** `start` plus `hours` of working time (India time). */
export function addWorkingHours(start: Date, hours: number, wh: Hours): Date {
  let left = Math.round(hours * 60);
  let t = new Date(start.getTime() + IST * 60000); // shifted: UTC fields read as India time
  for (let guard = 0; left > 0 && guard < 3700; guard++) {
    const day = t.getUTCDay();
    const m = t.getUTCHours() * 60 + t.getUTCMinutes();
    const startOfDay = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
    if (!wh.days.has(day) || m >= wh.to) {
      t = new Date(startOfDay + 86400000 + wh.from * 60000);
      continue;
    }
    if (m < wh.from) {
      t = new Date(startOfDay + wh.from * 60000);
      continue;
    }
    const step = Math.min(left, wh.to - m);
    t = new Date(t.getTime() + step * 60000);
    left -= step;
  }
  return new Date(t.getTime() - IST * 60000);
}

/* ------------------------------------------------------------------ */
/* SLA and assignment                                                  */
/* ------------------------------------------------------------------ */

/** The most specific active SLA policy for the ticket: same team and type first. */
async function policyFor(orgId: string, t: Values): Promise<RawRecord | null> {
  const all = (await rawRecords(orgId, 'SlaPolicy', undefined, 500)).filter((p) => p.data.isActive !== false && str(p.data.priority) === str(t.priority || 'Medium'));
  const fits = all.filter((p) => (!isId(p.data.team) || p.data.team === t.team) && (!str(p.data.ticketType) || str(p.data.ticketType) === str(t.ticketType)));
  const score = (p: RawRecord) => (isId(p.data.team) ? 2 : 0) + (str(p.data.ticketType) ? 1 : 0);
  return fits.sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** Sets the SLA deadlines of a ticket (new, or whose priority, team or type changed). */
export async function applySla(orgId: string, next: Values, createdAt: Date) {
  const team = isId(next.team) ? await rawRecord(orgId, 'HelpdeskTeam', next.team) : null;
  if (team && team.data.useSla === false) return;
  const p = await policyFor(orgId, next);
  if (!p) return;
  const wh = parseWorkingHours(str(team?.data.workingHours));
  const due = (h: number) => (p.data.businessHoursOnly === false ? new Date(createdAt.getTime() + h * 3600000) : addWorkingHours(createdAt, h, wh)).toISOString();
  if (!next.firstResponseAt) next.firstResponseDue = due(num(p.data.firstResponseHours));
  next.resolutionDue = due(num(p.data.resolutionHours));
}

/** The agent who should take a new ticket of `teamId`, or null (no agents, or "Manually"). */
export async function pickAgent(orgId: string, teamId: string): Promise<string | null> {
  const team = await rawRecord(orgId, 'HelpdeskTeam', teamId);
  if (!team || str(team.data.assignment) === 'Manually') return null;
  const agents = (await rawRecords(orgId, 'HelpdeskAgent', sql`${records.data}->>'team' = ${teamId}`, 200)).filter((a) => a.data.isActive !== false && isId(a.data.user));
  if (!agents.length) return null;
  const open = await rawRecords(orgId, 'Ticket', sql`${records.data}->>'team' = ${teamId} and coalesce(${records.data}->>'status', 'New') in ('New', 'Assigned', 'In Progress', 'Waiting on Customer', 'Escalated')`, 20000);
  const load = new Map<string, number>();
  for (const t of open) if (t.ownerId) load.set(t.ownerId, (load.get(t.ownerId) ?? 0) + 1);
  const free = agents.filter((a) => !num(a.data.maxOpen) || (load.get(str(a.data.user)) ?? 0) < num(a.data.maxOpen));
  if (!free.length) return null;
  const sorted = [...free].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  let pick: RawRecord;
  if (str(team.data.assignment) === 'Least Busy') pick = sorted.reduce((best, a) => ((load.get(str(a.data.user)) ?? 0) < (load.get(str(best.data.user)) ?? 0) ? a : best));
  else {
    const last = str(team.data._lastAgent);
    const i = sorted.findIndex((a) => a.id === last);
    pick = sorted[(i + 1) % sorted.length];
  }
  await patchData(orgId, team.id, { _lastAgent: pick.id });
  return str(pick.data.user);
}

/* ------------------------------------------------------------------ */
/* Rules                                                               */
/* ------------------------------------------------------------------ */

async function createdAtOf(orgId: string, id: string): Promise<Date | null> {
  const db = await getDb();
  const [r] = await db.select({ at: records.createdAt }).from(records).where(and(eq(records.id, id), eq(records.orgId, orgId))).limit(1);
  return r?.at ?? null;
}

export async function ticketBeforeSave(cu: CU, id: string | null, next: Values, isNew: boolean, before: Values | null) {
  const orgId = cu.org.id;
  const status = str(next.status) || 'New';
  // A new ticket for a team: its agents share them; New → Assigned once someone has it.
  if (isNew && isId(next.team) && (!next.ownerId || next.ownerId === cu.user.id)) {
    const agent = await pickAgent(orgId, next.team);
    if (agent) {
      next.ownerId = agent;
      if (status === 'New') next.status = 'Assigned';
    }
  }
  const changed = (k: string) => !before || str(before[k]) !== str(next[k]);
  if (isNew || changed('priority') || changed('team') || changed('ticketType')) {
    await applySla(orgId, next, (id && (await createdAtOf(orgId, id))) || new Date());
  }
  // First response: the first move past New / Assigned by someone of the team.
  if (!next.firstResponseAt && !isNew && changed('status') && !['New', 'Assigned'].includes(str(next.status))) next.firstResponseAt = new Date().toISOString();
  if (changed('status') && DONE_TICKET.includes(str(next.status)) && !next.resolvedAt) next.resolvedAt = new Date().toISOString();
  if (changed('status') && OPEN_TICKET.includes(str(next.status)) && before && DONE_TICKET.includes(str(before.status))) next.resolvedAt = null;
  // Late on either deadline: breached, and it stays so.
  const now = new Date().toISOString();
  if (!next.slaBreached && ((str(next.firstResponseDue) && (str(next.firstResponseAt) || now) > str(next.firstResponseDue)) || (str(next.resolutionDue) && (str(next.resolvedAt) || (OPEN_TICKET.includes(str(next.status)) ? now : '')) > str(next.resolutionDue)))) next.slaBreached = true;
}

export async function ticketAfterSave(cu: CU, id: string, saved: Values, isNew: boolean, before: Values | null) {
  const status = str(saved.status);
  if (!isNew && str(before?.status) === status) return;
  await stageMessages(cu, id, saved);
  if (status === 'Resolved') await askTicketRating(cu, id, saved);
  // A newly assigned ticket: tell the agent.
  if (saved.ownerId && saved.ownerId !== cu.user.id && (isNew || before?.ownerId !== saved.ownerId)) {
    await emailUsers(cu, [saved.ownerId], `Ticket ${str(saved.name)} is yours: ${str(saved.subject)}`, `${str(saved.subject)}\nPriority: ${str(saved.priority)}${str(saved.resolutionDue) ? `\nResolve by: ${new Date(str(saved.resolutionDue)).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}` : ''}${appOrigin() ? `\n\n${appOrigin()}/app/crm/Ticket/${id}` : ''}`);
  }
}

/* ------------------------------------------------------------------ */
/* Messages to the customer                                            */
/* ------------------------------------------------------------------ */

/** Where to reach the person behind a ticket (contact first, then the customer). */
export async function reachOf(orgId: string, t: Values) {
  const contact = isId(t.contact) ? await rawRecord(orgId, 'Contact', t.contact) : null;
  const customer = isId(t.customer) ? await rawRecord(orgId, 'Customer', t.customer) : null;
  return {
    name: contact?.name || customer?.name || '',
    email: str(contact?.data.email) || str(customer?.data.email),
    mobile: str(contact?.data.mobile) || str(customer?.data.mobile) || str(customer?.data.phone),
  };
}

/** Sends one message to a customer by email, SMS or WhatsApp, and notes it on the record. */
export async function messageCustomer(cu: CU, channel: string, to: { email: string; mobile: string }, subject: string, text: string, logOnRecord?: { object: string; id: string }): Promise<string> {
  const { sendOrQueue } = await import('@/lib/automation/outbox');
  let outcome: { status: string; message: string };
  if (channel === 'SMS' || channel === 'WhatsApp') {
    if (!to.mobile) return 'no mobile number';
    if (channel === 'SMS') outcome = await sendOrQueue(cu.org.id, { kind: 'sms', payload: { to: to.mobile, text } });
    else {
      const { normalizeMobile } = await import('@/lib/automation/senders');
      const n = normalizeMobile(to.mobile);
      outcome = n ? await sendOrQueue(cu.org.id, { kind: 'whatsapp', payload: { to: n, text } }) : { status: 'failed', message: 'not a mobile number' };
    }
  } else {
    if (!to.email) return 'no email address';
    outcome = await sendOrQueue(cu.org.id, { kind: 'email', payload: { fromName: cu.org.name, to: [to.email], subject, text } });
  }
  if (logOnRecord) {
    const { logOn } = await import('@/lib/sales/inbound');
    await logOn(cu, logOnRecord, { type: channel === 'WhatsApp' ? 'WhatsApp' : channel === 'SMS' ? 'To-do' : 'Email', subject: `${channel === 'SMS' ? 'SMS' : channel}: ${subject}`.slice(0, 250), notes: `${text}\n\n(${outcome.message})` }).catch((e) => reportError('service log', e));
  }
  return outcome.message;
}

async function stageMessages(cu: CU, id: string, t: Values) {
  const orgId = cu.org.id;
  const status = str(t.status);
  const list = (await rawRecords(orgId, 'TicketStageMessage', sql`${records.data}->>'status' = ${status}`, 50)).filter((m) => m.data.isActive !== false && (!isId(m.data.team) || m.data.team === t.team));
  if (!list.length) return;
  const to = await reachOf(orgId, t);
  const agent = t.ownerId ? (await usersById(orgId, [t.ownerId])).get(str(t.ownerId))?.name ?? '' : '';
  const vars = { ticket: str(t.name), subject: str(t.subject), name: to.name || 'there', status, agent, rating_link: ratingLink('t', id) };
  for (const m of list) {
    const subject = fillVars(str(m.data.subject) || `Your ticket ${str(t.name)}: ${status}`, vars);
    await messageCustomer(cu, str(m.data.channel) || 'Email', to, subject, fillVars(str(m.data.body), vars), { object: 'Ticket', id });
  }
}

export const ratingLink = (kind: 't' | 'k' | 'c', id: string) => `${appOrigin()}/rate/${rateToken(kind, id)}`;

async function askTicketRating(cu: CU, id: string, t: Values) {
  const team = isId(t.team) ? await rawRecord(cu.org.id, 'HelpdeskTeam', t.team) : null;
  if (team && team.data.askRating === false) return;
  if (!team) return; // ratings are asked by teams that use them
  // A Resolved stage message with the link already asked.
  const msgs = await rawRecords(cu.org.id, 'TicketStageMessage', sql`${records.data}->>'status' = 'Resolved'`, 50);
  if (msgs.some((m) => m.data.isActive !== false && (!isId(m.data.team) || m.data.team === t.team) && /rating_link/.test(str(m.data.body)))) return;
  const to = await reachOf(cu.org.id, t);
  if (!to.email) return;
  await messageCustomer(cu, 'Email', to, `How did we do? Ticket ${str(t.name)}`, `Hello ${to.name || ''},\n\nYour ticket “${str(t.subject)}” is resolved. How happy are you with the help you got? It takes one click:\n\n${ratingLink('t', id)}\n\nThank you,\n${cu.org.name}`, { object: 'Ticket', id });
}

/* ------------------------------------------------------------------ */
/* Background                                                          */
/* ------------------------------------------------------------------ */

/** Marks breached tickets (telling the agent and the team lead) and closes resolved ones after the team's days. */
export async function helpdeskTick(admin: CU) {
  const orgId = admin.org.id;
  const now = new Date().toISOString();
  const late = await rawRecords(
    orgId,
    'Ticket',
    sql`coalesce(${records.data}->>'slaBreached', 'false') <> 'true' and coalesce(${records.data}->>'status', 'New') in ('New', 'Assigned', 'In Progress', 'Waiting on Customer', 'Escalated') and ((coalesce(${records.data}->>'firstResponseAt', '') = '' and coalesce(${records.data}->>'firstResponseDue', '') <> '' and ${records.data}->>'firstResponseDue' < ${now}) or (coalesce(${records.data}->>'resolutionDue', '') <> '' and ${records.data}->>'resolutionDue' < ${now}))`,
    500,
  );
  for (const t of late) {
    await patchData(orgId, t.id, { slaBreached: true });
    const team = isId(t.data.team) ? await rawRecord(orgId, 'HelpdeskTeam', t.data.team) : null;
    await emailUsers(admin, [t.ownerId, team?.data.teamLead], `SLA missed: ${t.name} ${str(t.data.subject)}`, `Ticket ${t.name} (${str(t.data.priority)}) is past its ${!str(t.data.firstResponseAt) && str(t.data.firstResponseDue) < now ? 'first response' : 'resolution'} time.${appOrigin() ? `\n\n${appOrigin()}/app/crm/Ticket/${t.id}` : ''}`, { includeSelf: true });
  }
  let closed = 0;
  const resolved = await rawRecords(orgId, 'Ticket', sql`${records.data}->>'status' = 'Resolved'`, 2000);
  const teams = new Map((await rawRecords(orgId, 'HelpdeskTeam', undefined, 200)).map((t) => [t.id, t]));
  for (const t of resolved) {
    const days = num(teams.get(str(t.data.team))?.data.autoCloseDays ?? 0);
    const at = Date.parse(str(t.data.resolvedAt));
    if (days > 0 && Number.isFinite(at) && Date.now() - at > days * 86400000) {
      await patchData(orgId, t.id, { status: 'Closed' });
      closed++;
    }
  }
  return { breached: late.length, closed };
}

/* ------------------------------------------------------------------ */
/* What a ticket turns into                                            */
/* ------------------------------------------------------------------ */

async function ticketOf(cu: CU, id: string) {
  const t = await rawRecord(cu.org.id, 'Ticket', id);
  if (!t) throw new Error('Ticket not found');
  return t;
}

export async function ticketToCreditNote(cu: CU, id: string, amount: number): Promise<Result> {
  const t = await ticketOf(cu, id);
  if (isId(t.data.creditNote)) return { ok: true, message: 'Already refunded', href: `/app/crm/CreditNote/${t.data.creditNote}` };
  if (!isId(t.data.customer)) return { ok: false, error: 'Set the ticket’s customer first' };
  if (!(amount > 0)) return { ok: false, error: 'Enter the amount to refund (before GST)' };
  const { id: cn } = await saveRecord(cu, 'CreditNote', null, { noteType: 'Customer Credit Note', customer: t.data.customer, noteDate: isoDay(), reason: 'Deficiency in Services', status: 'Draft', taxableAmount: amount, notes: `From ticket ${t.name}: ${str(t.data.subject)}` });
  await patchData(cu.org.id, id, { creditNote: cn });
  return { ok: true, message: 'Credit note drafted: check the GST and issue it', href: `/app/crm/CreditNote/${cn}` };
}

export async function ticketToReturn(cu: CU, id: string): Promise<Result> {
  const t = await ticketOf(cu, id);
  if (isId(t.data.returnOrder)) return { ok: true, message: 'Return already started', href: `/app/operations/ReturnOrder/${t.data.returnOrder}` };
  if (!isId(t.data.customer)) return { ok: false, error: 'Set the ticket’s customer first' };
  const { id: r } = await saveRecord(cu, 'ReturnOrder', null, { returnType: 'Customer Return', customer: t.data.customer, status: 'Requested', requestDate: isoDay(), instructions: `From ticket ${t.name}: ${str(t.data.subject)}` });
  await patchData(cu.org.id, id, { returnOrder: r });
  return { ok: true, message: 'Return requested: add the items', href: `/app/operations/ReturnOrder/${r}` };
}

export async function ticketToRepair(cu: CU, id: string, productId?: string): Promise<Result> {
  const t = await ticketOf(cu, id);
  if (isId(t.data.repairOrder)) return { ok: true, message: 'Repair already started', href: `/app/operations/RepairOrder/${t.data.repairOrder}` };
  if (!isId(t.data.customer)) return { ok: false, error: 'Set the ticket’s customer first' };
  const installed = isId(t.data.installedProduct) ? await rawRecord(cu.org.id, 'InstalledProduct', t.data.installedProduct) : null;
  const product = isId(productId) ? productId : str(installed?.data.product);
  if (!isId(product)) return { ok: false, error: 'Choose the product to repair (or set the ticket’s installed product)' };
  const { id: r } = await saveRecord(cu, 'RepairOrder', null, { customer: t.data.customer, product, status: 'New', problem: `From ticket ${t.name}: ${str(t.data.subject)}` });
  await patchData(cu.org.id, id, { repairOrder: r });
  return { ok: true, message: 'Repair order made', href: `/app/operations/RepairOrder/${r}` };
}

export async function ticketToJobCard(cu: CU, id: string): Promise<Result> {
  const t = await ticketOf(cu, id);
  if (isId(t.data.jobCard)) return { ok: true, message: 'Field visit already planned', href: `/app/crm/JobCard/${t.data.jobCard}` };
  if (!isId(t.data.customer)) return { ok: false, error: 'Set the ticket’s customer first' };
  const { id: j } = await saveRecord(cu, 'JobCard', null, { subject: str(t.data.subject).slice(0, 255) || t.name, ticket: id, customer: t.data.customer, installedProduct: t.data.installedProduct, workType: str(t.data.ticketType) === 'Installation' ? 'Installation' : 'Repair', priority: ['Low', 'Medium', 'High'].includes(str(t.data.priority)) ? t.data.priority : 'High' });
  await patchData(cu.org.id, id, { jobCard: j });
  return { ok: true, message: 'Field visit made: plan it on the Planning page', href: `/app/crm/JobCard/${j}` };
}

export async function ticketCoupon(cu: CU, id: string, input: { percent?: number; amount?: number; days?: number }): Promise<Result> {
  const t = await ticketOf(cu, id);
  const pct = num(input.percent);
  const amt = num(input.amount);
  if (!(pct > 0 && pct <= 100) && !(amt > 0)) return { ok: false, error: 'Enter a percent (up to 100) or an amount' };
  const code = `SORRY-${shortCode(6).toUpperCase()}`;
  const days = Math.min(365, Math.max(1, Math.round(num(input.days) || 30)));
  const { id: p } = await saveRecord(cu, 'Promotion', null, { name: `Coupon for ${t.name}`, code, discountType: pct > 0 ? 'Percent' : 'Amount', discountValue: pct > 0 ? pct : amt, validFrom: isoDay(), validTo: isoDay(new Date(Date.now() + days * 86400000)), maxUses: 1, isActive: true });
  await patchData(cu.org.id, id, { coupon: p });
  const to = await reachOf(cu.org.id, t.data);
  const sent = to.email ? await messageCustomer(cu, 'Email', to, `A coupon for you: ${code}`, `Hello ${to.name || ''},\n\nSorry for the trouble with “${str(t.data.subject)}”. Here is ${pct > 0 ? `${pct}% off` : `₹${amt} off`} your next order with the code ${code}, valid for ${days} days.\n\n${cu.org.name}`, { object: 'Ticket', id }) : 'no email to send it to';
  return { ok: true, message: `Coupon ${code} made (${sent})` };
}

/** The ticket's billable, approved (or recorded) hours that are not invoiced yet, on a draft invoice. */
export async function invoiceTicketTime(cu: CU, id: string): Promise<Result> {
  const t = await ticketOf(cu, id);
  if (!isId(t.data.customer)) return { ok: false, error: 'Set the ticket’s customer first' };
  const sheets = (await rawRecords(cu.org.id, 'Timesheet', sql`${records.data}->>'ticket' = ${id}`, 2000)).filter((s) => s.data.billable !== false && ['Approved', 'Submitted', 'Draft'].includes(str(s.data.status)) && !isId(s.data.invoice));
  if (!sheets.length) return { ok: false, error: 'No billable hours on this ticket that aren’t invoiced' };
  const { invoiceHours } = await import('./projects');
  return invoiceHours(cu, str(t.data.customer), sheets, { ticket: id, label: `Support: ${t.name} ${str(t.data.subject)}`.slice(0, 250) });
}


/* ------------------------------------------------------------------ */
/* Mail in                                                             */
/* ------------------------------------------------------------------ */

/**
 * Mail sent to a support team's inbox becomes a ticket of the team (a reply with the ticket number in
 * its subject is filed on that ticket before this). Mail sent to a project's alias becomes a task.
 */
export async function routeServiceMail(admin: CU, mail: { from: string; fromName: string; to: string; subject: string; text: string }): Promise<{ object: string; id: string } | null> {
  const orgId = admin.org.id;
  const to = mail.to.toLowerCase();
  if (!to) return null;
  const team = (await rawRecords(orgId, 'HelpdeskTeam', undefined, 200)).find((t) => str(t.data.inboxEmail) && to.includes(str(t.data.inboxEmail).toLowerCase()));
  if (team) {
    const { findPerson } = await import('@/lib/sales/inbound');
    const match = await findPerson(orgId, mail.from, '');
    const contact = match?.object === 'Contact' ? match.record.id : undefined;
    const customer = match?.object === 'Customer' ? match.record.id : match?.object === 'Contact' ? str(match.record.data.customer) || undefined : undefined;
    const { id } = await saveRecord(admin, 'Ticket', null, {
      subject: mail.subject.slice(0, 255) || '(no subject)',
      description: `From: ${mail.fromName ? `${mail.fromName} <${mail.from}>` : mail.from}\n\n${mail.text.trim()}`.slice(0, 30000),
      channel: 'Email',
      team: team.id,
      contact,
      customer,
      priority: 'Medium',
    });
    return { object: 'Ticket', id };
  }
  const project = (await rawRecords(orgId, 'Project', undefined, 5000)).find((p) => str(p.data.emailAlias) && to.includes(str(p.data.emailAlias).toLowerCase()));
  if (project) {
    const { id } = await saveRecord(admin, 'ProjectTask', null, { name: mail.subject.slice(0, 255) || '(no subject)', project: project.id, status: 'To Do', description: `From: ${mail.from}\n\n${mail.text.trim()}`.slice(0, 30000) });
    return { object: 'ProjectTask', id };
  }
  return null;
}
