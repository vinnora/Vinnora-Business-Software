/**
 * CRM rules that run inside every record save: lead scoring and routing before the save,
 * re-scoring and webhooks after it. Kept out of the record service so it stays generic.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { objects, orgs, records, users, type OrgSettings } from '@/lib/db/schema';
import { STATES } from '@/lib/india';
import type { ObjectDef } from '@/lib/metadata/describe';
import { isValidTaxCode } from './business-type';
import { buildTermsText, quoteTermsOf } from './quote-terms';
import { engagementCount, leadScore, ratingFor, rescoreEnquiry } from './scoring';
import { fireWebhooks } from './webhooks';

type CU = NonNullable<CurrentUser>;

/** Where a record came from. Lead routing can be limited to web-form and API enquiries. */
export type SaveChannel = 'app' | 'webform' | 'api' | 'import';

export const scoringOn = (s: OrgSettings | null | undefined) => s?.leadScoring?.enabled !== false;

/** The user who gets the next enquiry, taking turns. Null when routing doesn't apply. */
async function nextAssignee(cu: CU, channel: SaveChannel): Promise<string | null> {
  const r = cu.org.settings?.leadRouting;
  if (!r?.enabled || !r.userIds?.length) return null;
  if (r.scope === 'external' && channel !== 'webform' && channel !== 'api') return null;
  const db = await getDb();
  const active = (
    await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.orgId, cu.org.id), eq(users.isActive, true), inArray(users.id, r.userIds)))
  ).map((u) => u.id);
  const turn = r.userIds.filter((id) => active.includes(id));
  if (!turn.length) return null;
  // Advance the counter in one statement so two enquiries at once don't go to the same person.
  const [row] = await db
    .update(orgs)
    .set({ settings: sql`jsonb_set(${orgs.settings}, '{leadRouting,next}', to_jsonb(coalesce((${orgs.settings}->'leadRouting'->>'next')::int, 0) + 1))` })
    .where(eq(orgs.id, cu.org.id))
    .returning({ n: sql<number>`(${orgs.settings}->'leadRouting'->>'next')::int` });
  return turn[(Number(row?.n ?? 1) - 1) % turn.length];
}

