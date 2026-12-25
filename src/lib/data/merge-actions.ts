'use server';

import { requireUser } from '@/lib/auth/current';
import { mergeRecords } from './merge';
import { audit } from '@/lib/audit/log';
import { getRecord, RecordError } from './records';

const SAFE = /^[A-Za-z0-9_]+$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;

export async function mergeRecordsAction(object: string, masterId: string, ids: string[], picks: Record<string, string>): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const cu = await requireUser();
  if (!SAFE.test(object) || !UUID_RE.test(masterId) || !ids.every((i) => UUID_RE.test(i))) return { ok: false, error: 'Invalid request' };
  const cleanPicks = Object.fromEntries(Object.entries(picks || {}).filter(([k, v]) => SAFE.test(k) && UUID_RE.test(v)));
  try {
    // Names first: the merged-in records are deleted by the merge.
    const before = await Promise.all([...new Set([masterId, ...ids])].map((id) => getRecord(cu, object, id)));
    const out = await mergeRecords(cu, object, masterId, ids, cleanPicks);
    const name = (id: string) => String(before.find((b) => b.record.id === id)?.record.values.name ?? '');
    const merged = before.filter((b) => b.record.id !== masterId).map((b) => ({ id: b.record.id, name: name(b.record.id) }));
    const obj = before[0].object;
    await audit(cu, {
      category: 'data',
      action: 'records.merged',
      summary: `Merged ${merged.length} ${merged.length === 1 ? obj.label : obj.pluralLabel} into ${obj.label} "${name(masterId)}"`,
      details: { object, masterId, merged },
    });
    return { ok: true, ...out };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors)[0] || e.messages[0]?.text || e.message };
    throw e;
  }
}
