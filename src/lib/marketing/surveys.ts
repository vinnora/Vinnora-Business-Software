/**
 * Surveys: questions with pictures and answers that score, shown only when an earlier answer says so;
 * a public page anyone with the link can answer; answers matched to the contact or enquiry they come
 * from (or a new enquiry), and the people added to a list; live sessions where the host moves the
 * room from question to question and shows the results after each; and the results themselves.
 * Server-only.
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { adminContext, isId, num, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { istMinute } from '@/lib/india';
import { eqData } from '@/lib/inventory/stock';
import { EMAIL_RE, insertRows, type Result, type Values } from './common';

/* ------------------------------------------------------------------ */
/* Questions                                                           */
/* ------------------------------------------------------------------ */

export interface Choice {
  label: string;
  score: number | null;
}
export interface Question {
  id: string;
  title: string;
  type: string;
  choices: Choice[];
  required: boolean;
  help: string;
  imageUrl: string;
  showIf: string | null;
  showIfAnswer: string[];
  mapTo: string;
  isScore: boolean;
}

export const CHOICE_TYPES = ['Single choice', 'Multiple choice', 'Dropdown'];

export function parseChoices(raw: unknown): Choice[] {
  return str(raw)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 50)
    .map((l) => {
      const m = /^(.*?)\s*=\s*(-?\d+(?:\.\d+)?)$/.exec(l);
      return m ? { label: m[1], score: Number(m[2]) } : { label: l, score: null };
    });
}

export const toQuestion = (r: RawRecord): Question => ({
  id: r.id,
  title: r.name,
  type: str(r.data.questionType) || 'Single choice',
  choices: parseChoices(r.data.choices),
  required: r.data.required === true,
  help: str(r.data.description),
  imageUrl: str(r.data.imageUrl),
  showIf: isId(r.data.showIfQuestion) ? str(r.data.showIfQuestion) : null,
  showIfAnswer: str(r.data.showIfAnswer)
    .split('|')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  mapTo: str(r.data.mapTo),
  isScore: r.data.isScore === true,
});

export async function questionsOf(orgId: string, surveyId: string): Promise<Question[]> {
  return (await rawRecords(orgId, 'SurveyQuestion', eqData('survey', surveyId), 500)).sort((a, b) => num(a.data.sequence) - num(b.data.sequence)).map(toQuestion);
}

export type Answers = Record<string, string | string[]>;
const asList = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

/** Shown when the question it depends on (itself shown) was given one of the answers. */
export function isShown(q: Question, answers: Answers, byId: Map<string, Question>, depth = 0): boolean {
  if (!q.showIf || depth > 20) return true;
  const parent = byId.get(q.showIf);
  if (!parent || !isShown(parent, answers, byId, depth + 1)) return Boolean(!parent);
  const given = asList(answers[parent.id]).map((a) => a.toLowerCase());
  return q.showIfAnswer.length ? given.some((g) => q.showIfAnswer.includes(g)) : given.length > 0;
}

/** The 0–10 score of a set of answers: the ticked score question, else the first 0–10 question, else choice scores. */
export function scoreOf(qs: Question[], answers: Answers): number | null {
  const scored = qs.find((q) => q.isScore) ?? qs.find((q) => q.type === 'Score 0–10') ?? qs.find((q) => q.type === 'Stars 1–5');
  if (scored && answers[scored.id] !== undefined && answers[scored.id] !== '') {
    const n = Number(asList(answers[scored.id])[0]);
    if (Number.isFinite(n)) return scored.type === 'Stars 1–5' ? Math.round(n * 2) : Math.max(0, Math.min(10, n));
  }
  return null;
}

/** Points from answers whose choices carry a score (Excellent=10). */
export function pointsOf(qs: Question[], answers: Answers) {
  let total = 0;
  let any = false;
  for (const q of qs) {
    for (const a of asList(answers[q.id])) {
      const c = q.choices.find((x) => x.label === a);
      if (c?.score !== null && c?.score !== undefined) {
        total += c.score;
        any = true;
      }
    }
  }
  return any ? total : null;
}

/* ------------------------------------------------------------------ */
/* Templates and copies                                                */
/* ------------------------------------------------------------------ */

