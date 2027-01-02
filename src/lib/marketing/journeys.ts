/**
 * Marketing journeys (automation). People enter from a recipient filter, a mailing list or an event
 * (new enquiry, web form), then go through a tree of steps: each step runs after the one above it,
 * optionally only if the email of that step was opened, clicked, replied or bounced (or not), and
 * after a delay. Steps send email, SMS or WhatsApp, update the person's record (values or formulas),
 * add them to a list, create an enquiry or a follow-up for sales. A test run puts one person through
 * the journey without waiting. Server-only.
 */
import { and, eq, sql } from 'drizzle-orm';
import { userContext } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { records } from '@/lib/db/schema';
import { compile, evaluate, type Value } from '@/lib/formula/engine';
import { adminContext, isId, isoDay, num, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { eqData } from '@/lib/inventory/stock';
import { filterPeople, listPeople, reachable, type Channel } from './audience';
import { bump, insertRows, originFor, personOf, shortCode, type Person, type Result, type Values } from './common';
import { sendTrace } from './mailing';
import { isAudienceObject, publicData, readableData, updateProblem } from './privacy';
import { sendWa } from './senders';

interface Done {
  step: string;
  at: string;
  result: string;
  trace?: string;
}

const stepsOf = (p: RawRecord): Done[] => (Array.isArray(p.data._steps) ? (p.data._steps as Done[]) : []);

/* ------------------------------------------------------------------ */
/* The step tree                                                       */
/* ------------------------------------------------------------------ */

export interface Step {
  r: RawRecord;
  parent: string | null;
  trigger: string;
  waitMs: number;
}

/** Steps with the step each runs after. Old journeys without "After Step" run in step-number order. */
export async function journeySteps(orgId: string, journeyId: string): Promise<Step[]> {
  const rows = (await rawRecords(orgId, 'JourneyStep', eqData('journey', journeyId), 200)).sort((a, b) => num(a.data.stepNumber) - num(b.data.stepNumber));
  const tree = rows.some((r) => isId(r.data.parentStep));
  return rows.map((r, i) => ({
    r,
    parent: tree ? (isId(r.data.parentStep) ? str(r.data.parentStep) : null) : i > 0 ? rows[i - 1].id : null,
    trigger: str(r.data.trigger) || 'After the previous step',
    waitMs: (num(r.data.waitDays) * 24 + num(r.data.waitHours)) * 3600_000,
  }));
}

/** When a step is due for a participant, 'never' when its condition can't happen, or null for not yet. */
function dueAt(s: Step, done: Map<string, Done>, enteredAt: string, traces: Map<string, RawRecord>, now: number): number | 'never' | null {
  const base = s.parent ? done.get(s.parent) : { at: enteredAt, result: 'entered' } as Done;
  if (!base) return null;
  if (s.parent && base.result.startsWith('skipped')) return 'never';
  const t = base.trace ? traces.get(base.trace) : undefined;
  const from = Date.parse(base.at);
  const event = (k: string) => (t && t.data[k] ? Date.parse(str(t.data[k])) : null);
  const positive: Record<string, string> = { 'Previous email opened': 'openedAt', 'Previous email clicked': 'clickedAt', 'Previous email replied': 'repliedAt', 'Previous email bounced': 'bouncedAt' };
  const negative: Record<string, string> = { 'Previous email not opened': 'openedAt', 'Previous email not clicked': 'clickedAt' };
  if (positive[s.trigger]) {
    const at = event(positive[s.trigger]);
    if (at) return at + s.waitMs;
    // Waits for the event up to 30 days (plus the delay) after the step above.
    return now > from + s.waitMs + 30 * 24 * 3600_000 ? 'never' : null;
  }
  if (negative[s.trigger]) {
    if (now < from + s.waitMs) return null;
    return event(negative[s.trigger]) ? 'never' : from + s.waitMs;
  }
  return from + s.waitMs;
}

/* ------------------------------------------------------------------ */
/* Entering                                                            */
/* ------------------------------------------------------------------ */

const ENQUIRY_TRIGGERS = ['New enquiry', 'Web form submitted'];

/** The people a journey takes in now (before dropping those already in it). */
async function entrants(orgId: string, j: RawRecord): Promise<Person[]> {
  const trig = str(j.data.entryTrigger);
  if (isId(j.data.recipientFilter) && (trig === 'Matches a recipient filter' || !ENQUIRY_TRIGGERS.includes(trig))) {
    const f = await rawRecord(orgId, 'MarketingFilter', j.data.recipientFilter);
    if (f) return filterPeople(orgId, f, 5000);
  }
  if (trig === 'Joins a mailing list') {
    const list = await rawRecords(orgId, 'MailingList', eqData('name', str(j.data.audience)), 1);
    const id = list[0]?.id ?? (await journeyList(orgId, j.id));
    return id ? listPeople(orgId, id) : [];
  }
  if (ENQUIRY_TRIGGERS.includes(trig)) {
    const since = str(j.data.activatedAt);
    if (!since) return [];
    const rows = await rawRecords(orgId, 'Enquiry', sql`${records.createdAt} >= ${new Date(since)}`, 2000);
    const web = (r: RawRecord) => ['Website', 'Web Form'].includes(str(r.data.source)) || Boolean(r.data.formName);
    return rows.filter((r) => trig === 'New enquiry' || web(r)).map((r) => personOf('Enquiry', r));
  }
  return [];
}

/** A list chosen on a step "add to list" is not an entry; the journey's own list is the one named in Who Enters. */
async function journeyList(orgId: string, journeyId: string) {
  const step = (await rawRecords(orgId, 'JourneyStep', eqData('journey', journeyId), 50)).find((s) => isId(s.data.mailingList) && str(s.data.action) !== 'Add to Mailing List');
  return step ? str(step.data.mailingList) : null;
}

/** Puts people into a journey (once each, unless it allows entering again after finishing). */
export async function enrol(orgId: string, j: RawRecord, people: Person[], o: { test?: boolean; by?: string | null } = {}) {
  const have = await rawRecords(orgId, 'JourneyParticipant', eqData('journey', j.id), 200000);
  const key = (object: string, id: string) => `${object}:${id}`;
  const inside = new Set(have.filter((p) => !p.data.isTest && (j.data.allowReentry !== true || str(p.data.status) === 'Running')).map((p) => key(str(p.data.personObject), str(p.data.personId))));
  const now = new Date().toISOString();
  const rows = people
    .filter((p) => o.test || !inside.has(key(p.object, p.id)))
    .slice(0, 5000)
    .map((p) => ({
      name: p.name || p.email || p.mobile || 'Someone',
      data: { journey: j.id, personObject: p.object, personId: p.id, email: p.email || undefined, mobile: p.mobile || undefined, status: 'Running', isTest: o.test ? true : undefined, enteredAt: now, lastActionAt: now, _steps: [] } as Values,
    }));
  const ids = await insertRows(orgId, 'JourneyParticipant', rows, o.by ?? j.ownerId);
  if (!o.test && ids.length) await bump(orgId, j.id, { enrolled: ids.length });
  return ids;
}

/* ------------------------------------------------------------------ */
/* Running                                                             */
/* ------------------------------------------------------------------ */

/** Takes new people in and runs every step that is due, for the active journeys of a workspace. */
export async function runJourneys(orgId: string, origin: string) {
  const admin = await adminContext(orgId);
  if (!admin) return 0;
  let ran = 0;
  for (const j of await rawRecords(orgId, 'MarketingJourney', eqData('status', 'Active'), 200)) {
    await enrol(orgId, j, await entrants(orgId, j));
    const running = await rawRecords(orgId, 'JourneyParticipant', sql`${records.data}->>'journey' = ${j.id} and ${records.data}->>'status' = 'Running' and not (${records.data} ? 'isTest')`, 1000);
    ran += await advance(admin, j, running, origin, false);
  }
  return ran;
}

/** Runs the due steps of these participants; a test run doesn't wait for delays. */
export async function advance(admin: CU, j: RawRecord, participants: RawRecord[], origin: string, skipWaits: boolean) {
  const orgId = admin.org.id;
  const steps = await journeySteps(orgId, j.id);
  let ran = 0;
  for (const p of participants) {
    const done = new Map(stepsOf(p).map((d) => [d.step, d]));
    const traceIds = [...done.values()].map((d) => d.trace).filter(isId);
    const traces = new Map((traceIds.length ? await rawRecords(orgId, 'MailingTrace', sql`${records.id} in (${sql.join(traceIds.map((t) => sql`${t}`), sql`, `)})`, traceIds.length) : []).map((t) => [t.id, t]));
    const log: Done[] = [...done.values()];
    let ended = false;
    // Repeats so a step with no delay runs right after the one above it.
    for (let pass = 0; pass < 10 && !ended; pass++) {
      let progressed = false;
      for (const s of steps) {
        if (done.has(s.r.id)) continue;
        const due = dueAt(skipWaits ? { ...s, waitMs: 0 } : s, done, str(p.data.enteredAt), traces, Date.now());
        if (due === null || (typeof due === 'number' && due > Date.now())) continue;
        const entry: Done = due === 'never' ? { step: s.r.id, at: new Date().toISOString(), result: 'skipped: condition not met' } : await runStep(admin, j, s, p);
        done.set(s.r.id, entry);
        log.push(entry);
        progressed = true;
        ran++;
        if (entry.trace) {
          const t = await rawRecord(orgId, 'MailingTrace', entry.trace);
          if (t) traces.set(t.id, t);
        }
        if (entry.result === 'ended') {
          ended = true;
          break;
        }
      }
      if (!progressed) break;
    }
    const finished = ended || steps.every((s) => done.has(s.r.id));
    if (log.length !== stepsOf(p).length || finished) {
      const history = log.map((d) => `${steps.find((s) => s.r.id === d.step)?.r.name ?? 'Step'}: ${d.result}`).join('\n');
      await patchData(orgId, p.id, { _steps: log, history: history.slice(-250), lastActionAt: new Date().toISOString(), ...(finished ? { status: 'Completed' } : {}) });
      if (finished && !p.data.isTest) await bump(orgId, j.id, { completed: 1 });
    }
  }
  return ran;
}

/**
 * Who the step acts for: the person who last saved it. Journeys run in the background, so what a step
 * may read and change is limited to what that person may, not what the administrator may.
 */
async function stepAuthor(orgId: string, stepId: string): Promise<CU | null> {
  const db = await getDb();
  const [row] = await db.select({ by: records.updatedById }).from(records).where(and(eq(records.id, stepId), eq(records.orgId, orgId))).limit(1);
  return row?.by ? await userContext(row.by, orgId) : null;
}

/** Does one step for one person. */
async function runStep(admin: CU, j: RawRecord, s: Step, p: RawRecord): Promise<Done> {
  const orgId = admin.org.id;
  const at = new Date().toISOString();
  const d = s.r.data;
  if (!isAudienceObject(str(p.data.personObject)) && !(p.data.isTest && str(p.data.personObject) === 'User')) return { step: s.r.id, at, result: 'skipped: journeys can’t include these records' };
  const person = await personAt(orgId, p);
  // Formulas and updates: with the rights of the step's author.
  const needsAuthor = str(d.condition).startsWith('=') || ['Update Rating', 'Update Record'].includes(str(d.action));
  const author = needsAuthor ? await stepAuthor(orgId, s.r.id) : null;
  if (needsAuthor && !author) return { step: s.r.id, at, result: 'skipped: whoever set up this step no longer has access, save the step again' };
  const visible = author ? readableData(author, person.object, person.data) : publicData(person.object, person.data);
  if (str(d.condition).startsWith('=') && !truthy(formulaValue(str(d.condition).slice(1), visible))) return { step: s.r.id, at, result: 'skipped: Only If was false' };
  const action = str(d.action);
  try {
    switch (action) {
      case 'Send Email':
      case 'Send SMS': {
        const channel: Channel = action === 'Send Email' ? 'Email' : 'SMS';
        const c = await rawRecord(orgId, channel === 'Email' ? 'EmailCampaign' : 'SmsCampaign', channel === 'Email' ? d.emailCampaign : d.smsCampaign);
        if (!c) return { step: s.r.id, at, result: `skipped: choose the ${channel === 'Email' ? 'email' : 'SMS'}` };
        const reach = await reachable(orgId, [person], channel);
        if (!reach.people.length) return { step: s.r.id, at, result: reach.optedOut ? 'skipped: opted out' : `skipped: no ${channel === 'Email' ? 'email' : 'mobile'}` };
        const who = reach.people[0];
        const [tid] = await insertRows(
          orgId,
          'MailingTrace',
          [
            {
              name: `${channel} to ${who.name || who.email || who.mobile}`,
              data: { channel, status: 'Queued', [channel === 'Email' ? 'emailCampaign' : 'smsCampaign']: c.id, journey: j.id, journeyStep: s.r.id, participant: p.id, recipient: who.name, email: who.email || undefined, mobile: who.mobile || undefined, personObject: who.object, personId: who.id, isTest: p.data.isTest ? true : undefined, code: shortCode(10) },
            },
          ],
          j.ownerId,
        );
        const t = await rawRecord(orgId, 'MailingTrace', tid);
        const r = t ? await sendTrace(orgId, await originFor(orgId), t, c) : { status: 'failed' as const, message: 'Not saved' };
        return { step: s.r.id, at, result: r.status === 'done' ? 'sent' : 'later' in r && (r.later || r.retry) ? 'being sent' : `failed: ${r.message}`.slice(0, 120), trace: tid };
      }
      case 'Send WhatsApp': {
        const { templatePayload } = await import('./whatsapp');
        const t = await rawRecord(orgId, 'WhatsappTemplate', d.whatsappTemplate);
        const camp = !t ? await rawRecord(orgId, 'WhatsappCampaign', d.whatsappCampaign) : null;
        const tpl = t ?? (camp ? await rawRecord(orgId, 'WhatsappTemplate', camp.data.template) : null);
        if (!tpl) return { step: s.r.id, at, result: 'skipped: choose a WhatsApp template' };
        const reach = await reachable(orgId, [person], 'WhatsApp');
        if (!reach.people.length) return { step: s.r.id, at, result: reach.optedOut ? 'skipped: opted out' : 'skipped: no mobile' };
        const account = await rawRecord(orgId, 'WhatsappAccount', tpl.data.account);
        const r = await sendWa(orgId, account, reach.people[0].mobile, templatePayload(tpl, person));
        const [tid] = await insertRows(
          orgId,
          'MailingTrace',
          [{ name: `WhatsApp to ${person.name || person.mobile}`, data: { channel: 'WhatsApp', status: r.status === 'done' ? 'Sent' : 'Failed', sentAt: r.status === 'done' ? at : undefined, providerId: r.providerId, error: r.status === 'done' ? undefined : r.message.slice(0, 250), journey: j.id, journeyStep: s.r.id, participant: p.id, recipient: person.name, mobile: reach.people[0].mobile, personObject: person.object, personId: person.id, isTest: p.data.isTest ? true : undefined } }],
          j.ownerId,
        );
        return { step: s.r.id, at, result: r.status === 'done' ? 'sent' : `failed: ${r.message}`.slice(0, 120), trace: tid };
      }
      case 'Wait':
        return { step: s.r.id, at, result: 'waited' };
      case 'End Journey':
        return { step: s.r.id, at, result: 'ended' };
      case 'Create Follow-up for Sales': {
        const { saveRecord } = await import('@/lib/data/records');
        const rec = await rawRecord(orgId, person.object, person.id);
        await saveRecord(
          admin,
          'FollowUp',
          null,
          { name: `${s.r.name}: ${person.name}`.slice(0, 255), type: 'Call', status: 'Open', priority: 'High', dueDate: isoDay(), relatedObject: person.object, relatedId: person.id, contact: person.object === 'Contact' ? person.id : undefined, comments: str(d.content) || undefined, ownerId: rec?.ownerId ?? j.ownerId ?? undefined },
          { quiet: true, skipDuplicateCheck: true },
        );
        return { step: s.r.id, at, result: 'follow-up created' };
      }
      case 'Update Rating':
      case 'Update Record': {
        const field = action === 'Update Rating' ? 'rating' : str(d.updateField);
        const raw = action === 'Update Rating' ? str(d.updateValue) || str(d.content) : str(d.updateValue);
        if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(field)) return { step: s.r.id, at, result: 'skipped: say which field to update' };
        const why = author && person.object !== 'User' ? await updateProblem(author, person.object, field) : null;
        if (why) return { step: s.r.id, at, result: `skipped: ${why}`.slice(0, 120) };
        if (p.data.isTest) return { step: s.r.id, at, result: `test: would set ${field}` };
        const value = raw.startsWith('=') ? formulaValue(raw.slice(1), visible) : raw;
        const { saveRecord } = await import('@/lib/data/records');
        await saveRecord(admin, person.object, person.id, { [field]: value }, { quiet: true, skipDuplicateCheck: true });
        return { step: s.r.id, at, result: `${field} = ${String(value).slice(0, 40)}` };
      }
      case 'Add to Mailing List': {
        if (!isId(d.mailingList)) return { step: s.r.id, at, result: 'skipped: choose the list' };
        const there = (await rawRecords(orgId, 'MailingContact', eqData('mailingList', str(d.mailingList)), 200000)).some((m) => (person.email && str(m.data.email).toLowerCase() === person.email) || (person.mobile && str(m.data.mobile) === person.mobile));
        if (!there) await insertRows(orgId, 'MailingContact', [{ name: person.name || person.email, data: { mailingList: d.mailingList, email: person.email || undefined, mobile: person.mobile || undefined, source: 'Journey', ...(person.object === 'Contact' ? { contact: person.id } : person.object === 'Enquiry' ? { enquiry: person.id } : {}) } }], j.ownerId);
        return { step: s.r.id, at, result: there ? 'already on the list' : 'added to the list' };
      }
      case 'Create Enquiry': {
        if (person.object === 'Enquiry') return { step: s.r.id, at, result: 'skipped: already an enquiry' };
        const { receiveLead } = await import('@/lib/sales/inbound');
        const [first, ...rest] = person.name.split(' ');
        const r = await receiveLead(admin, { firstName: first, lastName: rest.join(' ') || undefined, email: person.email, mobile: person.mobile, company: str(person.data.company) || undefined, source: 'Campaign', message: `From the journey “${j.name}”, step “${s.r.name}”.` });
        return { step: s.r.id, at, result: r.action === 'created' ? 'enquiry created' : 'logged on an existing record' };
      }
      default:
        return { step: s.r.id, at, result: `skipped: ${action || 'no action'}` };
    }
  } catch (e) {
    return { step: s.r.id, at, result: `failed: ${(e as Error).message}`.slice(0, 120) };
  }
}

