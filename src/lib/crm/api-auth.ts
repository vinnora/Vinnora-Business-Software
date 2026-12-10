/** REST API authentication: `Authorization: Bearer vnr_…`. Requests run as the key's user. */
import { createHash } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { billingLocked, userContext } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { apiKeys } from '@/lib/db/schema';

export const hashApiKey = (key: string) => createHash('sha256').update(key).digest('hex');

export async function apiUser(req: Request) {
  const m = /^Bearer\s+(vnr_[A-Za-z0-9_-]{20,})$/.exec(req.headers.get('authorization') || '');
  if (!m) return null;
  const db = await getDb();
  const [key] = await db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, hashApiKey(m[1])), isNull(apiKeys.revokedAt)))
    .limit(1);
  if (!key) return null;
  const cu = await userContext(key.userId, key.orgId);
  // Locked until the plan is paid.
  if (!cu || billingLocked(cu)) return null;
  // At most one write a minute per key.
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, key.id));
  return cu;
}
