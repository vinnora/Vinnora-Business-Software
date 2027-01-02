'use server';

/** Settings for leads (scoring, routing), the web enquiry form, API keys and webhooks. Admins only. */
import { randomBytes } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { audit, changes } from '@/lib/audit/log';
import { hasSystemPermission, isDeveloper, requireUser } from '@/lib/auth/current';
import { resendDelivery } from '@/lib/automation/outbox';
import { getDb } from '@/lib/db';
import { apiKeys, users, webhooks, type OrgSettings } from '@/lib/db/schema';
import { isId } from '@/lib/finance/system';
import { describeObject } from '@/lib/metadata/describe';
import { changeSettings } from '@/lib/settings-store';
import { hashApiKey } from './api-auth';
import { BUSINESS_PRESETS, isBusinessType } from './business-type';
import { applyBusinessType } from './business-type-apply';
import { loadFleetSampleData, loadSampleData, removeSampleData } from './sample-data';
import { WEB_FORM_FIELD_TYPES, WEB_FORM_REQUIRED } from './web-form-fields';
import { deliver, newWebhookSecret, WEBHOOK_EVENTS, webhookUrlProblem } from './webhooks';
import { istDay } from '@/lib/india';

export type SettingsResult = { ok: true; message?: string } | { ok: false; error: string };

async function requireAdmin() {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication')) throw new Error('Only administrators can change this');
  return cu;
}

/** Developer controls (API keys, webhooks): an administrator who is also a Vinnora developer. */
async function requireDeveloperAdmin() {
  const cu = await requireAdmin();
  if (!isDeveloper(cu)) throw new Error('Only Vinnora developers can change this');
  return cu;
}

const guard = async (fn: () => Promise<SettingsResult>): Promise<SettingsResult> => {
  try {
    return await fn();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Something went wrong' };
  }
};

/** Returns the settings before and after, for the audit trail. */
async function patchSettings(orgId: string, patch: (s: OrgSettings) => OrgSettings) {
  const s = await changeSettings(orgId, patch);
  return { before: s.before as Record<string, unknown>, after: s.after as Record<string, unknown> };
}
/** Before → after inside one settings section, e.g. sales. */
const section = (s: { before: Record<string, unknown>; after: Record<string, unknown> }, key: string) => changes((s.before[key] ?? {}) as Record<string, unknown>, (s.after[key] ?? {}) as Record<string, unknown>);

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
    const saved = await patchSettings(cu.org.id, (s) => ({
      ...s,
      leadScoring: { enabled: Boolean(input.scoring) },
      leadRouting: { enabled: Boolean(input.routing), userIds, scope: input.scope === 'external' ? 'external' : 'all', next: s.leadRouting?.next ?? 0 },
    }));
    await audit(cu, { category: 'settings', action: 'lead-settings.saved', summary: 'Changed enquiry scoring and routing settings', href: '/setup/leads', details: changes(saved.before, saved.after, ['leadScoring', 'leadRouting']) });
    revalidatePath('/setup/leads');
    return { ok: true, message: 'Enquiry settings saved.' };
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
    const saved = await patchSettings(cu.org.id, (s) => ({
      ...s,
      webForm: { enabled: Boolean(input.enabled), token: s.webForm?.token || newToken(), title, intro: input.intro.trim().slice(0, 500), fields, thankYou },
    }));
    await audit(cu, { category: 'settings', action: 'web-form.saved', summary: `Changed the web enquiry form "${title}"`, href: '/setup/web-form', details: section(saved, 'webForm') });
    revalidatePath('/setup/web-form');
    return { ok: true, message: 'Web form saved.' };
  });
}

/** A new address for the form; the old one stops working (e.g. after spam). */
export async function resetWebFormAddress(): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    await patchSettings(cu.org.id, (s) => (s.webForm ? { ...s, webForm: { ...s.webForm, token: newToken() } } : s));
    await audit(cu, { category: 'settings', action: 'web-form.address-reset', summary: 'Gave the web enquiry form a new address', href: '/setup/web-form' });
    revalidatePath('/setup/web-form');
    return { ok: true, message: 'The form has a new address. Update the link or embed code on your website.' };
  });
}

