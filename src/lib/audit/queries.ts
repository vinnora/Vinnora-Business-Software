/** Reading the audit trail for Settings → Audit Trail and its CSV download. Server-only. */
import { and, desc, eq, gte, ilike, lt, or, type SQL } from 'drizzle-orm';
import { hasSystemPermission, type CurrentUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { auditEvents } from '@/lib/db/schema';
import { AUDIT_CATEGORIES, type AuditCategory } from './log';

export type AuditRow = typeof auditEvents.$inferSelect;

export interface AuditFilter {
  category?: AuditCategory | null;
  /** Words in the summary, the person's name or email. */
  q?: string;
  actorId?: string | null;
  /** Events at or after this time. */
  since?: Date | null;
  /** Paging: events strictly before this time. */
  before?: Date | null;
}

export const isAuditCategory = (v: unknown): v is AuditCategory => AUDIT_CATEGORIES.includes(v as AuditCategory);

/** Who may read the trail: View Audit Trail, which administrators have. */
export const canViewAuditTrail = (cu: NonNullable<CurrentUser>) => hasSystemPermission(cu, 'viewAuditTrail');

function where(orgId: string, f: AuditFilter): SQL | undefined {
  const q = f.q?.trim();
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  return and(
    eq(auditEvents.orgId, orgId),
    f.category ? eq(auditEvents.category, f.category) : undefined,
    f.actorId ? eq(auditEvents.actorId, f.actorId) : undefined,
    f.since ? gte(auditEvents.createdAt, f.since) : undefined,
    f.before ? lt(auditEvents.createdAt, f.before) : undefined,
    like ? or(ilike(auditEvents.summary, like), ilike(auditEvents.actorName, like), ilike(auditEvents.actorEmail, like), ilike(auditEvents.supportBy, like)) : undefined,
  );
}

/** Newest first. One extra row is read to know whether there is an older page. */
export async function listAuditEvents(orgId: string, f: AuditFilter, limit = 50): Promise<{ rows: AuditRow[]; more: boolean }> {
  const db = await getDb();
  const rows = await db.select().from(auditEvents).where(where(orgId, f)).orderBy(desc(auditEvents.createdAt)).limit(limit + 1);
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}

/** The people who appear in the trail, for the person filter. */
export async function auditActors(orgId: string): Promise<{ id: string; name: string }[]> {
  const db = await getDb();
  const rows = await db
    .selectDistinct({ id: auditEvents.actorId, name: auditEvents.actorName })
    .from(auditEvents)
    .where(eq(auditEvents.orgId, orgId))
    .orderBy(auditEvents.actorName)
    .limit(500);
  const seen = new Set<string>();
  return rows.filter((r): r is { id: string; name: string } => Boolean(r.id) && !seen.has(r.id!) && Boolean(seen.add(r.id!)));
}

/** `details` as readable lines: "Email: a@x.com → b@x.com", "Fields: 3". */
export function detailLines(details: Record<string, unknown> | null): string[] {
  if (!details) return [];
  const show = (v: unknown): string => {
    if (v === null || v === undefined || v === '') return '(blank)';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (Array.isArray(v)) return v.length ? v.map(show).join(', ') : '(none)';
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  };
  const label = (k: string) => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').replace(/^./, (c) => c.toUpperCase());
  return Object.entries(details).map(([k, v]) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && 'from' in v && 'to' in v) {
      const c = v as { from: unknown; to: unknown };
      return `${label(k)}: ${show(c.from)} → ${show(c.to)}`;
    }
    return `${label(k)}: ${show(v)}`;
  });
}
