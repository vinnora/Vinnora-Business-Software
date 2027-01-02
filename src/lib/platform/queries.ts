/** Data for the subscriber console: every live workspace with its plan, people and usage. Server-only. */
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { selectionOf } from '@/lib/billing';
import { getDb } from '@/lib/db';
import { objects, orgs, profiles, records, users, userTwoStep, type Subscription } from '@/lib/db/schema';
import { usageOf } from '@/lib/ops/usage';
import { CONTACT_OBJECTS } from '@/lib/plan-limits';
import { planOf, quote, subscribedApps } from '@/lib/pricing';
import { isPaying, subscriberStatus } from './status';

const toDate = (v: Date | string | null | undefined) => (v ? new Date(v) : null);

/** What the workspace pays a month on its term, before GST (0 on the free plan). */
export function monthlyValue(sub: Subscription | null | undefined): number {
  if (!sub) return 0;
  return sub.pricePerMonth ?? quote(selectionOf(sub)).perMonth;
}

export type SubscriberRow = Awaited<ReturnType<typeof listSubscribers>>[number];

/** Every live workspace (sandboxes are counted on their live workspace), newest first. */
export async function listSubscribers() {
  const db = await getDb();
  const [orgRows, userRows, sandboxRows] = await Promise.all([
    db
      .select({ id: orgs.id, name: orgs.name, legalName: orgs.legalName, gstin: orgs.gstin, city: orgs.city, industry: orgs.industry, subscription: orgs.subscription, platform: orgs.platform, createdAt: orgs.createdAt })
      .from(orgs)
      .where(isNull(orgs.parentOrgId))
      .orderBy(desc(orgs.createdAt)),
    db
      .select({ orgId: users.orgId, total: sql<number>`count(*)::int`, active: sql<number>`(count(*) filter (where ${users.isActive}))::int`, lastLoginAt: sql<Date | string | null>`max(${users.lastLoginAt})` })
      .from(users)
      .groupBy(users.orgId),
    db
      .select({ parentOrgId: orgs.parentOrgId, n: sql<number>`count(*)::int` })
      .from(orgs)
      .where(sql`${orgs.parentOrgId} is not null`)
      .groupBy(orgs.parentOrgId),
  ]);
  const people = new Map(userRows.map((u) => [u.orgId, u]));
  const sandboxes = new Map(sandboxRows.map((s) => [s.parentOrgId, s.n]));
  const now = Date.now();
  return orgRows.map((o) => {
    const u = people.get(o.id);
    const status = subscriberStatus(o.subscription, o.platform, now);
    return {
      ...o,
      status,
      plan: planOf(o.subscription),
      apps: subscribedApps(o.subscription),
      paidUntil: toDate(o.subscription?.paidUntil),
      monthly: isPaying(status) ? monthlyValue(o.subscription) : 0,
      users: u?.total ?? 0,
      activeUsers: u?.active ?? 0,
      lastLoginAt: toDate(u?.lastLoginAt),
      sandboxes: sandboxes.get(o.id) ?? 0,
    };
  });
}

/** One live workspace with its people and how much it holds, or null. */
export async function getSubscriber(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const db = await getDb();
  const [org] = await db.select().from(orgs).where(and(eq(orgs.id, id), isNull(orgs.parentOrgId))).limit(1);
  if (!org) return null;
  const [people, sandboxRows, [all], [contacts], sending] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, email: users.email, title: users.title, phone: users.phone, isActive: users.isActive, lastLoginAt: users.lastLoginAt, createdAt: users.createdAt, profile: profiles.name, twoStep: isNotNull(userTwoStep.userId).mapWith(Boolean) })
      .from(users)
      .leftJoin(userTwoStep, eq(userTwoStep.userId, users.id))
      .leftJoin(profiles, eq(profiles.id, users.profileId))
      .where(eq(users.orgId, id))
      .orderBy(asc(users.name)),
    db.select({ id: orgs.id, name: orgs.sandboxName, createdAt: orgs.createdAt }).from(orgs).where(eq(orgs.parentOrgId, id)).orderBy(asc(orgs.createdAt)),
    db.select({ n: sql<number>`count(*)::int` }).from(records).where(and(eq(records.orgId, id), eq(records.isDeleted, false))),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(records)
      .innerJoin(objects, eq(objects.id, records.objectId))
      .where(and(eq(records.orgId, id), eq(records.isDeleted, false), inArray(objects.apiName, CONTACT_OBJECTS))),
    usageOf(org),
  ]);
  const status = subscriberStatus(org.subscription, org.platform);
  return {
    org,
    status,
    plan: planOf(org.subscription),
    apps: subscribedApps(org.subscription),
    monthly: monthlyValue(org.subscription),
    people,
    sandboxes: sandboxRows,
    usage: { records: all?.n ?? 0, contacts: contacts?.n ?? 0, activeUsers: people.filter((p) => p.isActive).length },
    sending,
  };
}
