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

export async function sequenceGaps(orgId: string, obj: ObjectDef): Promise<SequenceGaps | null> {
  if (!SEQUENCED.includes(obj.apiName)) return null;
  const format = String(obj.fields.find((f) => f.apiName === 'name')?.settings.displayFormat || '');
  const m = /^(.*?)\{(0+)\}(.*)$/.exec(format);
  if (!m) return null;
  const [, prefix, zeros, suffix] = m;
  const db = await getDb();
  // A deleted document leaves its number unused, so deleted rows count as gaps.
  const res = (await db.execute(sql`select name from records where org_id = ${orgId} and object_id = ${obj.id} and is_deleted = false`)) as unknown as { rows?: { name: string }[] } | { name: string }[];
  const list = Array.isArray(res) ? res : (res.rows ?? []);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${esc(prefix)}(\\d+)${esc(suffix)}$`);
  const used = new Set<number>();
  for (const r of list) {
    const n = re.exec(r.name ?? '');
    if (n) used.add(Number(n[1]));
  }
  if (!used.size) return null;
  const nums = [...used].sort((a, b) => a - b);
  const missing: number[] = [];
  for (let n = nums[0] + 1, i = 1; i < nums.length; n++) {
    if (n === nums[i]) i++;
    else missing.push(n);
    if (missing.length > 5000) break;
  }
  if (!missing.length) return null;
  const fmt = (n: number) => `${prefix}${String(n).padStart(zeros.length, '0')}${suffix}`;
  return { missing: missing.slice(0, 12).map(fmt), count: missing.length };
}
