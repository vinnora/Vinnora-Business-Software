'use server';

import { requireUser } from '@/lib/auth/current';
import { mergeRecords } from './merge';
import { RecordError } from './records';

const SAFE = /^[A-Za-z0-9_]+$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;

export async function mergeRecordsAction(object: string, masterId: string, ids: string[], picks: Record<string, string>): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const cu = await requireUser();
  if (!SAFE.test(object) || !UUID_RE.test(masterId) || !ids.every((i) => UUID_RE.test(i))) return { ok: false, error: 'Invalid request' };
  const cleanPicks = Object.fromEntries(Object.entries(picks || {}).filter(([k, v]) => SAFE.test(k) && UUID_RE.test(v)));
  try {
    return { ok: true, ...(await mergeRecords(cu, object, masterId, ids, cleanPicks)) };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors)[0] || e.messages[0]?.text || e.message };
    throw e;
  }
}
