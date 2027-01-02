/**
 * Gaps in a legal document sequence (invoice and credit note numbers). GST rules expect consecutive
 * numbers; a gap usually means a numbered document was deleted. Server-only.
 */
import { sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import type { ObjectDef } from '@/lib/metadata/describe';

export const SEQUENCED = ['Invoice', 'CreditNote'];

export interface SequenceGaps {
  missing: string[];
  count: number;
}

const TOKENS: Record<string, string> = { '{FY}': '\\d{2}-\\d{2}', '{FY2}': '\\d{4}', '{YYYY}': '\\d{4}', '{YY}': '\\d{2}', '{MM}': '\\d{2}' };

/**
 * The numbers missing between the ones used. A format with the financial year in it starts again each
 * April, so each year is looked at on its own; other dates in a format don't restart the numbers.
 */
export function findGaps(format: string, names: string[]): SequenceGaps | null {
  const parts = format.split(/(\{(?:FY2?|YYYY|YY|MM|0+)\})/);
  const at = parts.findIndex((p) => /^\{0+\}$/.test(p));
  if (at < 0) return null;
  const width = parts[at].length - 2;
  const fy = parts.findIndex((p) => p === '{FY}' || p === '{FY2}');
  const pattern = (list: string[], from: number) => list.map((p, i) => (i + from === fy ? `(?<fy>${TOKENS[p]})` : (TOKENS[p] ?? p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).join('');
  const re = new RegExp(`^(?<before>${pattern(parts.slice(0, at), 0)})(?<n>\\d+)(?<after>${pattern(parts.slice(at + 1), at + 1)})$`);
  const years = new Map<string, Map<number, { before: string; after: string }>>();
  for (const name of names) {
    const m = re.exec(name);
    if (!m) continue;
    const { before, n, after, fy: year = '' } = m.groups!;
    const used = years.get(year) ?? new Map();
    used.set(Number(n), { before, after });
    years.set(year, used);
  }
  const missing: string[] = [];
  let count = 0;
  for (const [, used] of [...years].sort(([a], [b]) => a.localeCompare(b))) {
    const nums = [...used.keys()].sort((a, b) => a - b);
    for (let i = 1; i < nums.length; i++) {
      // Written the way the document before the gap is.
      const { before, after } = used.get(nums[i - 1])!;
      count += nums[i] - nums[i - 1] - 1;
      for (let n = nums[i - 1] + 1; n < nums[i] && missing.length < 12; n++) missing.push(`${before}${String(n).padStart(width, '0')}${after}`);
    }
  }
  return count ? { missing, count } : null;
}

export async function sequenceGaps(orgId: string, obj: ObjectDef): Promise<SequenceGaps | null> {
  if (!SEQUENCED.includes(obj.apiName)) return null;
  const format = String(obj.fields.find((f) => f.apiName === 'name')?.settings.displayFormat || '');
  const db = await getDb();
  // A deleted document leaves its number unused, so deleted rows count as gaps.
  const res = (await db.execute(sql`select name from records where org_id = ${orgId} and object_id = ${obj.id} and is_deleted = false`)) as unknown as { rows?: { name: string }[] } | { name: string }[];
  return findGaps(format, (Array.isArray(res) ? res : (res.rows ?? [])).map((r) => r.name ?? ''));
}
