/**
 * Lead scoring: every enquiry gets a score from 0 to 100, worked out from four things a sales
 * manager would look at. Fixed rules, so there is nothing to configure beyond switching the
 * automatic rating on or off.
 *
 *   Contact details  up to 30  (mobile 10, email 10, company 5, designation 5)
 *   Source           up to 20  (referral / partner 20; website, WhatsApp, walk-in 15; portals and trade shows 10; others 5)
 *   Expected value   up to 20  (₹10 lakh+ 20, ₹2 lakh+ 15, ₹50,000+ 10, any 5)
 *   Engagement       up to 30  (10 per completed follow-up or meeting, up to 20; Contacted 5, Qualified 10)
 *
 * Rating: Hot at 70+, Warm at 40+, otherwise Cold.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { objects, records } from '@/lib/db/schema';

/** Fields the system maintains: shown read-only on forms, and anything submitted for them is ignored. */
export const MANAGED_FIELDS: Record<string, string[]> = { Enquiry: ['score'] };

export const isManagedField = (objectApi: string, field: string) => MANAGED_FIELDS[objectApi]?.includes(field) ?? false;

const SOURCE_POINTS: Record<string, number> = {
  Referral: 20,
  Partner: 20,
  Website: 15,
  WhatsApp: 15,
  'Walk-in': 15,
  IndiaMART: 10,
  JustDial: 10,
  TradeIndia: 10,
  'Trade Show': 10,
  Campaign: 10,
};

const filled = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== '';

export function leadScore(v: Record<string, unknown>, engagements: number): number {
  let score = 0;
  if (filled(v.mobile)) score += 10;
  if (filled(v.email)) score += 10;
  if (filled(v.company)) score += 5;
  if (filled(v.designation)) score += 5;

  if (filled(v.source)) score += SOURCE_POINTS[String(v.source)] ?? 5;

  const value = Number(v.expectedValue) || 0;
  if (value >= 10_00_000) score += 20;
  else if (value >= 2_00_000) score += 15;
  else if (value >= 50_000) score += 10;
  else if (value > 0) score += 5;

  score += Math.min(20, engagements * 10);
  if (v.status === 'Qualified' || v.status === 'Converted') score += 10;
  else if (v.status === 'Contacted') score += 5;

  return Math.max(0, Math.min(100, score));
}

export const ratingFor = (score: number) => (score >= 70 ? 'Hot' : score >= 40 ? 'Warm' : 'Cold');

/** Completed follow-ups and past meetings linked to the record. */
export async function engagementCount(orgId: string, recordId: string): Promise<number> {
  const db = await getDb();
  const objs = await db
    .select({ id: objects.id, api: objects.apiName })
    .from(objects)
    .where(and(eq(objects.orgId, orgId), inArray(objects.apiName, ['FollowUp', 'Meeting'])));
  if (!objs.length) return 0;
  const fu = objs.find((o) => o.api === 'FollowUp')?.id ?? null;
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(records)
    .where(
      and(
        eq(records.orgId, orgId),
        eq(records.isDeleted, false),
        inArray(
          records.objectId,
          objs.map((o) => o.id),
        ),
        sql`${records.data}->>'relatedId' = ${recordId}`,
        // Follow-ups count once completed; meetings once they have started.
        sql`(case when ${records.objectId} = ${fu} then ${records.data}->>'status' = 'Completed' else (${records.data}->>'startAt')::timestamptz <= now() end)`,
      ),
    );
  return Number(n) || 0;
}

/** Score (and, when scoring is on, rate) an enquiry again after its follow-ups change. */
export async function rescoreEnquiry(orgId: string, enquiryId: string, autoRate: boolean) {
  const db = await getDb();
  const [row] = await db
    .select({ id: records.id, data: records.data })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(records.id, enquiryId), eq(records.orgId, orgId), eq(objects.apiName, 'Enquiry'), eq(records.isDeleted, false)))
    .limit(1);
  if (!row) return;
  const score = leadScore(row.data, await engagementCount(orgId, enquiryId));
  const patch: Record<string, unknown> = { score };
  if (autoRate) patch.rating = ratingFor(score);
  if (row.data.score === score && (!autoRate || row.data.rating === patch.rating)) return;
  await db
    .update(records)
    .set({ data: sql`${records.data} || ${JSON.stringify(patch)}::jsonb` })
    .where(eq(records.id, row.id));
}