type TQ = { title: string; type: string; choices?: string; required?: boolean; mapTo?: string; showIf?: number; showIfAnswer?: string; isScore?: boolean };
export const SURVEY_TEMPLATES: { name: string; surveyType: string; description: string; endMessage: string; questions: TQ[] }[] = [
  {
    name: 'Customer Satisfaction',
    surveyType: 'Customer Satisfaction (CSAT)',
    description: 'Two minutes to tell us how we did.',
    endMessage: 'Thank you! Your answers help us serve you better.',
    questions: [
      { title: 'Your name', type: 'Short text', mapTo: 'Name', required: true },
      { title: 'Your email', type: 'Email', mapTo: 'Email' },
      { title: 'How satisfied are you with our service?', type: 'Stars 1–5', required: true, isScore: true },
      { title: 'What went well?', type: 'Long text' },
      { title: 'Was anything not good enough?', type: 'Single choice', choices: 'No, all good\nDelivery time\nProduct quality\nSupport\nPrice' },
      { title: 'Tell us more, so we can fix it', type: 'Long text', showIf: 4, showIfAnswer: 'Delivery time|Product quality|Support|Price' },
    ],
  },
  {
    name: 'Would You Recommend Us? (NPS)',
    surveyType: 'Net Promoter Score (NPS)',
    description: 'One question, and one more if you have a minute.',
    endMessage: 'Thanks for your feedback!',
    questions: [
      { title: 'How likely are you to recommend us to a friend or colleague?', type: 'Score 0–10', required: true, isScore: true },
      { title: 'What is the main reason for your score?', type: 'Long text' },
      { title: 'Your email (if you would like us to reply)', type: 'Email', mapTo: 'Email' },
    ],
  },
  {
    name: 'Event Feedback',
    surveyType: 'Event Feedback',
    description: 'Tell us about the event you attended.',
    endMessage: 'Thank you for coming, and for your feedback. See you at the next one!',
    questions: [
      { title: 'Your name', type: 'Short text', mapTo: 'Name' },
      { title: 'Your mobile', type: 'Mobile', mapTo: 'Mobile' },
      { title: 'How would you rate the event overall?', type: 'Single choice', choices: 'Excellent=10\nGood=7\nAverage=5\nPoor=2', required: true },
      { title: 'Which sessions did you find most useful?', type: 'Multiple choice', choices: 'Keynote\nProduct demo\nPanel discussion\nNetworking' },
      { title: 'Would you like a sales call about what you saw?', type: 'Single choice', choices: 'Yes\nNo' },
      { title: 'Your company', type: 'Short text', mapTo: 'Company', showIf: 4, showIfAnswer: 'Yes' },
    ],
  },
];

export const newToken = () => randomBytes(12).toString('base64url').replace(/[-_]/g, 'x');

/** Makes a survey from one of the ready-made ones. */
export async function surveyFromTemplate(cu: CU, index: number): Promise<Result> {
  const t = SURVEY_TEMPLATES[index];
  if (!t) return { ok: false, error: 'Template not found' };
  const { saveRecord } = await import('@/lib/data/records');
  const s = await saveRecord(cu, 'Survey', null, { name: t.name, surveyType: t.surveyType, description: t.description, endMessage: t.endMessage, status: 'Draft', channels: ['Web Link'] }, { quiet: true, skipDuplicateCheck: true });
  const ids: string[] = [];
  for (const [i, q] of t.questions.entries()) {
    const r = await saveRecord(
      cu,
      'SurveyQuestion',
      null,
      { name: q.title, survey: s.id, sequence: (i + 1) * 10, questionType: q.type, choices: q.choices, required: q.required === true, mapTo: q.mapTo, isScore: q.isScore === true, showIfQuestion: q.showIf !== undefined ? ids[q.showIf] : undefined, showIfAnswer: q.showIfAnswer },
      { quiet: true, skipDuplicateCheck: true },
    );
    ids.push(r.id);
  }
  return { ok: true, id: s.id, href: `/app/marketing/surveys/${s.id}`, message: `“${t.name}” created` };
}