/* ------------------------------------------------------------------ */
/* API keys                                                            */
/* ------------------------------------------------------------------ */

export async function createApiKey(name: string): Promise<SettingsResult & { key?: string }> {
  try {
    const cu = await requireDeveloperAdmin();
    const label = name.trim().slice(0, 80);
    if (label.length < 2) return { ok: false, error: 'Name the key after what will use it, e.g. Tally sync' };
    const key = `vnr_${randomBytes(24).toString('base64url')}`;
    const db = await getDb();
    await db.insert(apiKeys).values({ orgId: cu.org.id, name: label, prefix: key.slice(0, 10), keyHash: hashApiKey(key), userId: cu.user.id });
    await audit(cu, { category: 'security', action: 'api-key.created', summary: `Created API key "${label}"`, href: '/setup/integrations' });
    revalidatePath('/setup/integrations');
    return { ok: true, key };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Something went wrong' };
  }
}

export async function revokeApiKey(id: string): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireDeveloperAdmin();
    const db = await getDb();
    const [row] = await db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.orgId, cu.org.id), isNull(apiKeys.revokedAt)))
      .returning({ name: apiKeys.name });
    if (row) await audit(cu, { category: 'security', action: 'api-key.revoked', summary: `Revoked API key "${row.name}"`, href: '/setup/integrations' });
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
    const cu = await requireDeveloperAdmin();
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
    await audit(cu, { category: 'security', action: 'webhook.created', summary: `Created webhook "${name}" to ${url}`, href: '/setup/integrations', details: { url, objects: objectsList, events } });
    revalidatePath('/setup/integrations');
    return { ok: true, secret };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Something went wrong' };
  }
}

export async function setWebhookActive(id: string, isActive: boolean): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireDeveloperAdmin();
    const db = await getDb();
    const [row] = await db
      .update(webhooks)
      .set({ isActive })
      .where(and(eq(webhooks.id, id), eq(webhooks.orgId, cu.org.id)))
      .returning({ name: webhooks.name });
    if (row) await audit(cu, { category: 'security', action: isActive ? 'webhook.activated' : 'webhook.deactivated', summary: `${isActive ? 'Turned on' : 'Turned off'} webhook "${row.name}"`, href: '/setup/integrations' });
    revalidatePath('/setup/integrations');
    return { ok: true };
  });
}

export async function deleteWebhook(id: string): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireDeveloperAdmin();
    const db = await getDb();
    const [row] = await db.delete(webhooks).where(and(eq(webhooks.id, id), eq(webhooks.orgId, cu.org.id))).returning({ name: webhooks.name, url: webhooks.url });
    if (row) await audit(cu, { category: 'security', action: 'webhook.deleted', summary: `Deleted webhook "${row.name}"`, href: null, details: { url: row.url } });
    revalidatePath('/setup/integrations');
    return { ok: true, message: 'Webhook deleted.' };
  });
}

/** Sends a delivery that was given up again, with the same delivery id. */
export async function retryDelivery(id: string): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireDeveloperAdmin();
    if (!isId(id)) return { ok: false, error: 'Delivery not found' };
    const r = await resendDelivery(cu.org.id, id);
    revalidatePath('/setup/integrations');
    if (!r) return { ok: false, error: 'This delivery is no longer waiting' };
    return r.status === 'done' ? { ok: true, message: `Delivered: ${r.message}` } : { ok: false, error: `Not delivered: ${r.message}${r.status === 'failed' ? '. It is tried again for about a day.' : ''}` };
  });
}

