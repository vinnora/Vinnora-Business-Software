/**
 * Helpers for finance work done by Vinnora itself (daily jobs, postings, reconciliation): a user to
 * act as, raw reads by object, and updates to system-maintained fields that skip the save rules.
 * Server-only.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import { userContext, type CurrentUser } from '@/lib/auth/current';
import { getDb, inTransaction } from '@/lib/db';
import { objects, orgs, profiles, records, users, type FinanceSettings } from '@/lib/db/schema';

import { istDay } from '@/lib/india';

export type CU = NonNullable<CurrentUser>;

/** Today in India, where the books are kept; given a date at midnight UTC (day arithmetic), that day. */
export const isoDay = (d?: Date) => (d ? d.toISOString().slice(0, 10) : istDay());
export const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
export const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
export const round2 = (n: number) => Math.round(n * 100) / 100;

/** A document in another currency: its amounts are not rupees. */
export const isForeign = (v: Record<string, unknown>) => num(v.exchangeRate) > 0 && num(v.exchangeRate) !== 1;

/** The code of a document's own currency. */
export async function currencyOf(orgId: string, v: Record<string, unknown>): Promise<string> {
  const c = await rawRecord(orgId, 'Currency', v.currency);
  return str(c?.data.code).toUpperCase() || 'INR';
}

/** The workspace's first active administrator, to act as for scheduled work. */
export async function adminContext(orgId: string): Promise<CU | null> {
  const db = await getDb();
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(profiles, eq(profiles.id, users.profileId))
    .where(and(eq(users.orgId, orgId), eq(users.isActive, true), eq(profiles.name, 'Administrator')))
    .orderBy(asc(users.createdAt))
    .limit(1);
  return rows[0] ? await userContext(rows[0].id, orgId) : null;
}

export interface RawRecord {
  id: string;
  name: string;
  ownerId: string | null;
  data: Record<string, unknown>;
}

/** Records of an object, filtered on their stored data (not formulas). No sharing checks. */
export async function rawRecords(orgId: string, objectApi: string, where?: ReturnType<typeof sql>, limit = 5000): Promise<RawRecord[]> {
  const db = await getDb();
  return db
    .select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    // The caller's condition is bracketed: an "a or b" in it must not escape the workspace and object.
    .where(and(eq(records.orgId, orgId), eq(objects.apiName, objectApi), eq(records.isDeleted, false), where ? sql`(${where})` : undefined))
    .limit(limit);
}

export async function rawRecord(orgId: string, objectApi: string, id: unknown): Promise<RawRecord | null> {
  if (!isId(id)) return null;
  const rows = await rawRecords(orgId, objectApi, sql`${records.id} = ${id}`, 1);
  return rows[0] ?? null;
}

/** Sets system-maintained fields (links filled in, dates of reminders…) without running save rules. */
export async function patchData(orgId: string, id: string, patch: Record<string, unknown>) {
  const db = await getDb();
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  const drop = Object.keys(clean).filter((k) => clean[k] === null);
  const set = Object.fromEntries(Object.entries(clean).filter(([, v]) => v !== null));
  let expr = sql`${records.data} || ${JSON.stringify(set)}::jsonb`;
  for (const k of drop) expr = sql`(${expr}) - ${k}`;
  await db.update(records).set({ data: expr, updatedAt: new Date() }).where(and(eq(records.id, id), eq(records.orgId, orgId)));
}

/** Merges into the workspace's finance settings as they are now. */
export async function patchFinance(orgId: string, patch: Partial<FinanceSettings>) {
  await inTransaction(async () => {
    const db = await getDb();
    const [row] = await db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, orgId)).for('update').limit(1);
    const s = row?.settings ?? {};
    await db
      .update(orgs)
      .set({ settings: { ...s, finance: { ...(s.finance ?? {}), ...patch } } })
      .where(eq(orgs.id, orgId));
  });
}
