/**
 * Private one-time links for people without a login. The token is random and only its hash is kept, so
 * a copy of the database doesn't give anyone a working link. Server-only.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { publicLinks } from '@/lib/db/schema';

export type LinkPurpose = 'welcome';
const DAYS: Record<LinkPurpose, number> = { welcome: 7 };

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const open = (purpose: LinkPurpose) => and(eq(publicLinks.purpose, purpose), isNull(publicLinks.usedAt), isNull(publicLinks.revokedAt), gt(publicLinks.expiresAt, new Date()));

/** A new link for a record. Earlier unused links for the same purpose stop working. */
export async function createPublicLink(orgId: string, purpose: LinkPurpose, recordId: string, by: string | null): Promise<string> {
  await revokePublicLinks(orgId, purpose, recordId);
  const token = randomBytes(32).toString('base64url');
  const db = await getDb();
  await db.insert(publicLinks).values({ orgId, purpose, recordId, tokenHash: hash(token), expiresAt: new Date(Date.now() + DAYS[purpose] * 86_400_000), createdById: by });
  return token;
}

/** The record behind a link that still works, or null. */
export async function openPublicLink(purpose: LinkPurpose, token: string): Promise<{ id: string; orgId: string; recordId: string } | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const db = await getDb();
  const [row] = await db.select({ id: publicLinks.id, orgId: publicLinks.orgId, recordId: publicLinks.recordId }).from(publicLinks).where(and(eq(publicLinks.tokenHash, hash(token)), open(purpose))).limit(1);
  return row ?? null;
}

/** Marks a link used. False when it was used, revoked or expired in the meantime, so only one submission wins. */
export async function claimPublicLink(purpose: LinkPurpose, linkId: string): Promise<boolean> {
  const db = await getDb();
  return (await db.update(publicLinks).set({ usedAt: new Date() }).where(and(eq(publicLinks.id, linkId), open(purpose))).returning({ id: publicLinks.id })).length === 1;
}

/** Opens a claimed link again, when what was submitted could not be saved. */
export async function releasePublicLink(linkId: string) {
  const db = await getDb();
  await db.update(publicLinks).set({ usedAt: null }).where(eq(publicLinks.id, linkId));
}

/** Stops every unused link of a record. Returns how many were stopped. */
export async function revokePublicLinks(orgId: string, purpose: LinkPurpose, recordId: string): Promise<number> {
  const db = await getDb();
  return (await db.update(publicLinks).set({ revokedAt: new Date() }).where(and(eq(publicLinks.orgId, orgId), eq(publicLinks.recordId, recordId), open(purpose))).returning({ id: publicLinks.id })).length;
}