/** Send a sample event now and report what the receiver answered. */
export async function testWebhook(id: string): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireDeveloperAdmin();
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
    const saved = await patchSettings(cu.org.id, (s) => ({ ...s, quoteTerms: { validityDays, jurisdiction, terms } }));
    await audit(cu, { category: 'settings', action: 'quote-terms.saved', summary: 'Changed the quotation terms', href: '/setup/quote-terms', details: section(saved, 'quoteTerms') });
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
    await audit(cu, { category: 'settings', action: 'business-type.changed', summary: `Switched the business type to ${BUSINESS_PRESETS[type].label}`, href: '/setup/business-type', details: { type } });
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
    await audit(cu, { category: 'settings', action: 'sample-data.added', summary: `Added ${r.created} sample records`, href: '/setup/sample-data', details: { created: r.created, failed: r.failures.length } });
    const skipped = r.failures.length ? ` ${r.failures.length} could not be added: ${r.failures.slice(0, 3).join(' · ')}` : '';
    return { ok: true, message: `Added ${r.created} sample records.${skipped}` };
  });
}

/** The sample fleet on its own, for a workspace whose sample data was loaded before Fleet existed. */
export async function addFleetSampleData(): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    if (cu.org.settings?.sampleData?.fleet) return { ok: false, error: 'The sample fleet is already loaded. Remove the sample data first to load a fresh set.' };
    const r = await loadFleetSampleData(cu);
    revalidatePath('/', 'layout');
    if (!r.created) return { ok: false, error: r.failures[0] ?? 'No sample fleet records could be added' };
    await audit(cu, { category: 'settings', action: 'sample-data.added', summary: `Added ${r.created} sample fleet records`, href: '/setup/sample-data', details: { created: r.created, failed: r.failures.length, byObject: r.byObject } });
    const skipped = r.failures.length ? ` ${r.failures.length} could not be added: ${r.failures.slice(0, 3).join(' · ')}` : '';
    return { ok: true, message: `Added ${r.created} sample fleet records: ${r.byObject.map((o) => `${o.count} ${o.label}`).join(', ')}.${skipped}` };
  });
}

export async function deleteSampleData(): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const n = await removeSampleData(cu);
    if (n) await audit(cu, { category: 'settings', action: 'sample-data.removed', summary: `Removed ${n} sample records`, href: '/setup/sample-data', details: { removed: n } });
    revalidatePath('/', 'layout');
    return { ok: true, message: n ? `Removed ${n} sample records.` : 'There was no sample data to remove.' };
  });
}

/* ------------------------------------------------------------------ */
/* Sales: loyalty, website tracking, live chat, predicted win chance   */
/* ------------------------------------------------------------------ */

export interface SalesSettingsInput {
  loyalty: boolean;
  rupeesPerPoint: number;
  pointValue: number;
  tracking: boolean;
  geoLookup: boolean;
  chat: boolean;
  greeting: string;
  offlineMessage: string;
  rules: { keywords: string; reply: string }[];
  countries: string;
  pages: string;
  predictive: boolean;
  portalCoupons: boolean;
  portalQuantities: boolean;
  payOnAccept: boolean;
}

const list = (s: string) =>
  s
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 50);

