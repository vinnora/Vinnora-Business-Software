'use server';

/**
 * Actions from the People pages opened without signing in: applying from the careers page, booking
 * an interview, configuring and signing an offer, the attendance kiosk, 360° feedback, signing a
 * document and the new joiner's welcome form. Each one is tied to a signed link.
 */
import { isId, num, rawRecord, str } from '@/lib/finance/system';
import { hrSave, openHrToken } from './common';
import { adminForRecord, orgForToken } from './public';
import { publicLimit, uncount, within } from '@/lib/ops/rate-limit';
import { claimPublicLink, openPublicLink, releasePublicLink } from '@/lib/public-links';

type Result = { ok: true; message: string; state?: 'in' | 'out' } | { ok: false; error: string };
const MAX_RESUME = 5 * 1024 * 1024;
const RESUME_TYPES = ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/jpeg', 'image/png'];

/* Careers page -------------------------------------------------------- */

export async function applyForJob(token: string, jobId: string, form: FormData): Promise<Result> {
  const cu = await orgForToken('careers', str(token));
  if (!cu || !isId(jobId)) return { ok: false, error: 'This page is no longer available' };
  // eslint-disable-next-line no-restricted-syntax -- A public page: only a published job is used.
  const job = await rawRecord(cu.org.id, 'JobOpening', jobId);
  if (!job || job.data.isPublished !== true) return { ok: false, error: 'This job is no longer open' };
  // A hidden field people don't see: bots fill it in.
  if (str(form.get('website'))) return { ok: true, message: 'Thank you for applying!' };
  // A campus drive shares one connection, so more tries than elsewhere.
  const wait = await publicLimit('apply', cu.org.id, { address: str(form.get('email')), perIp: 40 });
  if (wait) return { ok: false, error: wait };
  const answers: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (k.startsWith('q') && typeof v === 'string') answers[k] = v.slice(0, 2000);
  let resume: { name: string; type: string; bytes: Buffer } | null = null;
  const f = form.get('resume');
  if (f && typeof f === 'object' && 'arrayBuffer' in f && f.size > 0) {
    if (f.size > MAX_RESUME) return { ok: false, error: 'The resume is over 5 MB' };
    if (!RESUME_TYPES.includes(f.type)) return { ok: false, error: 'Upload the resume as PDF, Word or an image' };
    resume = { name: f.name.slice(0, 120) || 'resume', type: f.type, bytes: Buffer.from(await f.arrayBuffer()) };
  }
  const { apply } = await import('./recruit');
  const r = await apply(
    cu,
    jobId,
    { name: str(form.get('name')), email: str(form.get('email')), mobile: str(form.get('mobile')), city: str(form.get('city')), experienceYears: str(form.get('experienceYears')) ? num(form.get('experienceYears')) : undefined, linkedin: str(form.get('linkedin')), answers, resume },
    ['Careers Page', 'LinkedIn', 'Naukri', 'Indeed', 'Employee Referral', 'Campus', 'Other'].includes(str(form.get('source'))) ? str(form.get('source')) : 'Careers Page',
  );
  return r.ok ? { ok: true, message: r.message } : r;
}

/* Interview booking ---------------------------------------------------- */

export async function bookMyInterview(token: string, iso: string): Promise<Result> {
  const id = openHrToken('interview', str(token));
  const o = id ? await adminForRecord('Applicant', id) : null;
  if (!o) return { ok: false, error: 'This link is no longer valid' };
  const { bookInterview } = await import('./recruit');
  const r = await bookInterview(o.cu, id!, str(iso));
  return r.ok ? { ok: true, message: r.message } : r;
}

/* Offers --------------------------------------------------------------- */

export async function previewOffer(token: string, choice: { meal?: boolean; mobile?: boolean; extraLeave?: number; car?: string }) {
  const id = openHrToken('offer', str(token));
  const o = id ? await adminForRecord('Applicant', id) : null;
  if (!o || o.record.data.offerStatus !== 'Sent') return null;
  const { configure, offerParts } = await import('./recruit');
  const { structure, cars } = await offerParts(o.cu, o.record);
  return configure(num(o.record.data.offeredCtc), structure, choice ?? {}, cars, str(o.cu.org.settings?.hr?.ptState));
}

export async function signOffer(token: string, input: { name: string; signature: string; agree: boolean; choice: { meal?: boolean; mobile?: boolean; extraLeave?: number; car?: string } }): Promise<Result> {
  const id = openHrToken('offer', str(token));
  const o = id ? await adminForRecord('Applicant', id) : null;
  if (!o) return { ok: false, error: 'This offer is no longer valid' };
  const { acceptOffer } = await import('./recruit');
  const r = await acceptOffer(o.cu, id!, input);
  return r.ok ? { ok: true, message: r.message } : r;
}

