/**
 * The founding-customer offer: open until Vinnora's staff close it from the subscriber console (when
 * Vinnora reaches its financial target). Workspaces that sign up while it is open get 30% off their
 * first paid year. The switch lives on Vinnora's own workspace. Server-only.
 */
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { orgs } from '@/lib/db/schema';
import { vinnoraOrgId } from './access';

export async function foundingOfferState(): Promise<{ open: true } | { open: false; at: string; by: string }> {
  const own = vinnoraOrgId();
  if (!own) return { open: true };
  const db = await getDb();
  const [row] = await db.select({ platform: orgs.platform }).from(orgs).where(eq(orgs.id, own)).limit(1);
  const closed = row?.platform?.foundingOfferClosed;
  return closed ? { open: false, ...closed } : { open: true };
}

export const foundingOfferOpen = async () => (await foundingOfferState()).open;
