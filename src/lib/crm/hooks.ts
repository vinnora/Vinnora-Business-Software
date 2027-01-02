/**
 * CRM rules that run inside every record save: lead scoring and routing before the save,
 * re-scoring and webhooks after it. Kept out of the record service so it stays generic.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { attempt, getDb } from '@/lib/db';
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

/** Objects with finance rules (lock dates, credit limits, postings, matching…): src/lib/finance/hooks.ts. */
const FINANCE_RULES = new Set([
  'Invoice',
  'SalesOrder',
  'Payment',
  'CreditNote',
  'VendorBill',
  'VendorPayment',
  'JournalEntry',
  'Expense',
  'BankStatementLine',
  'DepreciationLine',
  'OnlinePayment',
  'Asset',
  'BankConnection',
  'Subscription',
  'InvoiceLine',
  'JournalLine',
  'ExpenseClaim',
  'Deposit',
]);

/** A customer's state: billing state, else the state in its GSTIN. */
async function customerState(orgId: string, customerId: unknown): Promise<{ state?: string; gstin?: string; abroad?: boolean }> {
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
  return { state, gstin, abroad: row.data.gstRegistration === 'Overseas' };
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
    // A customer with no address on record (a counter sale) is supplied where we are.
    const home = obj.apiName === 'Invoice' && isNew && next.customer && !c.abroad ? STATES.find((s) => s.code === cu.org.stateCode)?.name : undefined;
    if (st || home) next.placeOfSupply = st || home;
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
  // Loaded lazily: the finance rules save records themselves, and a static import would be a cycle.
  if (obj.apiName === 'Quotation' || obj.apiName === 'SalesOrder') await (await import('@/lib/finance/rules')).igstRule(cu, obj, next);
  if (FINANCE_RULES.has(obj.apiName)) await (await import('@/lib/finance/hooks')).financeBeforeSave(cu, obj, id, next, isNew, errors, before);
  // Loaded lazily for the same reason: the sales rules save line items and follow-ups.
  const sales = await import('@/lib/sales/rules');
  const assigned = sales.SALES_RULES.has(obj.apiName) ? await sales.salesBeforeSave(cu, obj, id, next, isNew, errors, before) : false;
  // Stock rules (putaway, lots, locked orders, purchase prices…): src/lib/inventory/rules.ts.
  const inventory = await import('@/lib/inventory/rules');
  if (inventory.INVENTORY_RULES.has(obj.apiName)) await inventory.inventoryBeforeSave(cu, obj, id, next, isNew, errors, before);
  // Manufacturing rules (work orders, shop floor, unbuild, repairs, engineering changes): src/lib/manufacturing/rules.ts.
  const mfg = await import('@/lib/manufacturing/rules');
  if (mfg.MFG_RULES.has(obj.apiName)) await mfg.mfgBeforeSave(cu, obj, id, next, isNew, errors, before);
  // People rules (time off, attendance, contracts, skills, recruitment, timesheets…): src/lib/hr/rules.ts.
  const hr = await import('@/lib/hr/rules');
  if (hr.HR_RULES.has(obj.apiName)) await hr.hrBeforeSave(cu, obj, id, next, isNew, errors, before);
  // Fleet rules (trips, fuel, service schedules, tyres, workshop job cards): src/lib/fleet/rules.ts.
  const fleet = await import('@/lib/fleet/rules');
  if (fleet.FLEET_RULES.has(obj.apiName)) await fleet.fleetBeforeSave(cu, obj, id, next, isNew, errors);
  // Marketing rules (tracked links, survey links, sending addresses, subscribers): src/lib/marketing/rules.ts.
  const marketing = await import('@/lib/marketing/rules');
  if (marketing.MARKETING_RULES.has(obj.apiName)) await marketing.marketingBeforeSave(cu, obj, next, errors, before);
  // Service rules (tickets, tasks, timesheets, shifts, bookings): src/lib/service/rules.ts.
  const service = await import('@/lib/service/rules');
  if (service.SERVICE_RULES.has(obj.apiName)) await service.serviceBeforeSave(cu, obj, id, next, isNew, errors, before);
  if (obj.apiName === 'Quotation' && isNew) return quotationDefaults(cu, obj, next);
  if (obj.apiName !== 'Enquiry') return;
  if (obj.byApi.score) {
    const score = leadScore(next, id ? await engagementCount(cu.org.id, id) : 0);
    next.score = score;
    const rating = ratingFor(score);
    if (scoringOn(cu.org.settings) && obj.byApi.rating?.settings.values?.some((v) => v.value === rating)) next.rating = rating;
  }
  // Routing only replaces the default owner (whoever is creating it), never an owner picked on purpose.
  if (isNew && !assigned && next.ownerId === cu.user.id) {
    const assignee = await nextAssignee(cu, channel);
    if (assignee) next.ownerId = assignee;
  }
}

