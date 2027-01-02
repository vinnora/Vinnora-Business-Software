/**
 * Appraisals: asked for at any time by the employee or their manager, questions from the
 * department's template (two-way: feedback on the manager too), 360° feedback from private links,
 * review meetings, skills updated during the review, goals, and the skills evaluation over time.
 * Server-only.
 */
import { isId, isoDay, num, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { addDays, eqData } from '@/lib/inventory/stock';
import { siteOrigin } from '@/lib/crm/share-link';
import { sendEmail } from '@/lib/automation/senders';
import { hrSave, hrToken, isHr, managerUserOf, managesEmployee, type Values } from './common';

type Result = { ok: true; message: string; id?: string; href?: string } | { ok: false; error: string };
const lines = (v: unknown) => str(v).split('\n').map((l) => l.trim()).filter(Boolean);
/** Questions laid out to answer under: "1. Question\n   \n". */
export const prompts = (v: unknown) => lines(v).map((q, i) => `${i + 1}. ${q}\n`).join('\n');

export async function templateFor(orgId: string, department: unknown) {
  const all = (await rawRecords(orgId, 'AppraisalTemplate', undefined, 200)).filter((t) => t.data.isActive !== false);
  return all.find((t) => isId(department) && t.data.department === department) ?? all.find((t) => !isId(t.data.department)) ?? null;
}

export async function appraisalBeforeSave(cu: CU, next: Values, isNew: boolean) {
  if (!isNew) return;
  const orgId = cu.org.id;
  const emp = isId(next.employee) ? await rawRecord(orgId, 'Employee', next.employee) : null;
  if (!isId(next.template)) next.template = (await templateFor(orgId, emp?.data.department))?.id;
  const t = isId(next.template) ? await rawRecord(orgId, 'AppraisalTemplate', next.template) : null;
  if (t) {
    if (!str(next.employeeAnswers)) next.employeeAnswers = prompts(t.data.employeeQuestions) || undefined;
    if (!str(next.managerAnswers)) next.managerAnswers = prompts(t.data.managerQuestions) || undefined;
    if (!str(next.feedbackOnManager)) next.feedbackOnManager = prompts(t.data.managerFeedbackQuestions) || undefined;
  }
  if (!isId(next.reviewer) && emp) next.reviewer = (await managerUserOf(orgId, emp)) ?? undefined;
}

/** An appraisal asked for outside the yearly cycle, by the employee, their manager or HR. */
export async function requestAppraisal(cu: CU, employeeId: string, input: { reason?: string }): Promise<Result> {
  const orgId = cu.org.id;
  const emp = await rawRecord(orgId, 'Employee', employeeId);
  if (!emp) return { ok: false, error: 'Employee not found' };
  if (!isHr(cu) && emp.data.user !== cu.user.id && !(await managesEmployee(orgId, cu.user.id, emp))) return { ok: false, error: 'Only the employee, their managers or HR can ask for an appraisal' };
  const open = (await rawRecords(orgId, 'Appraisal', eqData('employee', emp.id), 200)).find((a) => a.data.status !== 'Completed');
  if (open) return { ok: false, error: `${open.name} is still open for ${emp.name}` };
  const { saveRecord } = await import('@/lib/data/records');
  const r = await hrSave(cu, 'Appraisal', null, { employee: emp.id, reviewPeriod: `On request, ${isoDay()}`, appraisalType: 'Annual', status: 'Self Review', dueDate: addDays(isoDay(), 14), requestedBy: cu.user.id, requestReason: str(input.reason) || undefined });
  // The template and reviewer, as for a new appraisal saved on the form.
  const fresh = await rawRecord(orgId, 'Appraisal', r.id);
  if (fresh) {
    const next: Values = { ...fresh.data };
    await appraisalBeforeSave(cu, next, true);
    await hrSave(cu, 'Appraisal', r.id, { template: next.template, employeeAnswers: next.employeeAnswers, managerAnswers: next.managerAnswers, feedbackOnManager: next.feedbackOnManager, reviewer: next.reviewer });
  }
  const reviewer = (await rawRecord(orgId, 'Appraisal', r.id))?.data.reviewer;
  for (const owner of [emp.data.user, reviewer].filter(isId)) {
    await saveRecord(cu, 'FollowUp', null, { name: `${owner === emp.data.user ? 'Your self-assessment' : `Review ${emp.name}`}: appraisal requested`.slice(0, 255), type: 'To-do', status: 'Open', priority: 'Normal', dueDate: addDays(isoDay(), 7), relatedObject: 'Appraisal', relatedId: r.id, ownerId: owner }, { quiet: true, skipDuplicateCheck: true });
  }
  return { ok: true, id: r.id, message: `Appraisal requested for ${emp.name}` };
}

/** Asks colleagues, team members or anyone by email for feedback, each from a private link. */
export async function askFeedback(cu: CU, appraisalId: string, input: { people: Record<string, string>; emails?: string; relation?: string }): Promise<Result> {
  const orgId = cu.org.id;
  const ap = await rawRecord(orgId, 'Appraisal', appraisalId);
  if (!ap) return { ok: false, error: 'Appraisal not found' };
  const emp = await rawRecord(orgId, 'Employee', ap.data.employee);
  const asks: { name: string; email: string; employee?: string; relation: string }[] = [];
  for (const [id, on] of Object.entries(input.people ?? {})) {
    if (on !== 'yes' || !isId(id)) continue;
    const e = await rawRecord(orgId, 'Employee', id);
    if (!e) continue;
    const relation = e.id === emp?.data.manager ? 'Manager' : e.data.manager === emp?.id ? 'Team Member' : 'Colleague';
    asks.push({ name: e.name, email: str(e.data.workEmail) || str(e.data.personalEmail), employee: e.id, relation });
  }
  for (const raw of str(input.emails).split(/[,;\s]+/).filter(Boolean)) if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw)) asks.push({ name: raw.split('@')[0], email: raw.toLowerCase(), relation: ['Manager', 'Colleague', 'Team Member', 'Other'].includes(str(input.relation)) ? str(input.relation) : 'Other' });
  if (!asks.length) return { ok: false, error: 'Tick people or type email addresses' };
  const origin = await siteOrigin();
  let sent = 0;
  const links: string[] = [];
  for (const a of asks.slice(0, 30)) {
    const { id } = await hrSave(cu, 'AppraisalFeedback', null, { appraisal: ap.id, reviewerName: a.name, reviewerEmail: a.email || undefined, reviewerEmployee: a.employee, relation: a.relation, status: 'Requested' });
    const link = `${origin}/hr/feedback/${hrToken('feedback', id)}`;
    links.push(`${a.name}: ${link}`);
    if (a.email) {
      const r = await sendEmail({ org: cu.org.id, fromName: cu.org.name, replyTo: cu.user.email, to: [a.email], subject: `Feedback for ${emp?.name ?? 'a colleague'}`, text: `Hello ${a.name},\n\nYour feedback on ${emp?.name ?? 'a colleague'} would help their appraisal. It takes a few minutes:\n${link}\n\nThank you,\n${cu.org.name}` });
      if (r.status === 'done') sent++;
    }
  }
  return { ok: true, message: sent ? `Asked ${asks.length} people; ${sent} emailed` : `Asked ${asks.length} people. Email is not set up, so share their links:\n${links.join('\n')}` };
}

