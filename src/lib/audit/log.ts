/**
 * Writing to the audit trail (audit_events). Call `audit()` after a change has been saved. A failed
 * write is logged on the server and never undoes or blocks the change itself. Server-only.
 */
import { headers } from 'next/headers';
import { clientIp } from '@/lib/auth/sharing';
import { getDb, inTransaction } from '@/lib/db';
import { auditEvents } from '@/lib/db/schema';
import { reportError } from '@/lib/ops/report';

export const AUDIT_CATEGORIES = ['settings', 'users', 'security', 'sign-in', 'data', 'billing', 'support', 'platform'] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<AuditCategory, string> = {
  settings: 'Settings',
  users: 'Users',
  security: 'Security',
  'sign-in': 'Sign-in',
  data: 'Data',
  billing: 'Plan & billing',
  support: 'Support access',
  platform: 'Vinnora staff',
};

export interface AuditEntry {
  category: AuditCategory;
  /** e.g. field.created, user.deactivated. */
  action: string;
  /** One readable line, written as what happened: "Created field GST Number on Accounts". */
  summary: string;
  href?: string | null;
  details?: Record<string, unknown>;
}

/** Who did it. Pass the signed-in user (`cu`), or name someone directly (sign-in, Vinnora staff). */
export interface AuditActor {
  orgId: string;
  userId?: string | null;
  name: string;
  email?: string | null;
  /** A Vinnora staff member working as this user during a support session. */
  supportBy?: string | null;
}

type HasUser = { user: { id: string; name: string; email: string }; org: { id: string }; support?: { by: string } | null };

export const actorOf = (cu: HasUser): AuditActor => ({ orgId: cu.org.id, userId: cu.user.id, name: cu.user.name, email: cu.user.email, supportBy: cu.support?.by ?? null });

async function requestIp(): Promise<string | null> {
  try {
    return clientIp(await headers());
  } catch {
    return null; // Outside a request (cron, background work).
  }
}

const MAX_SUMMARY = 300;

export async function audit(who: HasUser | AuditActor, entry: AuditEntry): Promise<void> {
  const actor = 'user' in who ? actorOf(who) : who;
  try {
    const ip = await requestIp();
    await inTransaction(async () => (await getDb()).insert(auditEvents).values({
      orgId: actor.orgId,
      category: entry.category,
      action: entry.action,
      summary: entry.summary.slice(0, MAX_SUMMARY),
      href: entry.href ?? null,
      details: entry.details ?? null,
      actorId: actor.userId ?? null,
      actorName: actor.name,
      actorEmail: actor.email ?? null,
      supportBy: actor.supportBy ?? null,
      ip,
    }));
  } catch (e) {
    reportError('audit trail', e, `could not record ${entry.action}`);
  }
}

/** Before → after for the keys that changed, for `details`. Values are kept short. */
export function changes(before: Record<string, unknown>, after: Record<string, unknown>, keys = Object.keys(after)): Record<string, { from: unknown; to: unknown }> | undefined {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  const short = (v: unknown) => (typeof v === 'string' && v.length > 200 ? `${v.slice(0, 200)}…` : v);
  for (const k of keys) {
    if (JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)) out[k] = { from: short(before[k] ?? null), to: short(after[k] ?? null) };
  }
  return Object.keys(out).length ? out : undefined;
}
