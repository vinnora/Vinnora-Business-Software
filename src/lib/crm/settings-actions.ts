'use server';

/** Settings for leads (scoring, routing), the web enquiry form, API keys and webhooks. Admins only. */
import { randomBytes } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { apiKeys, orgs, users, webhooks, type OrgSettings } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';
import { hashApiKey } from './api-auth';
import { BUSINESS_PRESETS, isBusinessType } from './business-type';
import { applyBusinessType } from './business-type-apply';
import { loadSampleData, removeSampleData } from './sample-data';
import { WEB_FORM_FIELD_TYPES, WEB_FORM_REQUIRED } from './web-form-fields';
import { deliver, newWebhookSecret, WEBHOOK_EVENTS, webhookUrlProblem } from './webhooks';

export type SettingsResult = { ok: true; message?: string } | { ok: false; error: string };

async function requireAdmin() {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication')) throw new Error('Only administrators can change this');
  return cu;
}

const guard = async (fn: () => Promise<SettingsResult>): Promise<SettingsResult> => {
  try {
    return await fn();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Something went wrong' };
  }
};

async function patchSettings(orgId: string, patch: (s: OrgSettings) => OrgSettings) {
  const db = await getDb();
  const [row] = await db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, orgId)).limit(1);
  await db
    .update(orgs)
    .set({ settings: patch(row?.settings ?? {}) })
    .where(eq(orgs.id, orgId));
}

/* ------------------------------------------------------------------ */
/* Leads                                                               */
/* ------------------------------------------------------------------ */

export interface LeadSettingsInput {
  scoring: boolean;
  routing: boolean;
  userIds: string[];
  scope: 'all' | 'external';
}

export async function saveLeadSettings(input: LeadSettingsInput): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const db = await getDb();
    const ids = [...new Set(input.userIds)].slice(0, 100);
    const valid = ids.length
      ? (
          await db
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.orgId, cu.org.id), eq(users.isActive, true), inArray(users.id, ids)))
        ).map((u) => u.id)
      : [];
    const userIds = ids.filter((id) => valid.includes(id));
    if (input.routing && !userIds.length) return { ok: false, error: 'Choose at least one person to receive enquiries' };
    await patchSettings(cu.org.id, (s) => ({
      ...s,
      leadScoring: { enabled: Boolean(input.scoring) },
      leadRouting: { enabled: Boolean(input.routing), userIds, scope: input.scope === 'external' ? 'external' : 'all', next: s.leadRouting?.next ?? 0 },
    }));
    revalidatePath('/setup/leads');
    return { ok: true, message: 'Lead settings saved.' };
  });
}

/* ------------------------------------------------------------------ */
/* Web enquiry form                                                    */
/* ------------------------------------------------------------------ */

export interface WebFormInput {
  enabled: boolean;
  title: string;
  intro: string;
  fields: string[];
  thankYou: string;
}

const newToken = () => randomBytes(12).toString('base64url');

export async function saveWebForm(input: WebFormInput): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const enquiry = await describeObject(cu.org.id, 'Enquiry');
    if (!enquiry) return { ok: false, error: 'The Enquiry object is missing' };
    const allowed = new Set(enquiry.fields.filter((f) => !f.isSystem && WEB_FORM_FIELD_TYPES.includes(f.type)).map((f) => f.apiName));
    const fields = [...new Set([...WEB_FORM_REQUIRED, ...input.fields])].filter((f) => allowed.has(f) || f === 'name').slice(0, 20);
    const title = input.title.trim().slice(0, 120) || 'Get in touch';
    const thankYou = input.thankYou.trim().slice(0, 500) || 'Thank you! We will get back to you shortly.';
    await patchSettings(cu.org.id, (s) => ({
      ...s,
      webForm: { enabled: Boolean(input.enabled), token: s.webForm?.token || newToken(), title, intro: input.intro.trim().slice(0, 500), fields, thankYou },
    }));
    revalidatePath('/setup/web-form');
    return { ok: true, message: 'Web form saved.' };
  });
}

/** A new address for the form; the old one stops working (e.g. after spam). */
export async function resetWebFormAddress(): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    await patchSettings(cu.org.id, (s) => (s.webForm ? { ...s, webForm: { ...s.webForm, token: newToken() } } : s));
    revalidatePath('/setup/web-form');
    return { ok: true, message: 'The form has a new address. Update the link or embed code on your website.' };
  });
}

/* ------------------------------------------------------------------ */
/* API keys                                                            */
/* ------------------------------------------------------------------ */

export async function createApiKey(name: string): Promise<SettingsResult & { key?: string }> {
  try {
    const cu = await requireAdmin();
    const label = name.trim().slice(0, 80);
    if (label.length < 2) return { ok: false, error: 'Name the key after what will use it, e.g. Tally sync' };
    const key = `vnr_${randomBytes(24).toString('base64url')}`;
    const db = await getDb();
    await db.insert(apiKeys).values({ orgId: cu.org.id, name: label, prefix: key.slice(0, 10), keyHash: hashApiKey(key), userId: cu.user.id });
    revalidatePath('/setup/integrations');
    return { ok: true, key };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Something went wrong' };
  }
}

