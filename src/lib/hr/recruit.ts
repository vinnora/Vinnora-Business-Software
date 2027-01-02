/**
 * Recruitment: the careers page and applying with a resume and screening questions, applications by
 * email, interview slots candidates book themselves, online offers with a salary configurator and
 * e-signature, and hiring in one click (employee, contract from the template, onboarding plan).
 * Server-only.
 */
import { attempt } from '@/lib/db';
import { isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { addDays, eqData } from '@/lib/inventory/stock';
import { gradeWorksheet, parseWorksheet } from '@/lib/manufacturing/quality';
import { siteOrigin } from '@/lib/crm/share-link';
import { createPublicLink } from '@/lib/public-links';
import { sendEmail } from '@/lib/automation/senders';
import { attachFiles } from '@/lib/sales/inbound';
import { WEEKDAYS } from '@/lib/metadata/hr-objects';
import { employeeOfUser, hrSave, hrToken, weekday, type Values } from './common';
import { defaultPlan, launchPlan } from './people';
import { carPerquisite, simulate, wageForCtc, type Simulation } from './payroll';

type Result = { ok: true; message: string; id?: string; href?: string } | { ok: false; error: string };
const CLOSED_STAGES = ['Hired', 'Rejected', 'Withdrawn'];

export async function applicantBeforeSave(next: Values, before: Values | null) {
  if (!before || next.stage !== before.stage) next.stageChangedOn = isoDay();
  if (isId(next.employee) && next.stage !== 'Hired' && !CLOSED_STAGES.includes(str(next.stage))) next.stage = 'Hired';
}

export async function applicantAfterSave(cu: CU, id: string, saved: Values, before: Values | null) {
  if (saved.stage === 'Hired' && before?.stage !== 'Hired' && !isId(saved.employee)) await attempt('[recruitment] hire', () => hire(cu, id));
}

export async function publishedJobs(orgId: string) {
  return (await rawRecords(orgId, 'JobOpening', undefined, 500)).filter((j) => j.data.isPublished === true && j.data.status === 'Open').sort((a, b) => a.name.localeCompare(b.name));
}

export interface ApplyInput {
  name: string;
  email: string;
  mobile?: string;
  city?: string;
  experienceYears?: number;
  linkedin?: string;
  answers: Record<string, string>;
  resume?: { name: string; type: string; bytes: Buffer } | null;
}

/** An application from the careers page (or by email). */
export async function apply(cu: CU, jobId: string, a: ApplyInput, source = 'Careers Page'): Promise<Result> {
  const job = await rawRecord(cu.org.id, 'JobOpening', jobId);
  if (!job || job.data.status !== 'Open') return { ok: false, error: 'This job is no longer open' };
  const name = str(a.name).replace(/\s+/g, ' ').slice(0, 120);
  const email = str(a.email).toLowerCase();
  if (name.length < 2) return { ok: false, error: 'Enter your name' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'Enter a valid email' };
  const dup = (await rawRecords(cu.org.id, 'Applicant', eqData('jobOpening', jobId), 5000)).find((x) => str(x.data.email).toLowerCase() === email && !CLOSED_STAGES.includes(str(x.data.stage)));
  if (dup) return { ok: true, message: 'You have already applied for this job. We will be in touch.' , id: dup.id };
  const qs = parseWorksheet(job.data.screeningQuestions);
  let answers: string | undefined;
  let score: number | undefined;
  if (qs.length) {
    const g = gradeWorksheet(qs, a.answers ?? {});
    const graded = qs.filter((q) => q.kind !== 'text');
    answers = g.lines.join('\n');
    score = graded.length ? Math.round(((graded.length - g.problems.length) / graded.length) * 100) : undefined;
    const missing = qs.filter((q) => q.kind !== 'text' && !str(a.answers?.[q.key]));
    if (missing.length && source === 'Careers Page') return { ok: false, error: `Please answer: ${missing[0].text}` };
  }
  const { id } = await hrSave(cu, 'Applicant', null, {
    name,
    jobOpening: jobId,
    email,
    mobile: str(a.mobile).slice(0, 20) || undefined,
    city: str(a.city).slice(0, 80) || undefined,
    experienceYears: Number.isFinite(Number(a.experienceYears)) && str(a.experienceYears) ? Number(a.experienceYears) : undefined,
    linkedin: /^https?:\/\//.test(str(a.linkedin)) ? a.linkedin : undefined,
    stage: 'New',
    source,
    screeningAnswers: answers,
    screeningScore: score !== undefined ? Math.max(0, score) : undefined,
    stageChangedOn: isoDay(),
    ownerId: isId(job.data.recruiter) ? job.data.recruiter : undefined,
  });
  if (a.resume?.bytes.length) await attachFiles(cu, 'Applicant', id, [a.resume]);
  const { saveRecord } = await import('@/lib/data/records');
  await saveRecord(cu, 'FollowUp', null, { name: `New applicant for ${job.name}: ${name}`.slice(0, 255), type: 'To-do', status: 'Open', priority: 'Normal', dueDate: isoDay(), relatedObject: 'Applicant', relatedId: id, ownerId: isId(job.data.recruiter) ? job.data.recruiter : isId(job.data.hiringManager) ? job.data.hiringManager : cu.user.id }, { quiet: true, skipDuplicateCheck: true });
  return { ok: true, id, message: 'Thank you for applying! We will be in touch.' };
}

/* ------------------------------------------------------------------ */
/* Interviews candidates book themselves                               */
/* ------------------------------------------------------------------ */

/** "2026-12-10" + "10:30" in a time zone → an ISO moment. */
export function zoned(day: string, hhmm: string, tz: string) {
  const guess = new Date(`${day}T${hhmm}:00Z`);
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(guess);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const shown = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'));
  return new Date(guess.getTime() - (shown - guess.getTime())).toISOString();
}
const minutes = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(str(hhmm));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Free slots in the next two weeks on the job's interview days and hours, not taken by other candidates. */
export async function interviewSlots(cu: CU, job: RawRecord, exclude?: string) {
  const tz = cu.org.timezone || 'Asia/Kolkata';
  const raw = job.data.interviewDays;
  const days = (Array.isArray(raw) ? raw.map(String) : str(raw).split(/[;,]/)).map((d) => d.trim()).filter(Boolean);
  const a = minutes(str(job.data.interviewFrom) || '10:00');
  const b = minutes(str(job.data.interviewTo) || '17:00');
  const len = num(job.data.interviewMinutes) || 45;
  if (!days.length || a === null || b === null || b <= a) return [];
  const taken = new Set(
    (await rawRecords(cu.org.id, 'Applicant', undefined, 20000))
      .filter((x) => x.id !== exclude && str(x.data.interviewAt) && (x.data.jobOpening === job.id || (isId(job.data.recruiter) && x.data.interviewer === job.data.recruiter)))
      .map((x) => new Date(str(x.data.interviewAt)).toISOString()),
  );
  const out: { iso: string; day: string; time: string }[] = [];
  const now = Date.now() + 12 * 3600000;
  for (let i = 1; i <= 14 && out.length < 60; i++) {
    const day = addDays(isoDay(), i);
    if (!days.includes(WEEKDAYS[weekday(day)])) continue;
    for (let m = a; m + len <= b; m += len) {
      const hhmm = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const iso = zoned(day, hhmm, tz);
      if (Date.parse(iso) < now || taken.has(iso)) continue;
      out.push({ iso, day, time: hhmm });
    }
  }
  return out;
}

export async function bookInterview(cu: CU, applicantId: string, iso: string): Promise<Result> {
  const app = await rawRecord(cu.org.id, 'Applicant', applicantId);
  if (!app || CLOSED_STAGES.includes(str(app.data.stage))) return { ok: false, error: 'This application is closed' };
  const job = await rawRecord(cu.org.id, 'JobOpening', app.data.jobOpening);
  if (!job) return { ok: false, error: 'Job not found' };
  const slot = (await interviewSlots(cu, job, app.id)).find((s) => s.iso === new Date(iso).toISOString());
  if (!slot) return { ok: false, error: 'That time is no longer free: choose another' };
  const end = new Date(Date.parse(slot.iso) + (num(job.data.interviewMinutes) || 45) * 60000).toISOString();
  const who = isId(job.data.recruiter) ? job.data.recruiter : isId(job.data.hiringManager) ? job.data.hiringManager : undefined;
  await hrSave(cu, 'Applicant', app.id, { interviewAt: slot.iso, interviewer: who, stage: ['New', 'Screening'].includes(str(app.data.stage)) ? 'Interview' : app.data.stage, stageChangedOn: ['New', 'Screening'].includes(str(app.data.stage)) ? isoDay() : undefined });
  // Re-booking moves the interview meeting rather than adding a second one.
  const prev = (await rawRecords(cu.org.id, 'Meeting', eqData('relatedId', app.id), 50)).find((m) => str(m.name).startsWith('Interview:') && str(m.data.startAt) > new Date().toISOString());
  await hrSave(cu, 'Meeting', prev?.id ?? null, { name: `Interview: ${app.name} for ${job.name}`.slice(0, 200), startAt: slot.iso, endAt: end, mode: 'Video Call', relatedObject: 'Applicant', relatedId: app.id, ownerId: who });
  return { ok: true, message: `Booked for ${slot.day} at ${slot.time}. See you then!` };
}

export const interviewLink = async (applicantId: string) => `${await siteOrigin()}/hr/interview/${hrToken('interview', applicantId)}`;
export const offerLink = async (applicantId: string) => `${await siteOrigin()}/hr/offer/${hrToken('offer', applicantId)}`;

/** Emails the candidate a link to book their interview. */
export async function inviteToBook(cu: CU, applicantId: string): Promise<Result> {
  const app = await rawRecord(cu.org.id, 'Applicant', applicantId);
  if (!app) return { ok: false, error: 'Applicant not found' };
  const job = await rawRecord(cu.org.id, 'JobOpening', app.data.jobOpening);
  if (!str(job?.data.interviewDays)) return { ok: false, error: 'Set the interview days and hours on the job first' };
  const link = await interviewLink(app.id);
  const r = await sendEmail({ org: cu.org.id, fromName: cu.org.name, replyTo: cu.user.email, to: [str(app.data.email)], subject: `Interview for ${job!.name}: choose a time`, text: `Hello ${app.name},\n\nThank you for applying for ${job!.name}. Please choose a time for your interview here:\n${link}\n\n${cu.org.name}` });
  return { ok: true, href: link, message: r.status === 'done' ? `Invitation sent to ${str(app.data.email)}` : `Email is not set up: send the candidate this link: ${link}` };
}

/* ------------------------------------------------------------------ */
/* Offers                                                              */
/* ------------------------------------------------------------------ */

export const BENEFITS = [
  { key: 'meal', label: 'Meal card', monthly: 2200, hint: '₹2,200 a month on a meal card' },
  { key: 'mobile', label: 'Mobile & internet', monthly: 1000, hint: '₹1,000 a month' },
] as const;
export interface Choice {
  meal?: boolean;
  mobile?: boolean;
  extraLeave?: number;
  car?: string;
}

export async function offerParts(cu: CU, app: RawRecord) {
  const job = await rawRecord(cu.org.id, 'JobOpening', app.data.jobOpening);
  const template = isId(job?.data.contractTemplate) ? await rawRecord(cu.org.id, 'EmployeeContract', job.data.contractTemplate) : null;
  const sid = isId(job?.data.salaryStructure) ? job.data.salaryStructure : template?.data.salaryStructure;
  const structure = isId(sid) ? await rawRecord(cu.org.id, 'SalaryStructure', sid) : null;
  // Cars waiting for a driver, with their monthly lease.
  const cars: { id: string; name: string; lease: number; perquisite: number }[] = [];
  for (const v of await rawRecords(cu.org.id, 'Vehicle', undefined, 500)) {
    if (isId(v.data.driver) || isId(v.data.futureDriver) || v.data.status === 'In Service') continue;
    const lease = (await rawRecords(cu.org.id, 'FleetContract', eqData('vehicle', v.id), 20)).find((c) => c.data.contractType === 'Leasing' && c.data.status === 'Running');
    const monthly = lease ? num(lease.data.recurringCost) / ({ Quarter: 3, Year: 12 }[str(lease.data.frequency) as 'Quarter'] ?? 1) : 0;
    cars.push({ id: v.id, name: [str(v.data.make), str(v.data.model), v.name].filter(Boolean).join(' '), lease: round2(monthly), perquisite: carPerquisite({ ...v, data: { ...v.data, personalUse: v.data.personalUse !== false } }) });
  }
  return { job, template, structure, cars };
}

/** The package a candidate picks within the offered yearly cost: what they are paid, take home and cost. */
export function configure(ctc: number, structure: RawRecord | null, choice: Choice, cars: { id: string; lease: number; perquisite: number }[], ptState?: string): Simulation & { car: number; leaveCost: number; extraLeave: number } {
  const meal = choice.meal ? BENEFITS[0].monthly : 0;
  const mobile = choice.mobile ? BENEFITS[1].monthly : 0;
  const car = cars.find((c) => c.id === choice.car);
  const extraLeave = Math.max(0, Math.min(5, Math.round(num(choice.extraLeave))));
  // Each extra day off a year costs a day's wage, taken from the cash part.
  let wage = wageForCtc(ctc - (car?.lease ?? 0) * 12, structure, { meal, mobile });
  const leaveCost = round2((wage / 26) * extraLeave);
  wage = Math.max(0, Math.round(wage - leaveCost / 12));
  return { ...simulate(wage, structure, { meal, mobile, perquisite: car?.perquisite ?? 0, ptState }), car: car?.lease ?? 0, leaveCost, extraLeave };
}

/** Sends the offer: the candidate opens it, picks their package and signs. */
export async function sendOffer(cu: CU, applicantId: string, input: { ctc: number; joiningDate?: string; validDays?: number }): Promise<Result> {
  const app = await rawRecord(cu.org.id, 'Applicant', applicantId);
  if (!app) return { ok: false, error: 'Applicant not found' };
  const job = await rawRecord(cu.org.id, 'JobOpening', app.data.jobOpening);
  const ctc = Math.round(num(input.ctc));
  if (!(ctc > 0)) return { ok: false, error: 'Enter the yearly CTC offered' };
  if (num(job?.data.salaryBudget) && ctc > num(job?.data.salaryBudget)) return { ok: false, error: `Above the job’s budget of ₹${num(job?.data.salaryBudget)}` };
  const join = /^\d{4}-\d{2}-\d{2}$/.test(str(input.joiningDate)) ? str(input.joiningDate) : str(app.data.joiningDate) || addDays(isoDay(), 30);
  await hrSave(cu, 'Applicant', app.id, { offeredCtc: ctc, joiningDate: join, offerStatus: 'Sent', offerSentOn: isoDay(), offerExpiresOn: addDays(isoDay(), Math.max(1, Math.round(num(input.validDays) || 7))), stage: 'Offer Made', stageChangedOn: app.data.stage === 'Offer Made' ? undefined : isoDay() });
  const link = await offerLink(app.id);
  const r = await sendEmail({ org: cu.org.id, fromName: cu.org.name, replyTo: cu.user.email, to: [str(app.data.email)], subject: `Your offer from ${cu.org.name}`, text: `Hello ${app.name},\n\nWe are delighted to offer you the role of ${job?.name ?? 'our team member'}. Open your offer, choose your benefits and sign it here:\n${link}\n\n${cu.org.name}` });
  return { ok: true, href: link, message: r.status === 'done' ? `Offer sent to ${str(app.data.email)}` : `Offer ready. Email is not set up: send the candidate this link: ${link}` };
}

export async function acceptOffer(cu: CU, applicantId: string, input: { name: string; signature: string; agree: boolean; choice: Choice }): Promise<Result> {
  const app = await rawRecord(cu.org.id, 'Applicant', applicantId);
  if (!app) return { ok: false, error: 'This offer is no longer valid' };
  if (app.data.offerStatus === 'Accepted') return { ok: true, message: 'Already accepted. Welcome aboard!' };
  if (app.data.offerStatus !== 'Sent') return { ok: false, error: 'This offer is no longer open' };
  if (str(app.data.offerExpiresOn) && str(app.data.offerExpiresOn) < isoDay()) return { ok: false, error: 'This offer has expired. Please contact us.' };
  const name = str(input.name).replace(/\s+/g, ' ');
  if (name.length < 2) return { ok: false, error: 'Type your full name' };
  if (!input.agree) return { ok: false, error: 'Tick the box to accept the offer' };
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(str(input.signature)) || str(input.signature).length > 400000) return { ok: false, error: 'Sign in the box, or type your name.' };
  const { structure, cars } = await offerParts(cu, app);
  const pkg = configure(num(app.data.offeredCtc), structure, input.choice ?? {}, cars, str(cu.org.settings?.hr?.ptState));
  const car = cars.find((c) => c.id === input.choice?.car);
  const summary = [
    `Monthly wage ₹${pkg.wage}`,
    input.choice?.meal ? `Meal card ₹${BENEFITS[0].monthly}/month` : '',
    input.choice?.mobile ? `Mobile & internet ₹${BENEFITS[1].monthly}/month` : '',
    pkg.extraLeave ? `${pkg.extraLeave} extra day(s) off a year` : '',
    car ? `Company car: ${car.name}` : '',
    `Take-home about ₹${pkg.net}/month · cost to company ₹${pkg.costYearly}/year`,
  ].filter(Boolean);
  await hrSave(cu, 'Applicant', app.id, { offerStatus: 'Accepted', offerAcceptedAt: new Date().toISOString(), offerSignedBy: name, offerPackage: summary.join('\n') });
  await patchData(cu.org.id, app.id, { offerSignature: input.signature, offerChoice: { ...input.choice, wage: pkg.wage } });
  const r = await hire(cu, app.id);
  return r.ok ? { ok: true, message: 'Offer accepted. Welcome aboard! We will send your joining details.' } : r;
}