/** Copies a survey and its questions; "only show if" points at the copied questions. */
export async function copySurvey(cu: CU, id: string): Promise<Result> {
  const s = await rawRecord(cu.org.id, 'Survey', id);
  if (!s) return { ok: false, error: 'Survey not found' };
  const { saveRecord } = await import('@/lib/data/records');
  const skip = ['status', 'publicToken', 'liveStatus', 'liveQuestion', 'liveCode', 'surveyUrl', 'responseCount', 'scoreTotal', 'promoters', 'detractors', 'questionCount'];
  const data = Object.fromEntries(Object.entries(s.data).filter(([k]) => !skip.includes(k) && !k.startsWith('_')));
  const copy = await saveRecord(cu, 'Survey', null, { ...data, name: `${s.name} (copy)`, status: 'Draft' }, { quiet: true, skipDuplicateCheck: true });
  const qs = (await rawRecords(cu.org.id, 'SurveyQuestion', eqData('survey', id), 500)).sort((a, b) => num(a.data.sequence) - num(b.data.sequence));
  const map = new Map<string, string>();
  for (const q of qs) {
    const r = await saveRecord(cu, 'SurveyQuestion', null, { ...Object.fromEntries(Object.entries(q.data).filter(([k]) => !k.startsWith('_') && k !== 'showIfQuestion')), name: q.name, survey: copy.id }, { quiet: true, skipDuplicateCheck: true });
    map.set(q.id, r.id);
  }
  for (const q of qs) {
    if (isId(q.data.showIfQuestion) && map.has(str(q.data.showIfQuestion))) await patchData(cu.org.id, map.get(q.id)!, { showIfQuestion: map.get(str(q.data.showIfQuestion)) });
  }
  return { ok: true, id: copy.id, href: `/app/marketing/surveys/${copy.id}`, message: `Copied with ${qs.length} question${qs.length === 1 ? '' : 's'} and their display rules` };
}

/* ------------------------------------------------------------------ */
/* Answering                                                           */
/* ------------------------------------------------------------------ */

/** The survey behind a public link, with its workspace. */
export async function surveyByToken(token: string): Promise<{ orgId: string; s: RawRecord } | null> {
  if (!/^[A-Za-z0-9]{8,32}$/.test(token)) return null;
  const { getDb } = await import('@/lib/db');
  const { objects } = await import('@/lib/db/schema');
  const { and, eq } = await import('drizzle-orm');
  const db = await getDb();
  const rows = await db
    .select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data, orgId: records.orgId })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(objects.apiName, 'Survey'), eq(records.isDeleted, false), sql`${records.data}->>'publicToken' = ${token}`))
    .limit(1);
  return rows[0] ? { orgId: rows[0].orgId, s: rows[0] } : null;
}

export function surveyOpen(s: RawRecord) {
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  if (str(s.data.status) !== 'Open') return false;
  if (str(s.data.opensOn) && str(s.data.opensOn) > today) return false;
  if (str(s.data.closesOn) && str(s.data.closesOn) < today) return false;
  return true;
}

/** Checks answers against the questions: only shown questions count, and those required must be answered. */
export function checkAnswers(qs: Question[], raw: Answers): { answers: Answers; error?: string } {
  const byId = new Map(qs.map((q) => [q.id, q]));
  const out: Answers = {};
  for (const q of qs) {
    if (q.type === 'Page break' || !isShown(q, raw, byId)) continue;
    let v = raw[q.id];
    if (Array.isArray(v)) v = v.map((x) => str(x).slice(0, 500)).filter(Boolean).slice(0, 50);
    else v = str(v).slice(0, 5000);
    if (CHOICE_TYPES.includes(q.type) && q.choices.length) {
      const labels = new Set(q.choices.map((c) => c.label));
      v = asList(v).filter((x) => labels.has(x));
      if (q.type !== 'Multiple choice') v = v[0] ?? '';
    }
    if (q.type === 'Email' && v && !EMAIL_RE.test(String(v))) return { answers: out, error: `“${q.title}”: enter a valid email` };
    if (q.type === 'Mobile' && v && String(v).replace(/\D/g, '').length < 10) return { answers: out, error: `“${q.title}”: enter a valid mobile number` };
    if ((q.type === 'Score 0–10' || q.type === 'Stars 1–5' || q.type === 'Number') && v !== '' && !Number.isFinite(Number(v))) return { answers: out, error: `“${q.title}”: enter a number` };
    if (q.required && (Array.isArray(v) ? !v.length : !v)) return { answers: out, error: `Please answer “${q.title}”` };
    if (Array.isArray(v) ? v.length : v) out[q.id] = v;
  }
  return { answers: out };
}

/** Readable answers: one "question: answer" per line. */
export const answerText = (qs: Question[], a: Answers) =>
  qs
    .filter((q) => a[q.id] !== undefined)
    .map((q) => `${q.title}: ${asList(a[q.id]).join(', ')}`)
    .join('\n');

