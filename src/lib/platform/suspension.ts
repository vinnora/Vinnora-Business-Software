/** Whether Vinnora has suspended a workspace. A sandbox follows its live workspace. Server-only. */
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { orgs, type PlatformState } from '@/lib/db/schema';
import { CONTACT_EMAIL } from '@/lib/pricing';

export const SUSPENDED_MESSAGE = `This workspace has been suspended. Please write to ${CONTACT_EMAIL}.`;

export async function workspaceSuspended(org: { platform: PlatformState | null; parentOrgId: string | null }): Promise<boolean> {
  if (org.platform?.suspended) return true;
  if (!org.parentOrgId) return false;
  const db = await getDb();
  const [live] = await db.select({ platform: orgs.platform }).from(orgs).where(eq(orgs.id, org.parentOrgId)).limit(1);
  return Boolean(live?.platform?.suspended);
}
