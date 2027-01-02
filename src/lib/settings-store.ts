/**
 * Changing a workspace's settings. They are one JSON value, so whoever changes a part of it must hold
 * the row while doing so: two pages saved at once, or a page and a job, would otherwise undo each other.
 * Server-only.
 */
import { eq } from 'drizzle-orm';
import { getDb, inTransaction } from '@/lib/db';
import { orgs, type OrgSettings } from '@/lib/db/schema';

/** Returns the settings before and after. `change` gets them as they are now. */
export function changeSettings(orgId: string, change: (s: OrgSettings) => OrgSettings): Promise<{ before: OrgSettings; after: OrgSettings }> {
  return inTransaction(async () => {
    const db = await getDb();
    const [row] = await db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, orgId)).for('update').limit(1);
    const before = row?.settings ?? {};
    const after = change(before);
    await db.update(orgs).set({ settings: after }).where(eq(orgs.id, orgId));
    return { before, after };
  });
}
