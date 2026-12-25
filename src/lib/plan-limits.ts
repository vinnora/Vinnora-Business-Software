/**
 * Plan limits: how much of its plan a workspace has used, and the check that stops a save going
 * over. Server-only; the limits themselves live in src/lib/pricing.ts.
 *
 * - Customers and contacts count together, and only those not in the recycle bin.
 * - Quotations count per calendar month in the workspace's time zone, deleted ones included, so
 *   deleting a quotation doesn't give the month's allowance back.
 * - Sample data never counts, so trying the app out doesn't use up the free plan.
 */

import { and, eq, gte, inArray, notInArray, sql } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { objects, records, users } from '@/lib/db/schema';
import { FREE_LIMITS, planOf, type Plan } from '@/lib/pricing';

type CU = NonNullable<CurrentUser>;

export const CONTACT_OBJECTS = ['Customer', 'Contact'];
export const QUOTE_OBJECT = 'Quotation';

export interface PlanUsage {
  plan: Plan;
  users: number;
  contacts: number;
  quotesThisMonth: number;
}

function notSample(cu: CU) {
  const ids = cu.org.settings?.sampleData?.ids ?? [];
  return ids.length ? notInArray(records.id, ids) : undefined;
}

async function countContacts(cu: CU): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(records.orgId, cu.org.id), inArray(objects.apiName, CONTACT_OBJECTS), eq(records.isDeleted, false), notSample(cu)));
  return row?.n ?? 0;
}

async function countQuotesThisMonth(cu: CU): Promise<number> {
  const db = await getDb();
  const tz = cu.org.timezone || 'Asia/Kolkata';
  const monthStart = sql`(date_trunc('month', now() at time zone ${tz}) at time zone ${tz})`;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(records.orgId, cu.org.id), eq(objects.apiName, QUOTE_OBJECT), gte(records.createdAt, monthStart), notSample(cu)));
  return row?.n ?? 0;
}

async function countUsers(cu: CU): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.orgId, cu.org.id), eq(users.isActive, true)));
  return row?.n ?? 0;
}

export async function planUsage(cu: CU): Promise<PlanUsage> {
  const [u, c, q] = await Promise.all([countUsers(cu), countContacts(cu), countQuotesThisMonth(cu)]);
  return { plan: planOf(cu.org.subscription), users: u, contacts: c, quotesThisMonth: q };
}

/**
 * The reason a new record of this object would go over the plan, or null when it fits.
 * Only creating counts: editing a record that's already there is always allowed.
 */
export async function planLimitReason(cu: CU, apiName: string): Promise<string | null> {
  const plan = planOf(cu.org.subscription);
  const { contacts, quotesPerMonth } = plan.limits;
  if (contacts !== null && CONTACT_OBJECTS.includes(apiName) && (await countContacts(cu)) >= contacts) {
    return `The ${plan.name} plan includes up to ${contacts} customers and contacts, and you have reached that. Upgrade to add more, or delete ones you no longer need.`;
  }
  if (quotesPerMonth !== null && apiName === QUOTE_OBJECT && (await countQuotesThisMonth(cu)) >= quotesPerMonth) {
    return `The ${plan.name} plan includes ${quotesPerMonth} quotations a month, and you have used them all. Upgrade for unlimited quotations, or wait until next month.`;
  }
  return null;
}

/** The reason one more active user would go over the logins the plan pays for, or null when it fits. Sandboxes follow no limit. */
export async function userLimitReason(cu: CU): Promise<string | null> {
  if (cu.org.parentOrgId) return null;
  const plan = planOf(cu.org.subscription);
  const limit = plan.limits.users;
  if (limit === null || (await countUsers(cu)) < limit) return null;
  return plan.key === 'starter' || plan.limits === FREE_LIMITS
    ? `The free plan is for up to ${limit} users. Choose a paid plan on the Plan page to add more.`
    : `Your plan pays for ${limit} login${limit === 1 ? '' : 's'}, and all are in use. Add logins on the Plan page, or deactivate a user first.`;
}