export async function declineOffer(token: string, reason: string): Promise<Result> {
  const id = openHrToken('offer', str(token));
  const o = id ? await adminForRecord('Applicant', id) : null;
  if (!o || o.record.data.offerStatus !== 'Sent') return { ok: false, error: 'This offer is no longer open' };
  await hrSave(o.cu, 'Applicant', id!, { offerStatus: 'Declined', refuseReason: str(reason).slice(0, 500) || 'Declined the offer', stage: 'Withdrawn' });
  return { ok: true, message: 'Thank you for letting us know.' };
}

/* Kiosk ---------------------------------------------------------------- */

export async function kioskCheck(token: string, code: string, pin: string): Promise<Result> {
  const cu = await orgForToken('kiosk', str(token));
  if (!cu) return { ok: false, error: 'This kiosk is switched off' };
  // Slows down guessing: 10 wrong PINs a minute per kiosk.
  const key = `kiosk:${cu.org.id}`;
  if (!(await within(key, 10, 1))) return { ok: false, error: 'Too many tries: wait a minute' };
  const { kioskPunch } = await import('./attendance');
  const r = await kioskPunch(cu, str(code), str(pin));
  if (r.ok) await uncount(key);
  return r;
}

/* 360° feedback --------------------------------------------------------- */

export async function giveFeedback(token: string, input: { answers: Record<string, string>; rating?: number; decline?: boolean }): Promise<Result> {
  const id = openHrToken('feedback', str(token));
  const o = id ? await adminForRecord('AppraisalFeedback', id) : null;
  if (!o) return { ok: false, error: 'This link is no longer valid' };
  const { submitFeedback } = await import('./appraisal');
  const r = await submitFeedback(o.cu, id!, input);
  return r.ok ? { ok: true, message: r.message } : r;
}

/* Signing --------------------------------------------------------------- */

export async function signDocument(token: string, input: { name: string; signature: string; agree: boolean }): Promise<Result> {
  const { signAsSigner } = await import('./people');
  const r = await signAsSigner(str(token), input);
  return r.ok ? { ok: true, message: r.message } : r;
}

/* Welcome form (self-onboarding) ----------------------------------------- */

const WELCOME_FIELDS = ['mobile', 'personalEmail', 'dateOfBirth', 'gender', 'bloodGroup', 'pan', 'aadhaar', 'uan', 'bankAccount', 'ifsc', 'emergencyContact', 'emergencyPhone', 'addressStreet', 'addressCity', 'addressState', 'addressPincode'];

export async function submitWelcome(token: string, input: Record<string, string>): Promise<Result> {
  const link = await openPublicLink('welcome', str(token));
  const id = link?.recordId;
  const o = id ? await adminForRecord('Employee', id) : null;
  // Once HR has bank details, only HR changes them.
  if (!link || !o || str(o.record.data.bankAccount)) return { ok: false, error: 'This link is no longer valid. Ask HR for help.' };
  const v: Record<string, unknown> = {};
  for (const k of WELCOME_FIELDS) if (str(input?.[k])) v[k] = str(input[k]).slice(0, 200);
  if (v.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(str(v.pan).toUpperCase())) return { ok: false, error: 'PAN looks wrong: five letters, four digits, one letter' };
  if (v.pan) v.pan = str(v.pan).toUpperCase();
  if (v.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(str(v.ifsc).toUpperCase())) return { ok: false, error: 'IFSC looks wrong, e.g. HDFC0001234' };
  if (v.ifsc) v.ifsc = str(v.ifsc).toUpperCase();
  if (v.aadhaar && !/^\d{12}$/.test(str(v.aadhaar).replace(/\s/g, ''))) return { ok: false, error: 'Aadhaar is 12 digits' };
  if (v.aadhaar) v.aadhaar = str(v.aadhaar).replace(/\s/g, '');
  if (v.dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(str(v.dateOfBirth))) delete v.dateOfBirth;
  if (!v.bankAccount || !v.ifsc || !v.pan) return { ok: false, error: 'PAN, bank account and IFSC are needed to pay you' };
  if (!(await claimPublicLink('welcome', link.id))) return { ok: false, error: 'This link is no longer valid. Ask HR for help.' };
  try {
    await hrSave(o.cu, 'Employee', id!, v);
  } catch (e) {
    await releasePublicLink(link.id);
    const { RecordError } = await import('@/lib/data/records');
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors).join('; ') || e.message };
    throw e;
  }
  return { ok: true, message: 'Thank you! Your details are with HR. See you on your first day.' };
}