async function personAt(orgId: string, p: RawRecord): Promise<Person> {
  const rec = await rawRecord(orgId, str(p.data.personObject), p.data.personId);
  if (rec) return personOf(str(p.data.personObject), rec);
  return { object: str(p.data.personObject), id: str(p.data.personId), name: p.name, firstName: p.name.split(' ')[0], email: str(p.data.email), mobile: str(p.data.mobile), data: {} };
}

function formulaValue(src: string, data: Values): Value {
  return evaluate(compile(src), { get: (n) => (data[n] as Value) ?? null });
}
const truthy = (v: Value) => v === true || (typeof v === 'number' && v !== 0) || (typeof v === 'string' && v.toLowerCase() === 'true');

/* ------------------------------------------------------------------ */
/* Start, stop, test                                                   */
/* ------------------------------------------------------------------ */

export async function setJourneyStatus(cu: CU, id: string, status: 'Active' | 'Paused' | 'Ended'): Promise<Result> {
  const j = await rawRecord(cu.org.id, 'MarketingJourney', id);
  if (!j) return { ok: false, error: 'Journey not found' };
  if (status === 'Active' && !(await journeySteps(cu.org.id, id)).length) return { ok: false, error: 'Add a step first' };
  await patchData(cu.org.id, id, { status, ...(status === 'Active' && !j.data.activatedAt ? { activatedAt: new Date().toISOString() } : {}) });
  if (status === 'Active') {
    const n = await runJourneys(cu.org.id, await originFor(cu.org.id));
    return { ok: true, message: `Journey started${n ? `: ${n} step${n > 1 ? 's' : ''} run` : ''}` };
  }
  if (status === 'Ended') {
    for (const p of await rawRecords(cu.org.id, 'JourneyParticipant', sql`${records.data}->>'journey' = ${id} and ${records.data}->>'status' = 'Running'`, 200000)) await patchData(cu.org.id, p.id, { status: 'Exited' });
  }
  return { ok: true, message: status === 'Paused' ? 'Paused: nobody moves on until it is started again' : 'Journey ended' };
}