/** Saves a response: matched to the person it comes from, scored, and its people added to the survey's list. */
export async function saveResponse(orgId: string, s: RawRecord, answers: Answers, o: { live?: boolean; existing?: string } = {}): Promise<Result> {
  const admin = await adminContext(orgId);
  if (!admin) return { ok: false, error: 'This survey is not available' };
  const qs = await questionsOf(orgId, s.id);
  const mapped = (k: string) => str(asList(answers[qs.find((q) => q.mapTo === k)?.id ?? ''])[0]);
  const name = mapped('Name');
  const email = mapped('Email').toLowerCase();
  const mobile = mapped('Mobile');
  const company = mapped('Company');
  const city = mapped('City');
  const score = scoreOf(qs, answers);
  const { findPerson, receiveLead } = await import('@/lib/sales/inbound');
  const match = email || mobile ? await findPerson(orgId, email, mobile) : null;
  let enquiry: string | undefined = match?.object === 'Enquiry' ? match.record.id : undefined;
  const contact = match?.object === 'Contact' ? match.record.id : undefined;
  const customer = match?.object === 'Contact' ? str(match.record.data.customer) || undefined : match?.object === 'Customer' ? match.record.id : undefined;
  if (!match && s.data.createEnquiries === true && (email || mobile)) {
    const [first, ...rest] = (name || email || mobile).split(' ');
    const r = await receiveLead(admin, { firstName: first, lastName: rest.join(' ') || undefined, email, mobile, company: company || undefined, city: city || undefined, source: 'Other', message: `Answered the survey “${s.name}”.\n\n${answerText(qs, answers)}`.slice(0, 4000) });
    if (r.object === 'Enquiry') {
      enquiry = r.id;
      if (r.action === 'created') await patchData(orgId, r.id, { source: 'Survey' });
    }
  }
  const values: Values = {
    survey: s.id,
    respondentName: (name || match?.record.name || '').slice(0, 255) || undefined,
    email: email || undefined,
    mobile: mobile || undefined,
    contact,
    customer: isId(customer) ? customer : undefined,
    enquiry,
    score: score ?? undefined,
    status: 'Completed',
    submittedAt: new Date().toISOString(),
    fromLiveSession: o.live ? true : undefined,
    needsFollowUp: score !== null && score <= 6 ? true : undefined,
  };
  let id = o.existing;
  const { saveRecord } = await import('@/lib/data/records');
  if (id) await patchData(orgId, id, values);
  else id = (await saveRecord(admin, 'SurveyResponse', null, values, { quiet: true, skipDuplicateCheck: true })).id;
  await patchData(orgId, id, { answerData: JSON.stringify(answers), answers: answerText(qs, answers) });

  if (isId(s.data.mailingList) && (email || mobile)) {
    const there = (await rawRecords(orgId, 'MailingContact', eqData('mailingList', str(s.data.mailingList)), 200000)).some((m) => (email && str(m.data.email).toLowerCase() === email) || (mobile && str(m.data.mobile).replace(/\D/g, '').endsWith(mobile.replace(/\D/g, '').slice(-10))));
    if (!there) await insertRows(orgId, 'MailingContact', [{ name: name || email || mobile, data: { mailingList: s.data.mailingList, email: email || undefined, mobile: mobile || undefined, company: company || undefined, city: city || undefined, source: 'Survey', contact, enquiry } }], s.ownerId);
  }
  return { ok: true, id, message: str(s.data.endMessage) || 'Thank you for your answers!' };
}

/* ------------------------------------------------------------------ */
/* Live sessions                                                       */
/* ------------------------------------------------------------------ */

