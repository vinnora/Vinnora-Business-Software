/**
 * Duplicate rules: find existing records that match a record being saved, and scan an object for
 * groups of duplicates. The SQL and JavaScript normalisers must give the same keys. Server-only.
 */
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { duplicateRules, records, type DuplicateMatch } from '@/lib/db/schema';
import type { ObjectDef } from '@/lib/metadata/describe';
import { recordAccess } from './access';

type CU = NonNullable<CurrentUser>;

export interface DuplicateMatchResult {
  id: string;
  name: string;
  /** Rule that matched. */
  rule: string;
  /** False when the user can't open the matching record (its name is hidden). */
  canView: boolean;
}

/** Words ignored by fuzzy matching ("Shree Traders Pvt. Ltd." = "shree traders"). */
const NOISE = ['p', 'pvt', 'private', 'ltd', 'limited', 'llp', 'inc', 'co', 'company', 'corp', 'corporation', 'the', 'and', 'ms', 'mr', 'mrs', 'dr'];
const NOISE_JS = new RegExp(`\\b(${NOISE.join('|')})\\b`, 'g');
const NOISE_SQL = `\\m(${NOISE.join('|')})\\M`;

/** Normalised key of one value for a match method; '' means "can't match" (blank or too short). */
export function matchKey(method: DuplicateMatch['method'], v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  switch (method) {
    case 'phone': {
      const d = s.replace(/\D/g, '');
      return d.length >= 7 ? d.slice(-10) : '';
    }
    case 'fuzzy':
      // "M/s. Shree-Traders Pvt. Ltd." → "shreetraders". Keep in step with keySql().
      return s.toLowerCase().replace(/\bm\/s\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').replace(NOISE_JS, '').replace(/[^a-z0-9]/g, '');
    default:
      return s.trim().toLowerCase();
  }
}

function columnSql(field: string): SQL {
  if (field === 'name') return sql`${records.name}`;
  if (field === 'ownerId') return sql`${records.ownerId}::text`;
  return sql`${records.data}->>${field}`;
}

function keySql(method: DuplicateMatch['method'], col: SQL): SQL {
  switch (method) {
    case 'phone':
      return sql`right(regexp_replace(coalesce(${col}, ''), ${'\\D'}, '', 'g'), 10)`;
    case 'fuzzy':
      return sql`regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(${col}, '')), ${'\\mm/s\\M'}, ' ', 'g'), '[^a-z0-9]+', ' ', 'g'), ${NOISE_SQL}, '', 'g'), '[^a-z0-9]', '', 'g')`;
    default:
      return sql`lower(trim(coalesce(${col}, '')))`;
  }
}

export async function activeDuplicateRules(objectId: string) {
  const db = await getDb();
  return db
    .select()
    .from(duplicateRules)
    .where(and(eq(duplicateRules.objectId, objectId), eq(duplicateRules.isActive, true)))
    .orderBy(asc(duplicateRules.name));
}

/**
 * Records matching `values` under the object's active rules. On edits, a rule is checked only when
 * one of its fields changed, so old duplicates don't block unrelated edits.
 */
export async function findDuplicates(cu: CU, obj: ObjectDef, values: Record<string, unknown>, before: Record<string, unknown> | null, excludeId: string | null) {
  const rules = await activeDuplicateRules(obj.id);
  const matches = new Map<string, DuplicateMatchResult>();
  const matchedRules: string[] = [];
  let blocking = false;
  if (!rules.length) return { matches: [], rules: matchedRules, blocking };
  const db = await getDb();

  for (const rule of rules) {
    const conds = rule.conditions.filter((c) => obj.byApi[c.field]);
    if (!conds.length) continue;
    const keys = conds.map((c) => matchKey(c.method, values[c.field]));
    if (keys.some((k) => !k)) continue;
    if (before && conds.every((c) => matchKey(c.method, before[c.field]) === matchKey(c.method, values[c.field]))) continue;

    const rows = await db
      .select({ id: records.id, name: records.name, ownerId: records.ownerId })
      .from(records)
      .where(
        and(
          eq(records.orgId, cu.org.id),
          eq(records.objectId, obj.id),
          eq(records.isDeleted, false),
          excludeId ? sql`${records.id} <> ${excludeId}` : undefined,
          ...conds.map((c, i) => sql`${keySql(c.method, columnSql(c.field))} = ${keys[i]}`),
        ),
      )
      .limit(5);
    if (!rows.length) continue;
    matchedRules.push(rule.name);
    if (rule.action === 'block') blocking = true;
    for (const r of rows) {
      if (matches.has(r.id)) continue;
      const canView = recordAccess(cu, obj, r).read;
      matches.set(r.id, { id: r.id, name: canView ? r.name : 'A record you can’t open', rule: rule.name, canView });
    }
  }
  return { matches: [...matches.values()], rules: matchedRules, blocking };
}

export interface DuplicateGroup {
  key: string;
  rule: string;
  records: { id: string; name: string; updatedAt: string }[];
}

/** Groups of existing records that match each other under the object's active rules. */
export async function scanDuplicates(cu: CU, obj: ObjectDef, max = 20000): Promise<{ groups: DuplicateGroup[]; scanned: number }> {
  const rules = await activeDuplicateRules(obj.id);
  if (!rules.length) return { groups: [], scanned: 0 };
  const db = await getDb();
  const rows = await db
    .select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data, updatedAt: records.updatedAt })
    .from(records)
    .where(and(eq(records.orgId, cu.org.id), eq(records.objectId, obj.id), eq(records.isDeleted, false)))
    .orderBy(asc(records.createdAt))
    .limit(max);
  const visible = rows.filter((r) => recordAccess(cu, obj, r).read);

  const groups: DuplicateGroup[] = [];
  const seen = new Set<string>();
  for (const rule of rules) {
    const conds = rule.conditions.filter((c) => obj.byApi[c.field]);
    if (!conds.length) continue;
    const byKey = new Map<string, typeof visible>();
    for (const r of visible) {
      const vals: Record<string, unknown> = { ...r.data, name: r.name, ownerId: r.ownerId };
      const parts = conds.map((c) => matchKey(c.method, vals[c.field]));
      if (parts.some((p) => !p)) continue;
      const key = parts.join('\u0001');
      byKey.set(key, [...(byKey.get(key) || []), r]);
    }
    for (const [key, list] of byKey) {
      if (list.length < 2) continue;
      // The same set of records found by two rules is shown once.
      const sig = list.map((r) => r.id).sort().join(',');
      if (seen.has(sig)) continue;
      seen.add(sig);
      groups.push({ key, rule: rule.name, records: list.map((r) => ({ id: r.id, name: r.name, updatedAt: r.updatedAt.toISOString() })) });
    }
  }
  return { groups, scanned: visible.length };
}
