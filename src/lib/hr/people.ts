/**
 * Employees: skills with their history, courses that add to the resume, contracts as dated versions
 * (the running one sets the employee's current wage, department and schedule), onboarding and
 * offboarding plans, the reporting line, signature requests from the employee record, and where
 * everyone is today (office, home, elsewhere, off). Server-only.
 */
import { isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { addDays, eqData } from '@/lib/inventory/stock';
import { siteOrigin } from '@/lib/crm/share-link';
import { sendEmail } from '@/lib/automation/senders';
import { WEEKDAYS } from '@/lib/metadata/hr-objects';
import { employees, hrSave, hrToken, isCurrent, isHr, managerUserOf, openHrToken, weekday, type Values } from './common';
import { dayIn } from './attendance';
import { LIVE } from './leave';

type Result = { ok: true; message: string; id?: string; href?: string } | { ok: false; error: string };
const lines = (v: unknown) => str(v).split('\n').map((l) => l.trim()).filter(Boolean);

/* ------------------------------------------------------------------ */
/* Skills and courses                                                  */
/* ------------------------------------------------------------------ */

export const levelsOf = (t: RawRecord | null) => {
  const l = lines(t?.data.levels);
  return l.length ? l : ['Beginner', 'Intermediate', 'Advanced', 'Expert'];
};
export const skillsOf = (t: RawRecord | null) => lines(t?.data.skills);
export const levelPct = (t: RawRecord | null, level: string) => {
  const l = levelsOf(t);
  const i = l.findIndex((x) => x.toLowerCase() === level.trim().toLowerCase());
  return i < 0 ? null : Math.round(((i + 1) / l.length) * 100);
};

export async function skillBeforeSave(cu: CU, next: Values, before: Values | null, errors: Record<string, string>) {
  const t = isId(next.skillType) ? await rawRecord(cu.org.id, 'SkillType', next.skillType) : null;
  if (!t) return;
  const skill = str(next.name);
  const known = skillsOf(t).find((s) => s.toLowerCase() === skill.toLowerCase());
  if (skill && !known) errors.name ||= `Not a skill of ${t.name}: ${skillsOf(t).join(', ')}`;
  else if (known) next.name = known;
  const pct = levelPct(t, str(next.level));
  if (pct === null) errors.level ||= `Use one of: ${levelsOf(t).join(', ')}`;
  else {
    next.level = levelsOf(t).find((x) => x.toLowerCase() === str(next.level).toLowerCase());
    next.levelPct = pct;
    if (!before || before.level !== next.level) next.assessedOn = isoDay();
  }
  if (!before && isId(next.employee) && known) {
    const dup = (await rawRecords(cu.org.id, 'EmployeeSkill', eqData('employee', str(next.employee)), 500)).find((s) => s.name.toLowerCase() === known.toLowerCase() && s.data.skillType === t.id);
    if (dup) errors.name ||= `${known} is already on this employee: change its level there`;
  }
}

/** Every change of level is kept, for the skills evaluation. */
export async function skillAfterSave(cu: CU, saved: Values, before: Values | null) {
  if (before && before.level === saved.level) return;
  await hrSave(cu, 'SkillLog', null, {
    employee: saved.employee,
    skillType: saved.skillType,
    skill: saved.name,
    fromLevel: before?.level ?? undefined,
    toLevel: saved.level,
    fromPct: before ? num(before.levelPct) : 0,
    toPct: num(saved.levelPct),
    loggedOn: isoDay(),
    appraisal: isId(saved.appraisal) ? saved.appraisal : undefined,
  });
}

/** Sets an employee's level in a skill (adding the skill when new). */
export async function setSkill(cu: CU, employeeId: string, skillTypeId: string, skill: string, level: string, appraisalId?: string): Promise<Result> {
  const { saveRecord } = await import('@/lib/data/records');
  const have = (await rawRecords(cu.org.id, 'EmployeeSkill', eqData('employee', employeeId), 500)).find((s) => s.data.skillType === skillTypeId && s.name.toLowerCase() === skill.trim().toLowerCase());
  const v = { employee: employeeId, skillType: skillTypeId, name: skill.trim(), level, ...(appraisalId ? { appraisal: appraisalId } : {}) };
  const r = await saveRecord(cu, 'EmployeeSkill', have?.id ?? null, v, { quiet: true, skipDuplicateCheck: true });
  return { ok: true, message: `${skill}: ${level}`, id: r.id };
}

export async function enrolmentBeforeSave(next: Values, before: Values | null) {
  if (next.status === 'Completed' && before?.status !== 'Completed') {
    next.completedOn ||= isoDay();
    next.progress = 100;
  }
  if (num(next.progress) >= 100 && next.status !== 'Completed') next.status = 'Completed';
  if (num(next.progress) > 0 && next.status === 'Assigned') next.status = 'In Progress';
}

/** A finished course goes on the resume and lifts the skill it builds. */
export async function enrolmentAfterSave(cu: CU, saved: Values, before: Values | null) {
  if (saved.status !== 'Completed' || before?.status === 'Completed') return;
  const orgId = cu.org.id;
  const course = await rawRecord(orgId, 'Course', saved.course);
  if (!course || !isId(saved.employee)) return;
  await hrSave(cu, 'ResumeLine', null, { name: course.name, employee: saved.employee, lineType: 'Internal Training', organisation: cu.org.name, fromDate: str(saved.completedOn) || isoDay(), toDate: str(saved.completedOn) || isoDay(), description: str(course.data.description).slice(0, 2000) || undefined });
  const t = isId(course.data.skillType) ? await rawRecord(orgId, 'SkillType', course.data.skillType) : null;
  if (t && str(course.data.skill) && str(course.data.skillLevel)) {
    const have = (await rawRecords(orgId, 'EmployeeSkill', eqData('employee', str(saved.employee)), 500)).find((s) => s.data.skillType === t.id && s.name.toLowerCase() === str(course.data.skill).toLowerCase());
    if (!have || num(have.data.levelPct) < (levelPct(t, str(course.data.skillLevel)) ?? 0)) await setSkill(cu, str(saved.employee), t.id, str(course.data.skill), str(course.data.skillLevel)).catch(() => null);
  }
}

/* ------------------------------------------------------------------ */
/* Contracts                                                           */
/* ------------------------------------------------------------------ */

export async function contractBeforeSave(cu: CU, id: string | null, next: Values, before: Values | null, errors: Record<string, string>) {
  const orgId = cu.org.id;
  if (next.isTemplate !== true && !isId(next.employee)) errors.employee ||= 'Choose the employee (or tick Template)';
  if (next.isTemplate !== true && !str(next.startDate)) errors.startDate ||= 'Enter the start date';
  if (str(next.endDate) && str(next.startDate) && str(next.endDate) < str(next.startDate)) errors.endDate ||= 'Ends before it starts';
  if (!(num(next.wage) > 0)) errors.wage ||= 'Enter the monthly wage';
  if (num(next.wage) !== num(before?.wage) || next.salaryStructure !== before?.salaryStructure || !before) {
    const { simulate } = await import('./payroll');
    const s = isId(next.salaryStructure) ? await rawRecord(orgId, 'SalaryStructure', next.salaryStructure) : null;
    const sim = simulate(num(next.wage), s, { meal: num(next.mealAllowance), mobile: num(next.mobileAllowance) });
    next.employerCostMonthly = round2(sim.pfEmployer + sim.esiEmployer + sim.benefits);
  }
  if (next.isTemplate === true) {
    if (str(next.status) === 'Running') next.status = 'Draft';
    return;
  }
  // A running contract that starts later ends the one before it (the new version takes over).
  if (str(next.status) === 'Running' && isId(next.employee) && (before?.status !== 'Running' || before?.startDate !== next.startDate)) {
    const start = str(next.startDate);
    for (const c of await rawRecords(orgId, 'EmployeeContract', eqData('employee', str(next.employee)), 500)) {
      if (c.id === id || c.data.isTemplate === true || c.data.status !== 'Running') continue;
      if (str(c.data.startDate) >= start) errors.startDate ||= `${c.name} is running from ${str(c.data.startDate)}: a new contract must start after it`;
      else if (!str(c.data.endDate) || str(c.data.endDate) >= start) await hrSave(cu, 'EmployeeContract', c.id, { endDate: addDays(start, -1), status: addDays(start, -1) < isoDay() ? 'Expired' : 'Running' });
    }
  }
}

/** The running contract sets the employee's current contract, CTC, department, designation and schedule. */
export async function syncEmployeeContract(cu: CU, employeeId: string, day = isoDay()) {
  const orgId = cu.org.id;
  const emp = await rawRecord(orgId, 'Employee', employeeId);
  if (!emp) return;
  const list = (await rawRecords(orgId, 'EmployeeContract', eqData('employee', employeeId), 500)).filter((c) => c.data.isTemplate !== true && c.data.status === 'Running');
  const now = list.filter((c) => str(c.data.startDate) <= day && (!str(c.data.endDate) || str(c.data.endDate) >= day)).sort((a, b) => str(b.data.startDate).localeCompare(str(a.data.startDate)))[0] ?? list.sort((a, b) => str(a.data.startDate).localeCompare(str(b.data.startDate)))[0];
  if (!now) return;
  const patch: Values = { currentContract: now.id, ctc: Math.round((num(now.data.wage) + num(now.data.employerCostMonthly)) * 12) };
  if (isId(now.data.department)) patch.department = now.data.department;
  if (str(now.data.designation)) patch.designation = now.data.designation;
  if (isId(now.data.workSchedule)) patch.workSchedule = now.data.workSchedule;
  if (Object.entries(patch).some(([k, v]) => emp.data[k] !== v)) await hrSave(cu, 'Employee', employeeId, patch);
}

/* ------------------------------------------------------------------ */
/* Activity plans                                                      */
/* ------------------------------------------------------------------ */

const FOLLOW_TYPE: Record<string, string> = { Call: 'Call', Email: 'Email' };

export async function defaultPlan(orgId: string, planType: string, department: unknown) {
  const plans = (await rawRecords(orgId, 'ActivityPlan', eqData('planType', planType), 100)).filter((p) => p.data.isActive !== false);
  return plans.find((p) => isId(department) && p.data.department === department) ?? plans.find((p) => !isId(p.data.department)) ?? null;
}

/** Launches a plan for an employee: each activity becomes a to-do for whoever does it, due relative to the reference day. */
export async function launchPlan(cu: CU, employeeId: string, planId: string | null, refDay?: string): Promise<Result> {
  const orgId = cu.org.id;
  const emp = await rawRecord(orgId, 'Employee', employeeId);
  if (!emp) return { ok: false, error: 'Employee not found' };
  const plan = isId(planId) ? await rawRecord(orgId, 'ActivityPlan', planId) : null;
  if (!plan) return { ok: false, error: 'Choose a plan' };
  const steps = (await rawRecords(orgId, 'ActivityPlanStep', eqData('plan', plan.id), 200)).sort((a, b) => num(a.data.sequence) - num(b.data.sequence));
  if (!steps.length) return { ok: false, error: `${plan.name} has no activities` };
  const offboarding = plan.data.planType === 'Offboarding';
  const ref = refDay && /^\d{4}-\d{2}-\d{2}$/.test(refDay) ? refDay : (offboarding ? str(emp.data.lastWorkingDay) : str(emp.data.dateOfJoining)) || isoDay();
  const dep = isId(emp.data.department) ? await rawRecord(orgId, 'Department', emp.data.department) : null;
  const coach = isId(emp.data.coach) ? await rawRecord(orgId, 'Employee', emp.data.coach) : null;
  const manager = await managerUserOf(orgId, emp);
  const { saveRecord } = await import('@/lib/data/records');
  let n = 0;
  for (const s of steps) {
    const who = str(s.data.responsible);
    const owner =
      who === 'Employee' ? (isId(emp.data.user) ? emp.data.user : null)
      : who === 'Manager' ? manager
      : who === 'Coach' ? (isId(coach?.data.user) ? coach.data.user : null)
      : who === 'Specific User' ? (isId(s.data.user) ? s.data.user : null)
      : isId(dep?.data.hrOfficer) ? dep.data.hrOfficer : null;
    const due = addDays(ref < isoDay() && !offboarding ? isoDay() : ref, num(s.data.dueAfterDays));
    const note = [str(s.data.description), str(s.data.linkUrl) ? `Open: ${str(s.data.linkUrl)}` : '', owner ? '' : `(For the ${who.toLowerCase()}, who has no user: assigned to you)`].filter(Boolean).join('\n');
    await saveRecord(
      cu,
      'FollowUp',
      null,
      { name: `${emp.name}: ${s.name}`.slice(0, 255), type: FOLLOW_TYPE[str(s.data.activityType)] ?? 'To-do', status: 'Open', priority: 'Normal', dueDate: due, relatedObject: 'Employee', relatedId: emp.id, comments: note || undefined, ownerId: owner ?? cu.user.id },
      { quiet: true, skipDuplicateCheck: true },
    );
    n++;
  }
  return { ok: true, message: `${plan.name}: ${n} activit${n === 1 ? 'y' : 'ies'} planned for ${emp.name}` };
}

/* ------------------------------------------------------------------ */
/* Reporting line                                                      */
/* ------------------------------------------------------------------ */

export function chainOf(all: RawRecord[], emp: RawRecord) {
  const byId = new Map(all.map((e) => [e.id, e]));
  const up: RawRecord[] = [];
  let cur = emp;
  for (let i = 0; i < 12 && isId(cur.data.manager); i++) {
    const m = byId.get(cur.data.manager);
    if (!m || up.includes(m)) break;
    up.unshift(m);
    cur = m;
  }
  return { up, reports: all.filter((e) => e.data.manager === emp.id && isCurrent(e)) };
}

export interface OrgNode {
  e: RawRecord;
  children: OrgNode[];
}
/** Everyone in a tree under their managers; people without a manager at the top. */
export function orgTree(all: RawRecord[]): OrgNode[] {
  const live = all.filter((e) => isCurrent(e));
  const ids = new Set(live.map((e) => e.id));
  const build = (e: RawRecord, depth: number): OrgNode => ({ e, children: depth > 12 ? [] : live.filter((x) => x.data.manager === e.id).map((x) => build(x, depth + 1)) });
  return live.filter((e) => !isId(e.data.manager) || !ids.has(e.data.manager)).map((e) => build(e, 0));
}

/* ------------------------------------------------------------------ */
/* Where everyone is                                                   */
/* ------------------------------------------------------------------ */

export const PLACE_KEYS = WEEKDAYS.map((d) => `home${d}`);

/** Where someone plans to work on a day, from their week (Office, Home, Other Location, Not Working). */
export const plannedPlace = (e: RawRecord, day: string) => str(e.data[PLACE_KEYS[weekday(day)]]) || (weekday(day) >= 5 ? 'Not Working' : 'Office');

export async function whereToday(orgId: string, day = isoDay(), tz = 'Asia/Kolkata') {
  const all = (await employees(orgId)).filter((e) => isCurrent(e, day));
  const leave = (await rawRecords(orgId, 'LeaveRequest', undefined, 20000)).filter((r) => LIVE.includes(str(r.data.status)) && str(r.data.fromDate) <= day && (str(r.data.toDate) || str(r.data.fromDate)) >= day);
  const att = (await rawRecords(orgId, 'Attendance', undefined, 20000)).filter((a) => dayIn(str(a.data.checkIn), tz) === day);
  return all.map((e) => {
    const off = leave.find((r) => r.data.employee === e.id);
    const a = att.filter((x) => x.data.employee === e.id).sort((x, y) => str(y.data.checkIn).localeCompare(str(x.data.checkIn)))[0];
    const place = off && off.data.status === 'Approved' ? 'Time Off' : a ? (a.data.mode === 'Home' ? 'Home' : a.data.mode === 'Field / Remote' ? 'Other Location' : 'Office') : plannedPlace(e, day);
    return { e, place, off: off ?? null, in: a ? !str(a.data.checkOut) : false, checkedIn: a ? str(a.data.checkIn) : null };
  });
}

/* ------------------------------------------------------------------ */
/* Signature requests                                                  */
/* ------------------------------------------------------------------ */

/** Sends a document to an employee to sign from a private link. */
export async function requestSignature(cu: CU, employeeId: string, input: { title: string; documentUrl: string; documentType?: string; message?: string }): Promise<Result> {
  const orgId = cu.org.id;
  const emp = await rawRecord(orgId, 'Employee', employeeId);
  if (!emp) return { ok: false, error: 'Employee not found' };
  const to = str(emp.data.workEmail) || str(emp.data.personalEmail);
  if (!to) return { ok: false, error: `${emp.name} has no email` };
  if (!/^https?:\/\//.test(str(input.documentUrl))) return { ok: false, error: 'Give a link to the document (https://…)' };
  const types = ['Contract', 'NDA', 'Offer Letter', 'Policy Acknowledgement', 'Other'];
  const { id } = await hrSave(cu, 'SignRequest', null, {
    name: str(input.title).slice(0, 200) || 'Document to sign',
    documentType: types.includes(str(input.documentType)) ? input.documentType : 'Other',
    documentUrl: input.documentUrl,
    employee: emp.id,
    status: 'Sent',
    sentOn: isoDay(),
    message: str(input.message) || undefined,
  });
  const signer = await hrSave(cu, 'Signer', null, { name: emp.name, signRequest: id, email: to, role: 'Signer', status: 'Pending' });
  const link = `${await siteOrigin()}/hr/sign/${hrToken('sign', signer.id)}`;
  const r = await sendEmail({ org: cu.org.id, fromName: cu.org.name, replyTo: cu.user.email, to: [to], subject: `Please sign: ${str(input.title) || 'document'}`, text: `Hello ${emp.name},\n\n${str(input.message) || 'Please review and sign this document.'}\n\nOpen and sign: ${link}\n\n${cu.org.name}` });
  return { ok: true, id, href: link, message: r.status === 'done' ? `Sent to ${to}` : `Sign request created. Email is not set up, so share this link: ${link}` };
}

/** A signer's own link. */
export async function openSigner(token: string) {
  const id = openHrToken('sign', token);
  if (!id) return null;
  const { adminForRecord } = await import('./public');
  return adminForRecord('Signer', id);
}

export async function signAsSigner(token: string, input: { name: string; signature: string; agree: boolean }): Promise<Result> {
  const o = await openSigner(token);
  if (!o) return { ok: false, error: 'This link is no longer valid' };
  const { cu, record: s } = o;
  if (s.data.status === 'Signed') return { ok: true, message: 'Already signed. Thank you!' };
  const req = await rawRecord(cu.org.id, 'SignRequest', s.data.signRequest);
  if (!req || ['Cancelled', 'Expired', 'Declined'].includes(str(req.data.status))) return { ok: false, error: 'This request is no longer open' };
  const name = str(input.name).replace(/\s+/g, ' ');
  if (name.length < 2) return { ok: false, error: 'Type your full name' };
  if (!input.agree) return { ok: false, error: 'Tick the box to sign' };
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(str(input.signature)) || str(input.signature).length > 400000) return { ok: false, error: 'Sign in the box, or type your name.' };
  await hrSave(cu, 'Signer', s.id, { status: 'Signed', signedAt: new Date().toISOString() });
  await patchData(cu.org.id, s.id, { signature: input.signature, signedName: name });
  const all = await rawRecords(cu.org.id, 'Signer', eqData('signRequest', req.id), 50);
  const left = all.filter((x) => x.id !== s.id && x.data.role !== 'Copy Only (CC)' && x.data.status !== 'Signed');
  await hrSave(cu, 'SignRequest', req.id, left.length ? { status: 'Partly Signed' } : { status: 'Signed', completedOn: isoDay() });
  return { ok: true, message: 'Signed. Thank you!' };
}

/** Counts behind the smart buttons on an employee. */
export async function employeeStats(cu: CU, emp: RawRecord) {
  const orgId = cu.org.id;
  const day = isoDay();
  const [shifts, sheets, cars, gear, contracts, signs, courses, goals, skills, apprs] = await Promise.all([
    rawRecords(orgId, 'Shift', eqData('employee', emp.id), 2000),
    rawRecords(orgId, 'Timesheet', eqData('employee', emp.id), 5000),
    rawRecords(orgId, 'Vehicle', eqData('driver', emp.id), 50),
    rawRecords(orgId, 'Equipment', eqData('assignedEmployee', emp.id), 200),
    isHr(cu) ? rawRecords(orgId, 'EmployeeContract', eqData('employee', emp.id), 200) : Promise.resolve([]),
    rawRecords(orgId, 'SignRequest', eqData('employee', emp.id), 200),
    rawRecords(orgId, 'CourseEnrolment', eqData('employee', emp.id), 200),
    rawRecords(orgId, 'AppraisalGoal', eqData('employee', emp.id), 200),
    rawRecords(orgId, 'EmployeeSkill', eqData('employee', emp.id), 200),
    isHr(cu) ? rawRecords(orgId, 'Appraisal', eqData('employee', emp.id), 200) : Promise.resolve([]),
  ]);
  const weekAgo = addDays(day, -7);
  const latest = contracts.filter((c) => c.data.isTemplate !== true).sort((a, b) => str(b.data.startDate).localeCompare(str(a.data.startDate)))[0] ?? null;
  return {
    shiftsAhead: shifts.filter((s) => str(s.data.startAt).slice(0, 10) >= day && !['Cancelled', 'Done'].includes(str(s.data.status))).length,
    hoursWeek: round2(sheets.filter((t) => str(t.data.workDate) >= weekAgo && str(t.data.workDate) <= day).reduce((s, t) => s + num(t.data.hours), 0)),
    cars,
    gearCount: gear.length,
    gearCost: round2(gear.reduce((s, g) => s + num(g.data.purchaseCost), 0)),
    contract: latest,
    contractLive: latest ? latest.data.status === 'Running' && (!str(latest.data.endDate) || str(latest.data.endDate) >= day) : false,
    signed: signs.filter((s) => s.data.status === 'Signed').length,
    toSign: signs.filter((s) => ['Sent', 'Partly Signed'].includes(str(s.data.status))).length,
    courses: courses.length,
    coursesDone: courses.filter((c) => c.data.status === 'Completed').length,
    courseProgress: courses.length ? Math.round(courses.reduce((s, c) => s + num(c.data.progress), 0) / courses.length) : 0,
    goalsOpen: goals.filter((g) => !['Done', 'Dropped'].includes(str(g.data.status))).length,
    skills: skills.length,
    appraisals: apprs.length,
  };
}