export async function feedbackQuestions(orgId: string, fb: RawRecord) {
  const ap = await rawRecord(orgId, 'Appraisal', fb.data.appraisal);
  const t = isId(ap?.data.template) ? await rawRecord(orgId, 'AppraisalTemplate', ap.data.template) : null;
  const qs = lines(t?.data.peerQuestions);
  return { ap, emp: ap ? await rawRecord(orgId, 'Employee', ap.data.employee) : null, questions: qs.length ? qs : ['What does this person do well?', 'What could they do better?', 'Anything else to share?'] };
}

export async function submitFeedback(cu: CU, feedbackId: string, input: { answers: Record<string, string>; rating?: number; decline?: boolean }): Promise<Result> {
  const fb = await rawRecord(cu.org.id, 'AppraisalFeedback', feedbackId);
  if (!fb) return { ok: false, error: 'This link is no longer valid' };
  if (fb.data.status !== 'Requested') return { ok: true, message: 'Thank you, your feedback is already in.' };
  if (input.decline) {
    await hrSave(cu, 'AppraisalFeedback', fb.id, { status: 'Declined', submittedOn: isoDay() });
    return { ok: true, message: 'Noted. Thank you.' };
  }
  const { questions } = await feedbackQuestions(cu.org.id, fb);
  const text = questions.map((q, i) => `${q}\n${str(input.answers?.[`q${i + 1}`]).slice(0, 4000) || '—'}`).join('\n\n');
  if (!Object.values(input.answers ?? {}).some((x) => str(x))) return { ok: false, error: 'Answer at least one question' };
  const rating = Math.round(num(input.rating));
  await hrSave(cu, 'AppraisalFeedback', fb.id, { status: 'Submitted', answers: text, rating: rating >= 1 && rating <= 5 ? rating : undefined, submittedOn: isoDay() });
  return { ok: true, message: 'Thank you for your feedback!' };
}

