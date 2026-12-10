/** Metadata reads shared by pages. Server-only. */
import { cache } from 'react';
import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { apps, objects } from '@/lib/db/schema';

export async function listApps(orgId: string) {
  const db = await getDb();
  return db.select().from(apps).where(eq(apps.orgId, orgId)).orderBy(asc(apps.sortOrder), asc(apps.label));
}

/** One app by api name. Cached per request. */
export const getApp = cache(async (orgId: string, apiName: string) => {
  const db = await getDb();
  const [app] = await db.select().from(apps).where(and(eq(apps.orgId, orgId), eq(apps.apiName, apiName))).limit(1);
  return app ?? null;
});

export async function listObjects(orgId: string) {
  const db = await getDb();
  return db.select().from(objects).where(eq(objects.orgId, orgId)).orderBy(asc(objects.label));
}
