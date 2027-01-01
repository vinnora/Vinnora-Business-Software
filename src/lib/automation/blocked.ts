/**
 * Addresses we no longer email: mail to them came back for good, or the person marked our mail as spam.
 * Sending on would spoil delivery for everyone, as all workspaces share one sending address. Server-only.
 */
import { eq, inArray } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { emailBlocks } from '@/lib/db/schema';

export type BlockReason = 'bounced' | 'complained';

/** "Asha <asha@x.in>" or "asha@x.in" → asha@x.in */
const plain = (a: string) => (/<([^>]+)>/.exec(a)?.[1] ?? a).trim().toLowerCase();

export async function blockAddress(address: string, reason: BlockReason, detail = '') {
  const email = plain(address);
  if (!email.includes('@')) return;
  const db = await getDb();
  await db.insert(emailBlocks).values({ email, reason, detail: detail.slice(0, 250) }).onConflictDoUpdate({ target: emailBlocks.email, set: { reason, detail: detail.slice(0, 250), createdAt: new Date() } });
}

export async function unblockAddress(email: string) {
  const db = await getDb();
  await db.delete(emailBlocks).where(eq(emailBlocks.email, plain(email)));
}

/** Which of these addresses not to email. `account`: a password reset still goes to someone who once marked our mail as spam. */
export async function blockedAmong(addresses: string[], o: { account?: boolean } = {}): Promise<Set<string>> {
  if (!addresses.length) return new Set();
  const db = await getDb();
  const rows = await db.select().from(emailBlocks).where(inArray(emailBlocks.email, addresses.map(plain)));
  const blocked = new Set(rows.filter((r) => !(o.account && r.reason === 'complained')).map((r) => r.email));
  return new Set(addresses.filter((a) => blocked.has(plain(a))));
}

export const blockedNote = (to: string[]) => `Not sent: email to ${to.join(', ')} came back before, or was marked as spam. Check the address, or ask Vinnora support to allow it again.`;