/** New quotations: standard terms and a validity date from Settings → Quotation Terms. */
function quotationDefaults(cu: CU, obj: ObjectDef, next: Record<string, unknown>) {
  const t = quoteTermsOf(cu.org.settings?.quoteTerms, cu.org.city, cu.org.settings?.businessType);
  const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === '';
  if (obj.byApi.termsAndConditions && blank(next.termsAndConditions)) next.termsAndConditions = buildTermsText(t);
  if (obj.byApi.validUntil && blank(next.validUntil) && typeof next.quoteDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(next.quoteDate)) {
    const d = new Date(`${next.quoteDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + t.validityDays);
    next.validUntil = d.toISOString().slice(0, 10);
  }
}

const blankValue = (v: unknown) => v === undefined || v === null || String(v).trim() === '';
const stateFromGstin = (g: unknown) => (typeof g === 'string' && /^\d{2}/.test(g) ? STATES.find((s) => s.code === g.slice(0, 2))?.name : undefined);
const DOCUMENTS = ['Quotation', 'SalesOrder', 'Invoice'];

/** A customer's state: billing state, else the state in its GSTIN. */
async function customerState(orgId: string, customerId: unknown): Promise<{ state?: string; gstin?: string }> {
  if (typeof customerId !== 'string' || !/^[0-9a-f-]{36}$/i.test(customerId)) return {};
  const db = await getDb();
  const [row] = await db
    .select({ data: records.data })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(records.id, customerId), eq(records.orgId, orgId), eq(objects.apiName, 'Customer')))
    .limit(1);
  if (!row) return {};
  const gstin = typeof row.data.gstin === 'string' ? row.data.gstin : undefined;
  const state = typeof row.data.billingState === 'string' && row.data.billingState ? row.data.billingState : stateFromGstin(gstin);
  return { state, gstin };
}

/** GST: state from the GSTIN's first two digits, place of supply from the customer, HSN / SAC format. */
async function gstDefaults(cu: CU, obj: ObjectDef, next: Record<string, unknown>, isNew: boolean, before: Record<string, unknown> | null, errors: Record<string, string>) {
  for (const g of ['gstin', 'customerGstin']) {
    const st = obj.byApi[g] ? stateFromGstin(next[g]) : undefined;
    if (st && obj.byApi.billingState && blankValue(next.billingState)) next.billingState = st;
  }
  if (DOCUMENTS.includes(obj.apiName) && obj.byApi.placeOfSupply && blankValue(next.placeOfSupply) && (isNew || before?.customer !== next.customer)) {
    const c = await customerState(cu.org.id, next.customer);
    const st = (typeof next.shippingState === 'string' && next.shippingState) || (typeof next.billingState === 'string' && next.billingState) || stateFromGstin(next.customerGstin) || c.state;
    if (st) next.placeOfSupply = st;
    if (obj.byApi.customerGstin && blankValue(next.customerGstin) && c.gstin) next.customerGstin = c.gstin;
  }
  if (obj.byApi.hsnCode && !blankValue(next.hsnCode) && next.hsnCode !== before?.hsnCode) {
    const code = String(next.hsnCode).replace(/\s/g, '');
    if (!isValidTaxCode(code)) errors.hsnCode ||= `${obj.byApi.hsnCode.label}: use 4, 6 or 8 digits (HSN), or 6 digits starting with 99 (SAC)`;
    else next.hsnCode = code;
  }
}

/** Adjusts `next` in place before it is validated and stored; problems go into `errors`. */
export async function beforeSave(
  cu: CU,
  obj: ObjectDef,
  id: string | null,
  next: Record<string, unknown>,
  isNew: boolean,
  channel: SaveChannel,
  errors: Record<string, string> = {},
  before: Record<string, unknown> | null = null,
) {
  await gstDefaults(cu, obj, next, isNew, before, errors);
  if (obj.apiName === 'Quotation' && isNew) return quotationDefaults(cu, obj, next);
  if (obj.apiName !== 'Enquiry') return;
  if (obj.byApi.score) {
    const score = leadScore(next, id ? await engagementCount(cu.org.id, id) : 0);
    next.score = score;
    const rating = ratingFor(score);
    if (scoringOn(cu.org.settings) && obj.byApi.rating?.settings.values?.some((v) => v.value === rating)) next.rating = rating;
  }
  // Routing only replaces the default owner (whoever is creating it), never an owner picked on purpose.
  if (isNew && next.ownerId === cu.user.id) {
    const assignee = await nextAssignee(cu, channel);
    if (assignee) next.ownerId = assignee;
  }
}

export async function afterSave(cu: CU, obj: ObjectDef, id: string, saved: Record<string, unknown>, isNew: boolean, quiet = false) {
  if ((obj.apiName === 'FollowUp' || obj.apiName === 'Meeting') && saved.relatedObject === 'Enquiry' && typeof saved.relatedId === 'string') {
    await rescoreEnquiry(cu.org.id, saved.relatedId, scoringOn(cu.org.settings));
  }
  if (!quiet) await fireWebhooks(cu.org.id, obj, isNew ? 'created' : 'updated', id, { id, ...saved });
}

export async function afterDelete(cu: CU, obj: ObjectDef, id: string, values: Record<string, unknown>) {
  if ((obj.apiName === 'FollowUp' || obj.apiName === 'Meeting') && values.relatedObject === 'Enquiry' && typeof values.relatedId === 'string') {
    await rescoreEnquiry(cu.org.id, values.relatedId, scoringOn(cu.org.settings));
  }
  await fireWebhooks(cu.org.id, obj, 'deleted', id, { id, ...values });
}