export async function afterSave(cu: CU, obj: ObjectDef, id: string, saved: Record<string, unknown>, isNew: boolean, quiet = false, before: Record<string, unknown> | null = null) {
  if ((obj.apiName === 'FollowUp' || obj.apiName === 'Meeting') && saved.relatedObject === 'Enquiry' && typeof saved.relatedId === 'string') {
    await rescoreEnquiry(cu.org.id, saved.relatedId, scoringOn(cu.org.settings));
  }
  if (FINANCE_RULES.has(obj.apiName)) await (await import('@/lib/finance/hooks')).financeAfterSave(cu, obj, id, saved);
  const sales = await import('@/lib/sales/rules');
  if (sales.SALES_RULES.has(obj.apiName)) await sales.salesAfterSave(cu, obj, id, saved, isNew, before);
  const inventory = await import('@/lib/inventory/rules');
  if (inventory.INVENTORY_RULES.has(obj.apiName)) await inventory.inventoryAfterSave(cu, obj, id, saved, isNew, before);
  const mfg = await import('@/lib/manufacturing/rules');
  if (mfg.MFG_RULES.has(obj.apiName)) await mfg.mfgAfterSave(cu, obj, id, saved, isNew, before);
  const hr = await import('@/lib/hr/rules');
  if (hr.HR_RULES.has(obj.apiName)) await hr.hrAfterSave(cu, obj, id, saved, isNew, before);
  const fleet = await import('@/lib/fleet/rules');
  if (fleet.FLEET_RULES.has(obj.apiName)) await fleet.fleetAfterSave(cu, obj, id, saved, isNew, before);
  const marketing = await import('@/lib/marketing/rules');
  if (marketing.MARKETING_RULES.has(obj.apiName)) await marketing.marketingAfterSave(cu, obj, id, saved, isNew);
  const service = await import('@/lib/service/rules');
  if (service.SERVICE_RULES.has(obj.apiName)) await service.serviceAfterSave(cu, obj, id, saved, isNew, before);
  if (before && !quiet) await sales.notifyFollowers(cu, obj, id, saved, before);
  // A person correcting a bill read from a document teaches the vendor's bill template.
  if (obj.apiName === 'VendorBill' && !isNew && !quiet && typeof saved.sourceDocument === 'string') {
    const { learnFromBill } = await import('@/lib/finance/capture/template');
    await attempt('[bill capture] learning', () => learnFromBill(cu, id, saved));
  }
  if (!quiet) await fireWebhooks(cu.org.id, obj, isNew ? 'created' : 'updated', id, { id, ...saved });
}

export async function afterDelete(cu: CU, obj: ObjectDef, id: string, values: Record<string, unknown>, quiet = false) {
  if ((obj.apiName === 'FollowUp' || obj.apiName === 'Meeting') && values.relatedObject === 'Enquiry' && typeof values.relatedId === 'string') {
    await rescoreEnquiry(cu.org.id, values.relatedId, scoringOn(cu.org.settings));
  }
  if (!quiet) await fireWebhooks(cu.org.id, obj, 'deleted', id, { id, ...values });
}