export async function saveSalesSettings(input: SalesSettingsInput): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const perPoint = Number(input.rupeesPerPoint);
    const value = Number(input.pointValue);
    if (input.loyalty && (!(perPoint > 0) || !(value > 0))) return { ok: false, error: 'Loyalty: enter the rupees per point and what a point is worth' };
    const rules = input.rules
      .map((r) => ({ keywords: r.keywords.trim().slice(0, 300), reply: r.reply.trim().slice(0, 1000) }))
      .filter((r) => r.keywords && r.reply)
      .slice(0, 30);
    const saved = await patchSettings(cu.org.id, (s) => ({
      ...s,
      sales: {
        ...s.sales,
        loyalty: { enabled: Boolean(input.loyalty), rupeesPerPoint: perPoint > 0 ? perPoint : 100, pointValue: value > 0 ? value : 1 },
        tracking: { enabled: Boolean(input.tracking), geoLookup: Boolean(input.geoLookup) },
        chat: {
          enabled: Boolean(input.chat),
          greeting: input.greeting.trim().slice(0, 500) || 'Hi! How can we help you?',
          offlineMessage: input.offlineMessage.trim().slice(0, 500) || 'Thanks, our team will reply soon.',
          rules,
          countries: list(input.countries),
          pages: list(input.pages),
        },
        predictive: { enabled: Boolean(input.predictive) },
        portal: { coupons: Boolean(input.portalCoupons), editQuantities: Boolean(input.portalQuantities), payOnAccept: Boolean(input.payOnAccept) },
      },
    }));
    await audit(cu, { category: 'settings', action: 'sales-settings.saved', summary: 'Changed the sales settings', href: '/setup/sales', details: section(saved, 'sales') });
    revalidatePath('/setup/sales');
    return { ok: true, message: 'Sales settings saved.' };
  });
}

export interface InventorySettingsInput {
  perpetual: boolean;
  belowZero: 'block' | 'warn' | 'allow';
  autoReplenish: boolean;
  expiryAlertDays: number;
}

/** Inventory: perpetual valuation (from today), automatic reordering, expiry alert days. */
export async function saveInventorySettings(input: InventorySettingsInput): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const days = Math.round(Number(input.expiryAlertDays));
    const today = istDay();
    const saved = await patchSettings(cu.org.id, (s) => {
      const was = s.inventory ?? {};
      const perpetual = Boolean(input.perpetual);
      return {
        ...s,
        inventory: {
          ...was,
          perpetual,
          // Switching on posts movements from today; earlier ones are already in the books as purchases.
          perpetualFrom: perpetual ? (was.perpetual ? was.perpetualFrom || today : today) : was.perpetualFrom,
          belowZero: input.belowZero === 'warn' || input.belowZero === 'allow' ? input.belowZero : 'block',
          autoReplenish: Boolean(input.autoReplenish),
          expiryAlertDays: days > 0 && days <= 365 ? days : undefined,
        },
      };
    });
    await audit(cu, { category: 'settings', action: 'inventory-settings.saved', summary: 'Changed the inventory settings', href: '/setup/inventory', details: section(saved, 'inventory') });
    revalidatePath('/setup/inventory');
    return { ok: true, message: 'Inventory settings saved.' };
  });
}

export interface HrSettingsInput {
  employeeEditing: boolean;
  ptState: string;
  /** States marked as having no professional tax. */
  ptNone: string[];
  payDay: number;
  kiosk: boolean;
  careers: boolean;
}

/** People: what employees may change themselves, the professional-tax state, pay day, kiosk and careers page. */
export async function saveHrSettings(input: HrSettingsInput): Promise<SettingsResult> {
  return guard(async () => {
    const cu = await requireAdmin();
    const { PT_STATES } = await import('@/lib/hr/payroll');
    const { STATE_NAMES } = await import('@/lib/india');
    const day = Math.round(Number(input.payDay));
    const saved = await patchSettings(cu.org.id, (s) => ({
      ...s,
      hr: {
        ...(s.hr ?? {}),
        employeeEditing: Boolean(input.employeeEditing),
        ptState: STATE_NAMES.includes(input.ptState) ? input.ptState : undefined,
        ptNone: STATE_NAMES.filter((s) => !PT_STATES.includes(s) && Array.isArray(input.ptNone) && input.ptNone.includes(s)),
        payDay: day >= 1 && day <= 31 ? day : undefined,
        kiosk: Boolean(input.kiosk),
        careers: Boolean(input.careers),
      },
    }));
    await audit(cu, { category: 'settings', action: 'hr-settings.saved', summary: 'Changed the People settings', href: '/setup/people', details: section(saved, 'hr') });
    revalidatePath('/setup/people');
    return { ok: true, message: 'People settings saved.' };
  });
}