/** Puts one person (by email or mobile) through the journey as a test, without waiting for delays. */
export async function testJourney(cu: CU, id: string, who: string): Promise<Result> {
  const j = await rawRecord(cu.org.id, 'MarketingJourney', id);
  if (!j) return { ok: false, error: 'Journey not found' };
  const { findPerson } = await import('@/lib/sales/inbound');
  const email = who.includes('@') ? who.trim().toLowerCase() : '';
  const mobile = email ? '' : who.replace(/\D/g, '');
  if (!email && mobile.length < 10) return { ok: false, error: 'Enter the email or mobile of a contact or enquiry' };
  const match = await findPerson(cu.org.id, email, mobile);
  const person: Person = match ? personOf(match.object, match.record) : { object: 'User', id: cu.user.id, name: str(cu.user.name) || 'Test', firstName: str(cu.user.name).split(' ')[0] || 'Test', email, mobile, data: {} };
  const [pid] = await enrol(cu.org.id, j, [person], { test: true, by: cu.user.id });
  return { ok: true, id: pid, message: `${person.name} is in the test run: use “Run next steps” to move on without waiting` };
}

/** Moves a test participant on: every step whose condition is met runs now. */
export async function advanceTest(cu: CU, participantId: string): Promise<Result> {
  const p = await rawRecord(cu.org.id, 'JourneyParticipant', participantId);
  if (!p || !p.data.isTest) return { ok: false, error: 'Not a test run' };
  const j = await rawRecord(cu.org.id, 'MarketingJourney', p.data.journey);
  if (!j) return { ok: false, error: 'Journey not found' };
  if (str(p.data.status) !== 'Running') return { ok: false, error: 'This test run has finished' };
  const n = await advance(cu, j, [p], await originFor(cu.org.id), true);
  return { ok: true, message: n ? `${n} step${n > 1 ? 's' : ''} run` : 'Nothing to run yet: a step may be waiting for the email to be opened, clicked or replied to' };
}