/** A review meeting on the calendar, with the employee and the reviewer. */
export async function scheduleReview(cu: CU, appraisalId: string, input: { at: string; minutes?: number }): Promise<Result> {
  const ap = await rawRecord(cu.org.id, 'Appraisal', appraisalId);
  if (!ap) return { ok: false, error: 'Appraisal not found' };
  const start = Date.parse(str(input.at));
  if (!Number.isFinite(start)) return { ok: false, error: 'Choose the date and time' };
  const emp = await rawRecord(cu.org.id, 'Employee', ap.data.employee);
  const end = new Date(start + (num(input.minutes) || 45) * 60000).toISOString();
  // Rescheduling moves the meeting already booked.
  const prev = !str(ap.data.meetingAt) ? null : (await rawRecords(cu.org.id, 'Meeting', eqData('relatedId', ap.id), 50)).find((m) => str(m.name).startsWith('Appraisal review:') && str(m.data.startAt) > new Date().toISOString());
  await hrSave(cu, 'Meeting', prev?.id ?? null, { name: `Appraisal review: ${emp?.name ?? ''}`.slice(0, 200), startAt: new Date(start).toISOString(), endAt: end, mode: 'In Person', relatedObject: 'Appraisal', relatedId: ap.id, ownerId: isId(ap.data.reviewer) ? ap.data.reviewer : cu.user.id, agenda: 'Self-assessment, manager’s assessment, 360° feedback, goals and skills.' });
  await hrSave(cu, 'Appraisal', ap.id, { meetingAt: new Date(start).toISOString(), status: ap.data.status === 'Self Review' ? 'Manager Review' : ap.data.status });
  return { ok: true, message: `Review meeting on ${new Date(start).toLocaleString('en-IN', { timeZone: cu.org.timezone || 'Asia/Kolkata' })}` };
}

/** Skills evaluation: each person's skills at the start and end of a period, and who moved fastest against their team. */
export async function skillsEvaluation(orgId: string, from: string, to: string) {
  const [logs, skills, emps] = await Promise.all([rawRecords(orgId, 'SkillLog', undefined, 50000), rawRecords(orgId, 'EmployeeSkill', undefined, 50000), rawRecords(orgId, 'Employee', undefined, 20000)]);
  const empOf = new Map(emps.map((e) => [e.id, e]));
  const rows: { employee: RawRecord; skill: string; start: number; end: number; level: string }[] = [];
  for (const s of skills) {
    const e = empOf.get(str(s.data.employee));
    if (!e) continue;
    const mine = logs.filter((l) => l.data.employee === e.id && l.data.skill === s.name).sort((a, b) => str(a.data.loggedOn).localeCompare(str(b.data.loggedOn)) || a.name.localeCompare(b.name));
    const before = mine.filter((l) => str(l.data.loggedOn) < from).pop();
    const firstIn = mine.find((l) => str(l.data.loggedOn) >= from && str(l.data.loggedOn) <= to);
    const endLog = mine.filter((l) => str(l.data.loggedOn) <= to).pop();
    const start = before ? num(before.data.toPct) : firstIn ? num(firstIn.data.fromPct) : num(s.data.levelPct);
    const end = endLog ? num(endLog.data.toPct) : num(s.data.levelPct);
    rows.push({ employee: e, skill: s.name, start, end, level: str(endLog?.data.toLevel) || str(s.data.level) });
  }
  // Average change per department and skill, to spot people moving faster than their team.
  const team = new Map<string, number[]>();
  for (const r of rows) {
    const k = `${str(r.employee.data.department)}|${r.skill}`;
    team.set(k, [...(team.get(k) ?? []), r.end - r.start]);
  }
  return rows
    .map((r) => {
      const t = team.get(`${str(r.employee.data.department)}|${r.skill}`) ?? [0];
      const avg = t.reduce((s, x) => s + x, 0) / t.length;
      const change = r.end - r.start;
      return { ...r, change, teamAvg: Math.round(avg * 10) / 10, ahead: t.length > 1 && change > avg + 10 };
    })
    .sort((a, b) => b.change - a.change || a.employee.name.localeCompare(b.employee.name));
}