/** The host's controls: start (people join), show a question, show its results, end. */
export async function liveControl(cu: CU, id: string, step: 'start' | 'next' | 'results' | 'end'): Promise<Result> {
  const s = await rawRecord(cu.org.id, 'Survey', id);
  if (!s) return { ok: false, error: 'Survey not found' };
  const qs = (await questionsOf(cu.org.id, id)).filter((q) => q.type !== 'Page break');
  if (!qs.length) return { ok: false, error: 'Add questions first' };
  if (step === 'start') {
    await patchData(cu.org.id, id, { liveStatus: 'Waiting', liveQuestion: null, liveCode: String(1000 + Math.floor(Math.random() * 9000)), _liveStarted: new Date().toISOString(), publicToken: str(s.data.publicToken) || newToken(), ...(str(s.data.status) === 'Draft' ? { status: 'Open' } : {}) });
    return { ok: true, message: 'Session open: people can join with the link or the code' };
  }
  if (step === 'end') {
    // Everyone's answers so far become completed responses, matched and scored like any other.
    for (const r of await rawRecords(cu.org.id, 'SurveyResponse', sql`${records.data}->>'survey' = ${id} and ${records.data}->>'status' = 'In Progress' and ${records.data} ? '_session'`, 100000)) {
      await saveResponse(cu.org.id, s, parseAnswers(r.data.answerData), { live: true, existing: r.id });
    }
    await patchData(cu.org.id, id, { liveStatus: 'Ended', liveQuestion: null });
    return { ok: true, message: 'Session ended: everyone sees the thank-you message' };
  }
  if (step === 'results') {
    if (!isId(s.data.liveQuestion)) return { ok: false, error: 'Show a question first' };
    await patchData(cu.org.id, id, { liveStatus: 'Results' });
    return { ok: true, message: 'Results shown' };
  }
  const at = qs.findIndex((q) => q.id === str(s.data.liveQuestion));
  const next = qs[at + 1];
  if (!next) return liveControl(cu, id, 'end');
  await patchData(cu.org.id, id, { liveStatus: 'Question', liveQuestion: next.id, _liveAskedAt: new Date().toISOString() });
  return { ok: true, message: `Question ${at + 2} of ${qs.length}` };
}

export const parseAnswers = (raw: unknown): Answers => {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Answers) : {};
  } catch {
    return {};
  }
};

/** What a participant's screen shows now. */
export async function liveState(orgId: string, s: RawRecord) {
  const status = str(s.data.liveStatus) || 'Off';
  const qs = (await questionsOf(orgId, s.id)).filter((q) => q.type !== 'Page break');
  const q = qs.find((x) => x.id === str(s.data.liveQuestion));
  const base = { status, title: s.name, endMessage: str(s.data.endMessage) || 'Thank you for taking part!', code: str(s.data.liveCode) };
  if (!q || (status !== 'Question' && status !== 'Results')) return { ...base, question: null, results: null, index: 0, total: qs.length };
  return {
    ...base,
    index: qs.indexOf(q) + 1,
    total: qs.length,
    question: { id: q.id, title: q.title, type: q.type, choices: q.choices.map((c) => c.label), help: q.help, imageUrl: q.imageUrl },
    results: status === 'Results' ? (await surveyResults(orgId, s.id, { since: str(s.data._liveStarted), only: q.id })).questions[0] ?? null : null,
  };
}

/** One live answer from a participant's phone, kept on their in-progress response. */
export async function liveAnswer(orgId: string, s: RawRecord, session: string, questionId: string, value: string | string[]): Promise<Result> {
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(session)) return { ok: false, error: 'Reload the page' };
  if (str(s.data.liveStatus) !== 'Question' || str(s.data.liveQuestion) !== questionId) return { ok: false, error: 'This question is closed' };
  const qs = await questionsOf(orgId, s.id);
  const q = qs.find((x) => x.id === questionId);
  if (!q) return { ok: false, error: 'Question not found' };
  const checked = checkAnswers([{ ...q, showIf: null, required: false }], { [q.id]: value }).answers;
  const [mine] = await rawRecords(orgId, 'SurveyResponse', sql`${records.data}->>'survey' = ${s.id} and ${records.data}->>'_session' = ${session}`, 1);
  if (mine) {
    await patchData(orgId, mine.id, { answerData: JSON.stringify({ ...parseAnswers(mine.data.answerData), ...checked }) });
    return { ok: true, message: 'Answer saved' };
  }
  const admin = await adminContext(orgId);
  if (!admin) return { ok: false, error: 'Not available' };
  const { saveRecord } = await import('@/lib/data/records');
  const r = await saveRecord(admin, 'SurveyResponse', null, { survey: s.id, status: 'In Progress', fromLiveSession: true, submittedAt: new Date().toISOString() }, { quiet: true, skipDuplicateCheck: true });
  await patchData(orgId, r.id, { _session: session, answerData: JSON.stringify(checked) });
  return { ok: true, message: 'Answer saved' };
}

/* ------------------------------------------------------------------ */
/* Results                                                             */
/* ------------------------------------------------------------------ */

export interface QuestionResult {
  id: string;
  title: string;
  type: string;
  answered: number;
  counts: { label: string; n: number }[];
  average: number | null;
  texts: string[];
}