/* ------------------------------------------------------------------ */
/* Hiring                                                              */
/* ------------------------------------------------------------------ */

/** Applicant → employee, a running contract from the job's template and offer, and the onboarding plan. */
export async function hire(cu: CU, applicantId: string): Promise<Result> {
  const orgId = cu.org.id;
  const app = await rawRecord(orgId, 'Applicant', applicantId);
  if (!app) return { ok: false, error: 'Applicant not found' };
  if (isId(app.data.employee)) return { ok: true, message: `${app.name} is already an employee`, id: str(app.data.employee) };
  const job = await rawRecord(orgId, 'JobOpening', app.data.jobOpening);
  const join = str(app.data.joiningDate) || isoDay();
  const mgr = isId(job?.data.hiringManager) ? await employeeOfUser(orgId, job.data.hiringManager) : null;
  const { id: empId } = await hrSave(cu, 'Employee', null, {
    name: app.name,
    personalEmail: app.data.email,
    mobile: app.data.mobile,
    department: job?.data.department,
    designation: job?.name,
    jobPosition: job?.id,
    manager: mgr?.id,
    dateOfJoining: join,
    status: 'On Probation',
    employmentType: job?.data.employmentType,
  });
  const choice = (app.data.offerChoice ?? {}) as Choice & { wage?: number };
  const { template, structure, cars } = await offerParts(cu, app);
  const wage = num(choice.wage) || (num(app.data.offeredCtc) ? wageForCtc(num(app.data.offeredCtc), structure) : num(template?.data.wage));
  const car = cars.find((c) => c.id === choice.car);
  if (wage > 0) {
    const t = template?.data ?? {};
    await hrSave(cu, 'EmployeeContract', null, {
      employee: empId,
      contractType: str(t.contractType) || 'Probation',
      startDate: join,
      status: 'Running',
      wage,
      salaryStructure: structure?.id,
      workSchedule: t.workSchedule,
      department: job?.data.department ?? t.department,
      designation: job?.name ?? t.designation,
      noticeDays: t.noticeDays,
      mealAllowance: choice.meal ? BENEFITS[0].monthly : t.mealAllowance,
      mobileAllowance: choice.mobile ? BENEFITS[1].monthly : t.mobileAllowance,
      homeOfficeAllowance: t.homeOfficeAllowance,
      extraLeaveDays: num(choice.extraLeave) || t.extraLeaveDays,
      companyCar: car?.id,
      hrResponsible: t.hrResponsible,
      notes: str(app.data.offerPackage) || undefined,
    });
    const { syncEmployeeContract } = await import('./people');
    await syncEmployeeContract(cu, empId, join);
  }
  if (car) await hrSave(cu, 'Vehicle', car.id, { futureDriver: empId });
  await hrSave(cu, 'Applicant', app.id, { employee: empId, stage: 'Hired', stageChangedOn: isoDay() });
  const plan = isId(job?.data.onboardingPlan) ? await rawRecord(orgId, 'ActivityPlan', job.data.onboardingPlan) : await defaultPlan(orgId, 'Onboarding', job?.data.department);
  const launched = plan ? await launchPlan(cu, empId, plan.id, join) : null;
  if (job) {
    const hired = (await rawRecords(orgId, 'Applicant', eqData('jobOpening', job.id), 5000)).filter((x) => x.data.stage === 'Hired' || x.id === app.id).length;
    if (hired >= Math.max(1, num(job.data.openings) || 1) && job.data.status === 'Open') await hrSave(cu, 'JobOpening', job.id, { status: 'Filled' });
  }
  const welcome = await sendWelcome(cu, empId);
  return { ok: true, id: empId, message: `${app.name} hired${wage > 0 ? ' with a running contract' : ''}${launched?.ok ? `; ${launched.message}` : ''}. ${welcome.message}` };
}

