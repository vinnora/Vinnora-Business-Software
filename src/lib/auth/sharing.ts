/**
 * Record-level access beyond ownership, worked out once per request for the signed-in user:
 *
 * - Role hierarchy: the records of users in the roles below yours, as if you owned them.
 * - Sharing rules: records of an object owned by one role (and below) opened to another role (and below).
 * - Manual shares: single records shared with you from the record page.
 *
 * Organisation-wide defaults (Private / Public Read Only / Public Read/Write) and profile permissions
 * are applied on top of this in src/lib/data/access.ts. Server-only.
 */
import { and, eq } from 'drizzle-orm';
import type { getDb } from '@/lib/db';
import { recordShares, roles, sharingRules, users, type SecurityPolicy } from '@/lib/db/schema';

export type ShareLevel = 'read' | 'edit';

export interface SharingContext {
  /** Users whose records you reach through the role hierarchy (read and edit). */
  below: Set<string>;
  /** Per object api name: owner user id → access opened to you by sharing rules. */
  ruleOwners: Record<string, Map<string, ShareLevel>>;
  /** Record id → access shared with you by hand. */
  manual: Map<string, ShareLevel>;
}

export const EMPTY_SHARING: SharingContext = { below: new Set(), ruleOwners: {}, manual: new Map() };

const better = (a: ShareLevel | undefined, b: ShareLevel): ShareLevel => (a === 'edit' || b === 'edit' ? 'edit' : 'read');

/** Role ids below a role (not including it). */
export function rolesBelow(all: { id: string; parentRoleId: string | null }[], roleId: string): Set<string> {
  const out = new Set<string>();
  let level = [roleId];
  while (level.length) {
    const next = all.filter((r) => r.parentRoleId && level.includes(r.parentRoleId) && !out.has(r.id) && r.id !== roleId).map((r) => r.id);
    next.forEach((id) => out.add(id));
    level = next;
  }
  return out;
}

export async function loadSharing(db: Awaited<ReturnType<typeof getDb>>, orgId: string, userId: string, roleId: string | null, policy: SecurityPolicy | undefined): Promise<SharingContext> {
  const [roleRows, rules, shares] = await Promise.all([
    db.select({ id: roles.id, parentRoleId: roles.parentRoleId }).from(roles).where(eq(roles.orgId, orgId)),
    db.select().from(sharingRules).where(and(eq(sharingRules.orgId, orgId), eq(sharingRules.isActive, true))),
    db.select({ recordId: recordShares.recordId, access: recordShares.access }).from(recordShares).where(and(eq(recordShares.orgId, orgId), eq(recordShares.userId, userId))),
  ]);
  const manual = new Map<string, ShareLevel>();
  for (const s of shares) manual.set(s.recordId, better(manual.get(s.recordId), s.access === 'edit' ? 'edit' : 'read'));
  if (!roleId || !roleRows.length) return { below: new Set(), ruleOwners: {}, manual };

  const userRows = await db.select({ id: users.id, roleId: users.roleId }).from(users).where(eq(users.orgId, orgId));
  const usersIn = (roleIds: Set<string>) => userRows.filter((u) => u.roleId && roleIds.has(u.roleId)).map((u) => u.id);
  const withBelow = (id: string) => new Set([id, ...rolesBelow(roleRows, id)]);

  const below = policy?.hierarchyAccess === false ? new Set<string>() : new Set(usersIn(rolesBelow(roleRows, roleId)));
  below.delete(userId);

  const ruleOwners: Record<string, Map<string, ShareLevel>> = {};
  for (const r of rules) {
    if (!withBelow(r.shareWithRoleId).has(roleId)) continue;
    const m = (ruleOwners[r.objectApiName] ||= new Map());
    for (const owner of usersIn(withBelow(r.ownerRoleId))) if (owner !== userId) m.set(owner, better(m.get(owner), r.access === 'edit' ? 'edit' : 'read'));
  }
  return { below, ruleOwners, manual };
}

/* ------------------------------------------------------------------ */
/* Sign-in policy                                                      */
/* ------------------------------------------------------------------ */

export const DEFAULT_SESSION_HOURS = 168;
export const DEFAULT_PASSWORD_MIN = 8;

/** Why a password does not meet the workspace policy, or null when it does. */
export function passwordProblem(password: string, policy: SecurityPolicy | undefined): string | null {
  const min = policy?.passwordMinLength ?? DEFAULT_PASSWORD_MIN;
  if (password.length < min) return `Use at least ${min} characters for the password`;
  if (password.length > 128) return 'The password is too long';
  if (policy?.passwordNeedsMix && !(/[A-Za-z]/.test(password) && /[0-9]/.test(password))) return 'The password must contain both letters and numbers';
  return null;
}

/** IPv4 address to a number; null when not IPv4. */
function ip4(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

/** Whether an entry is a valid IPv4 address, IPv4 range (a.b.c.d/n) or IPv6 address. */
export function validIpEntry(entry: string): boolean {
  const [addr, bits] = entry.trim().split('/');
  if (ip4(addr) !== null) return bits === undefined || (/^\d+$/.test(bits) && Number(bits) <= 32);
  return bits === undefined && /^[0-9a-f:]+$/i.test(addr) && addr.includes(':');
}

/** Whether an IP is allowed by the list. An empty list allows any address; loopback is always allowed. */
export function ipAllowed(ip: string | null, list: string[] | undefined): boolean {
  if (!list?.length || !ip) return true;
  const clean = ip.replace(/^::ffff:/, '');
  if (clean === '127.0.0.1' || clean === '::1') return true;
  const n = ip4(clean);
  return list.some((entry) => {
    const [addr, bits] = entry.trim().split('/');
    if (n === null || ip4(addr) === null) return addr.toLowerCase() === clean.toLowerCase();
    const b = bits === undefined ? 32 : Number(bits);
    const mask = b === 0 ? 0 : (~0 << (32 - b)) >>> 0;
    return ((n & mask) >>> 0) === ((ip4(addr)! & mask) >>> 0);
  });
}

/** The client's IP from the proxy headers (first X-Forwarded-For entry), if known. */
export function clientIp(h: Headers): string | null {
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip')?.trim() || null;
}
