/**
 * Records behind pages opened without signing in (offer, interview booking, 360° feedback, signing,
 * welcome forms, kiosk, careers page): the workspace they belong to and an administrator to act as.
 * Server-only.
 */
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { objects, orgs, records } from '@/lib/db/schema';
import { adminContext, rawRecord, type CU, type RawRecord } from '@/lib/finance/system';
import { openHrToken } from './common';

export async function adminForRecord(object: string, id: string): Promise<{ cu: CU; record: RawRecord } | null> {
  const db = await getDb();
  const [row] = await db
    .select({ orgId: records.orgId })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(records.id, id), eq(records.isDeleted, false), eq(objects.apiName, object)))
    .limit(1);
  if (!row) return null;
  const cu = await adminContext(row.orgId);
  const record = cu ? await rawRecord(row.orgId, object, id) : null;
  return cu && record ? { cu, record } : null;
}

/** The workspace behind an org-wide link (careers page, kiosk), when that page is switched on. */
export async function orgForToken(kind: 'careers' | 'kiosk', token: string): Promise<CU | null> {
  const orgId = openHrToken(kind, token);
  if (!orgId) return null;
  const db = await getDb();
  const [o] = await db.select({ id: orgs.id }).from(orgs).where(eq(orgs.id, orgId)).limit(1);
  if (!o) return null;
  const cu = await adminContext(orgId);
  if (!cu) return null;
  const s = cu.org.settings?.hr;
  return (kind === 'careers' ? s?.careers : s?.kiosk) ? cu : null;
}