/** A new joining-form link: works once, for 7 days. Links sent earlier stop working. */
export const welcomeLink = async (cu: CU, employeeId: string) => `${await siteOrigin()}/hr/welcome/${await createPublicLink(cu.org.id, 'welcome', employeeId, cu.user.id)}`;

/** Self-onboarding: the new joiner fills in their own personal, bank and statutory details from a private link. */
export async function sendWelcome(cu: CU, employeeId: string): Promise<{ ok: true; message: string; href: string }> {
  const emp = await rawRecord(cu.org.id, 'Employee', employeeId);
  const link = await welcomeLink(cu, employeeId);
  const to = str(emp?.data.personalEmail) || str(emp?.data.workEmail);
  const r = to ? await sendEmail({ org: cu.org.id, fromName: cu.org.name, replyTo: cu.user.email, to: [to], subject: `Welcome to ${cu.org.name}: your joining details`, text: `Hello ${emp?.name ?? ''},

Welcome aboard! Before your first day, please fill in your personal, bank and ID details here:
${link}

The link works once and expires in 7 days.

${cu.org.name}` }) : { status: 'skipped' as const };
  return { ok: true, href: link, message: r.status === 'done' ? `Welcome form sent to ${to}` : `Welcome form link: ${link}` };
}

/** Recruitment figures: per job, per source, time in stage, applicants with nothing planned. */
export async function recruitmentStats(orgId: string) {
  const [jobs, apps, follow] = await Promise.all([rawRecords(orgId, 'JobOpening', undefined, 2000), rawRecords(orgId, 'Applicant', undefined, 50000), rawRecords(orgId, 'FollowUp', eqData('relatedObject', 'Applicant'), 50000)]);
  const planned = new Set(follow.filter((f) => f.data.status === 'Open').map((f) => str(f.data.relatedId)));
  const today = isoDay();
  const age = (a: RawRecord) => (str(a.data.stageChangedOn) ? Math.round((Date.parse(today) - Date.parse(str(a.data.stageChangedOn))) / 86400000) : null);
  const open = apps.filter((a) => !CLOSED_STAGES.includes(str(a.data.stage)));
  const bySource = new Map<string, { applied: number; hired: number; open: number }>();
  for (const a of apps) {
    const k = str(a.data.source) || 'Not recorded';
    const s = bySource.get(k) ?? { applied: 0, hired: 0, open: 0 };
    s.applied++;
    if (a.data.stage === 'Hired') s.hired++;
    if (!CLOSED_STAGES.includes(str(a.data.stage))) s.open++;
    bySource.set(k, s);
  }
  const stages = ['New', 'Screening', 'Interview', 'Technical Round', 'HR Round', 'Offer Made'];
  const byStage = stages.map((st) => {
    const list = open.filter((a) => (str(a.data.stage) || 'New') === st);
    const ages = list.map(age).filter((x): x is number => x !== null);
    return { stage: st, count: list.length, avgDays: ages.length ? Math.round(ages.reduce((s, x) => s + x, 0) / ages.length) : null, stuck: list.filter((a) => (age(a) ?? 0) > 7).length };
  });
  return {
    jobs: jobs.map((j) => {
      const mine = apps.filter((a) => a.data.jobOpening === j.id);
      return { j, applied: mine.length, open: mine.filter((a) => !CLOSED_STAGES.includes(str(a.data.stage))).length, hired: mine.filter((a) => a.data.stage === 'Hired').length, toPlan: mine.filter((a) => !CLOSED_STAGES.includes(str(a.data.stage)) && !planned.has(a.id) && !str(a.data.interviewAt)).length };
    }),
    bySource: [...bySource.entries()].sort((a, b) => b[1].applied - a[1].applied),
    byStage,
    stuck: open.filter((a) => (age(a) ?? 0) > 7).sort((a, b) => (age(b) ?? 0) - (age(a) ?? 0)).slice(0, 20).map((a) => ({ a, days: age(a) })),
    noActivity: open.filter((a) => !planned.has(a.id) && !str(a.data.interviewAt)).slice(0, 20),
  };
}
