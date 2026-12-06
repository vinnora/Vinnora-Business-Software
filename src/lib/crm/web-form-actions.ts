'use server';

/** Submissions from the public web enquiry form. */
import { headers } from 'next/headers';
import { userContext } from '@/lib/auth/current';
import { RecordError, saveRecord } from '@/lib/data/records';
import { formActingUserId, formByToken, formFields } from './web-form';

export type WebFormState = { done?: string; error?: string; fieldErrors?: Record<string, string>; values?: Record<string, string> } | undefined;

/** Bots fill hidden fields and submit instantly; people don't. */
const MIN_FILL_MS = 2500;
const WINDOW_MS = 10 * 60_000;
const MAX_PER_WINDOW = 10;
const recent = new Map<string, number[]>();

function tooMany(key: string) {
  const now = Date.now();
  const list = (recent.get(key) || []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  recent.set(key, list);
  if (recent.size > 5000) recent.clear();
  return list.length > MAX_PER_WINDOW;
}

export async function submitWebForm(token: string, _prev: WebFormState, form: FormData): Promise<WebFormState> {
  const found = await formByToken(token);
  if (!found) return { error: 'This form is no longer available.' };
  const meta = await formFields(found.orgId, found.form.fields);
  if (!meta) return { error: 'This form is no longer available.' };

  const values: Record<string, string> = {};
  for (const f of meta.fields) {
    const v = form.get(f.apiName);
    if (typeof v === 'string') values[f.apiName] = v.slice(0, f.type === 'textarea' || f.type === 'longtext' ? 5000 : 255);
    else if (f.type === 'checkbox') values[f.apiName] = 'false';
  }

  // Spam checks: a hidden field people never see, and a minimum time on the page.
  const started = Number(form.get('_t'));
  if (form.get('website_url') || !Number.isFinite(started) || Date.now() - started < MIN_FILL_MS) return { done: found.form.thankYou };
  const ip = ((await headers()).get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  if (tooMany(`${token}:${ip}`)) return { error: 'Too many submissions from your connection. Please try again in a few minutes.', values };

  const fieldErrors: Record<string, string> = {};
  if (!values.name?.trim()) fieldErrors.name = 'Please enter your name';
  if (!values.mobile?.trim() && !values.email?.trim()) fieldErrors[meta.fields.some((f) => f.apiName === 'mobile') ? 'mobile' : 'email'] = 'Please enter a mobile number or email';
  if (Object.keys(fieldErrors).length) return { error: 'Please check the highlighted fields.', fieldErrors, values };

  const actingId = await formActingUserId(found.orgId);
  const cu = actingId ? await userContext(actingId, found.orgId) : null;
  if (!cu) return { error: 'This form is not accepting enquiries right now.' };

  // Name parts and company are required on enquiries; fill them from what the visitor typed.
  const name = values.name.trim();
  const parts = name.split(/\s+/);
  const input: Record<string, unknown> = {
    ...values,
    name,
    lastName: values.lastName?.trim() || (parts.length > 1 ? parts.slice(1).join(' ') : parts[0]),
    firstName: values.firstName?.trim() || (parts.length > 1 ? parts[0] : undefined),
    company: values.company?.trim() || name,
  };
  if (meta.enquiry.byApi.source?.settings.values?.some((v) => v.value === 'Website')) input.source = 'Website';

  try {
    await saveRecord(cu, 'Enquiry', null, input, { channel: 'webform', allowDuplicates: true });
  } catch (e) {
    if (e instanceof RecordError) {
      const shown = new Set(meta.fields.map((f) => f.apiName));
      const own = Object.fromEntries(Object.entries(e.fieldErrors).filter(([k]) => shown.has(k)));
      return { error: Object.keys(own).length ? 'Please check the highlighted fields.' : 'We couldn’t send your enquiry. Please call or email us instead.', fieldErrors: own, values };
    }
    throw e;
  }
  return { done: found.form.thankYou };
}