/** Totals per question: counts per answer, averages of numbers, the text answers. */
export async function surveyResults(orgId: string, surveyId: string, o: { since?: string; only?: string } = {}) {
  const qs = (await questionsOf(orgId, surveyId)).filter((q) => q.type !== 'Page break' && (!o.only || q.id === o.only));
  let rs = await rawRecords(orgId, 'SurveyResponse', eqData('survey', surveyId), 100000);
  if (o.since) rs = rs.filter((r) => str(r.data.submittedAt) >= o.since! || r.data.fromLiveSession === true);
  const all = rs.map((r) => parseAnswers(r.data.answerData));
  const questions: QuestionResult[] = qs.map((q) => {
    const given = all.map((a) => a[q.id]).filter((v) => v !== undefined && v !== '');
    const res: QuestionResult = { id: q.id, title: q.title, type: q.type, answered: given.length, counts: [], average: null, texts: [] };
    if (CHOICE_TYPES.includes(q.type)) {
      const n = new Map(q.choices.map((c) => [c.label, 0]));
      for (const v of given) for (const x of asList(v)) n.set(x, (n.get(x) ?? 0) + 1);
      res.counts = [...n].map(([label, k]) => ({ label, n: k }));
    } else if (['Score 0–10', 'Stars 1–5', 'Number'].includes(q.type)) {
      const nums = given.map((v) => Number(asList(v)[0])).filter(Number.isFinite);
      res.average = nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null;
      const top = q.type === 'Score 0–10' ? 10 : q.type === 'Stars 1–5' ? 5 : 0;
      if (top) res.counts = Array.from({ length: top + (q.type === 'Score 0–10' ? 1 : 0) }, (_, i) => (q.type === 'Score 0–10' ? i : i + 1)).map((k) => ({ label: String(k), n: nums.filter((x) => x === k).length }));
    } else res.texts = given.map((v) => asList(v).join(', ')).slice(-200);
    return res;
  });
  return { responses: rs, questions };
}

/** Answers as CSV, one row per response. */
export async function resultsCsv(orgId: string, surveyId: string) {
  const qs = (await questionsOf(orgId, surveyId)).filter((q) => q.type !== 'Page break');
  const rs = await rawRecords(orgId, 'SurveyResponse', eqData('survey', surveyId), 100000);
  const cell = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s;
  };
  const head = ['Response', 'Submitted', 'Name', 'Email', 'Mobile', 'Score', 'Status', ...qs.map((q) => q.title)];
  const rows = rs.map((r) => {
    const a = parseAnswers(r.data.answerData);
    return [r.name, str(r.data.submittedAt), str(r.data.respondentName), str(r.data.email), str(r.data.mobile), str(r.data.score), str(r.data.status), ...qs.map((q) => asList(a[q.id]).join('; '))];
  });
  return [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

/** Reply to a respondent by email, kept in the response's review notes. */
export async function replyToRespondent(cu: CU, responseId: string, text: string): Promise<Result> {
  const r = await rawRecord(cu.org.id, 'SurveyResponse', responseId);
  if (!r) return { ok: false, error: 'Response not found' };
  const to = str(r.data.email);
  if (!EMAIL_RE.test(to)) return { ok: false, error: 'This response has no email to reply to' };
  if (!text.trim()) return { ok: false, error: 'Write the reply' };
  const s = await rawRecord(cu.org.id, 'Survey', r.data.survey);
  const { sendMail } = await import('./senders');
  const { mkt } = await import('./common');
  const { esc } = await import('./email-design');
  const sent = await sendMail(cu.org.id, mkt(cu.org.settings), {
    personal: true,
    fromName: cu.org.name,
    replyTo: cu.user.email ?? undefined,
    to,
    subject: `About your answers to “${s?.name ?? 'our survey'}”`,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6">${esc(text).replace(/\n/g, '<br>')}<br><br>${esc(cu.user.name ?? '')}<br>${esc(cu.org.name)}</div>`,
    text,
  });
  if (sent.status !== 'done') return { ok: false, error: sent.message };
  const note = `${istMinute()} ${cu.user.name ?? ''} replied: ${text}`;
  await patchData(cu.org.id, r.id, { reviewNotes: [str(r.data.reviewNotes), note].filter(Boolean).join('\n\n').slice(-4000), needsFollowUp: false });
  return { ok: true, message: `Reply sent to ${to}` };
}