/* ------------------------------------------------------------------ */
/* Statistics                                                          */
/* ------------------------------------------------------------------ */

export interface StepStats {
  done: number;
  skipped: number;
  failed: number;
  sent: number;
  opened: number;
  clicked: number;
  replied: number;
  bounced: number;
}

/** For each step: how many it reached, and what the messages it sent did. */
export async function journeyStats(orgId: string, journeyId: string, tests = false) {
  const parts = (await rawRecords(orgId, 'JourneyParticipant', eqData('journey', journeyId), 200000)).filter((p) => Boolean(p.data.isTest) === tests);
  const traces = (await rawRecords(orgId, 'MailingTrace', eqData('journey', journeyId), 200000)).filter((t) => Boolean(t.data.isTest) === tests);
  const out = new Map<string, StepStats>();
  const get = (id: string) => out.get(id) ?? out.set(id, { done: 0, skipped: 0, failed: 0, sent: 0, opened: 0, clicked: 0, replied: 0, bounced: 0 }).get(id)!;
  for (const p of parts) {
    for (const d of stepsOf(p)) {
      const s = get(d.step);
      if (d.result.startsWith('skipped')) s.skipped++;
      else if (d.result.startsWith('failed')) s.failed++;
      else s.done++;
    }
  }
  for (const t of traces) {
    const s = get(str(t.data.journeyStep));
    if (['Sent', 'Delivered', 'Opened', 'Clicked', 'Replied'].includes(str(t.data.status)) || t.data.sentAt) s.sent++;
    if (t.data.openedAt) s.opened++;
    if (t.data.clickedAt) s.clicked++;
    if (t.data.repliedAt) s.replied++;
    if (t.data.bouncedAt) s.bounced++;
  }
  const status = (k: string) => parts.filter((p) => str(p.data.status) === k).length;
  return { steps: out, participants: parts, running: status('Running'), completed: status('Completed'), exited: status('Exited') };
}