export async function revokeApiKey(id: string): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const db = await getDb();
    await db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.orgId, cu.org.id), isNull(apiKeys.revokedAt)));
    revalidatePath('/setup/integrations');
    return { ok: true, message: 'Key revoked. Apps using it can no longer connect.' };
  });
}

/* ------------------------------------------------------------------ */
/* Webhooks                                                            */
/* ------------------------------------------------------------------ */

export interface WebhookInput {
  name: string;
  url: string;
  objects: string[];
  events: string[];
}

export async function createWebhook(input: WebhookInput): Promise<SettingsResult & { secret?: string }> {
  try {
    const cu = await requireAdmin();
    const name = input.name.trim().slice(0, 80);
    if (name.length < 2) return { ok: false, error: 'Give the webhook a name' };
    const url = input.url.trim();
    const problem = webhookUrlProblem(url);
    if (problem) return { ok: false, error: problem };
    const events = WEBHOOK_EVENTS.filter((e) => input.events.includes(e));
    if (!events.length) return { ok: false, error: 'Choose at least one event' };
    const objectsList = [...new Set(input.objects.filter((o) => /^[A-Za-z0-9_]+$/.test(o)))].slice(0, 50);
    const secret = newWebhookSecret();
    const db = await getDb();
    await db.insert(webhooks).values({ orgId: cu.org.id, name, url, objects: objectsList, events, secret });
    revalidatePath('/setup/integrations');
    return { ok: true, secret };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Something went wrong' };
  }
}

export async function setWebhookActive(id: string, isActive: boolean): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const db = await getDb();
    await db
      .update(webhooks)
      .set({ isActive })
      .where(and(eq(webhooks.id, id), eq(webhooks.orgId, cu.org.id)));
    revalidatePath('/setup/integrations');
    return { ok: true };
  });
}

export async function deleteWebhook(id: string): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const db = await getDb();
    await db.delete(webhooks).where(and(eq(webhooks.id, id), eq(webhooks.orgId, cu.org.id)));
    revalidatePath('/setup/integrations');
    return { ok: true, message: 'Webhook deleted.' };
  });
}

/** Send a sample event now and report what the receiver answered. */
export async function testWebhook(id: string): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const db = await getDb();
    const [hook] = await db
      .select()
      .from(webhooks)
      .where(and(eq(webhooks.id, id), eq(webhooks.orgId, cu.org.id)))
      .limit(1);
    if (!hook) return { ok: false, error: 'Webhook not found' };
    const body = JSON.stringify({ event: 'test', object: 'Enquiry', id: null, record: { name: 'Test enquiry', company: cu.org.name }, occurredAt: new Date().toISOString() });
    const status = await deliver(hook, body);
    revalidatePath('/setup/integrations');
    return status.includes('OK') ? { ok: true, message: `Delivered: ${status}` } : { ok: false, error: `Not delivered: ${status}` };
  });
}

/* ------------------------------------------------------------------ */
/* Quotation terms                                                     */
/* ------------------------------------------------------------------ */

export interface QuoteTermsInput {
  validityDays: number;
  jurisdiction: string;
  terms: string;
}

export async function saveQuoteTerms(input: QuoteTermsInput): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const validityDays = Math.round(Number(input.validityDays));
    if (!Number.isFinite(validityDays) || validityDays < 1 || validityDays > 365) return { ok: false, error: 'Validity must be between 1 and 365 days' };
    const jurisdiction = String(input.jurisdiction ?? '').trim().slice(0, 80);
    const terms = String(input.terms ?? '').trim().slice(0, 4000);
    await patchSettings(cu.org.id, (s) => ({ ...s, quoteTerms: { validityDays, jurisdiction, terms } }));
    revalidatePath('/setup/quote-terms');
    return { ok: true, message: 'Quotation terms saved. New quotations will use them.' };
  });
}

/* ------------------------------------------------------------------ */
/* Business type                                                       */
/* ------------------------------------------------------------------ */

export async function saveBusinessType(type: string): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    if (!isBusinessType(type)) return { ok: false, error: 'Choose goods or services' };
    const db = await getDb();
    await db.transaction(async (tx) => applyBusinessType(tx as never, cu.org.id, type));
    revalidatePath('/', 'layout');
    return { ok: true, message: `Switched to ${BUSINESS_PRESETS[type].label}. Deal stages, units and quotation presets are updated.` };
  });
}

/* ------------------------------------------------------------------ */
/* Sample data                                                         */
/* ------------------------------------------------------------------ */

export async function addSampleData(): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    if (cu.org.settings?.sampleData?.ids?.length) return { ok: false, error: 'Sample data is already loaded. Remove it first to load a fresh set.' };
    const r = await loadSampleData(cu);
    revalidatePath('/', 'layout');
    if (!r.created) return { ok: false, error: r.failures[0] ?? 'No sample records could be added' };
    const skipped = r.failures.length ? ` ${r.failures.length} could not be added: ${r.failures.slice(0, 3).join(' · ')}` : '';
    return { ok: true, message: `Added ${r.created} sample records.${skipped}` };
  });
}

export async function deleteSampleData(): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const n = await removeSampleData(cu);
    revalidatePath('/', 'layout');
    return { ok: true, message: n ? `Removed ${n} sample records.` : 'There was no sample data to remove.' };
  });
}
