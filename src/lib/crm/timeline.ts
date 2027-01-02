/**
 * One record's interaction history: follow-ups and calls, meetings, and the emails and WhatsApp
 * messages automations sent. Server-only.
 */
import { and, desc, eq } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { listRecords, type RecordView } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { automationRuns, automations } from '@/lib/db/schema';
import { istDay } from '@/lib/india';

type CU = NonNullable<CurrentUser>;

export interface TimelineItem {
  id: string;
  kind: 'call' | 'followup' | 'meeting' | 'email' | 'whatsapp';
  title: string;
  detail?: string;
  /** ISO time the item happened or is due. */
  at: string;
  /** open: still to do · overdue: past its due date · done */
  state: 'open' | 'overdue' | 'done';
  href?: string;
  who?: string;
}

const LIMIT = 30;

async function linked(cu: CU, api: 'FollowUp' | 'Meeting', objectApi: string, recordId: string) {
  if (!objectAccess(cu, api).read) return [];
  const opts = { pageSize: LIMIT, sortField: 'createdAt', sortDir: 'desc' as const };
  const lists = await Promise.all([
    listRecords(cu, api, { ...opts, parentField: 'relatedId', parentId: recordId }).catch(() => null),
    // Contacts also see everything logged against them from other records.
    objectApi === 'Contact' ? listRecords(cu, api, { ...opts, parentField: 'contact', parentId: recordId }).catch(() => null) : null,
  ]);
  const seen = new Set<string>();
  const out: RecordView[] = [];
  for (const r of lists.flatMap((l) => l?.records ?? [])) if (!seen.has(r.id) && seen.add(r.id)) out.push(r);
  return out;
}

const iso = (v: unknown) => {
  const d = new Date(String(v ?? ''));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

export async function getTimeline(cu: CU, appHref: string, objectApi: string, recordId: string): Promise<TimelineItem[]> {
  const db = await getDb();
  const [followUps, meetings, runs] = await Promise.all([
    linked(cu, 'FollowUp', objectApi, recordId),
    linked(cu, 'Meeting', objectApi, recordId),
    db
      .select({ id: automationRuns.id, steps: automationRuns.steps, createdAt: automationRuns.createdAt, name: automations.name })
      .from(automationRuns)
      .innerJoin(automations, eq(automations.id, automationRuns.automationId))
      .where(and(eq(automationRuns.orgId, cu.org.id), eq(automationRuns.recordId, recordId)))
      .orderBy(desc(automationRuns.createdAt))
      .limit(LIMIT),
  ]);
  const now = Date.now();
  const today = istDay();
  const items: TimelineItem[] = [];

  for (const r of followUps) {
    const v = r.values;
    const done = v.status === 'Completed' || v.status === 'Cancelled';
    const due = typeof v.dueDate === 'string' ? v.dueDate : null;
    items.push({
      id: r.id,
      kind: v.type === 'Call' && done ? 'call' : 'followup',
      title: String(v.name || 'Follow-up'),
      detail: [v.type, v.callOutcome, v.status === 'Cancelled' ? 'Cancelled' : null, typeof v.comments === 'string' ? v.comments : null].filter(Boolean).join(' · '),
      at: (done ? iso(v.updatedAt) : due ? `${due}T00:00:00.000Z` : null) ?? iso(v.createdAt) ?? new Date().toISOString(),
      state: done ? 'done' : due && due < today ? 'overdue' : 'open',
      href: `${appHref}/FollowUp/${r.id}`,
      who: r.refNames.ownerId,
    });
  }
  for (const r of meetings) {
    const v = r.values;
    const start = iso(v.startAt) ?? iso(v.createdAt) ?? new Date().toISOString();
    items.push({
      id: r.id,
      kind: 'meeting',
      title: String(v.name || 'Meeting'),
      detail: [v.mode, v.location].filter(Boolean).join(' · '),
      at: start,
      state: new Date(start).getTime() <= now ? 'done' : 'open',
      href: `${appHref}/Meeting/${r.id}`,
      who: r.refNames.ownerId,
    });
  }
  for (const run of runs) {
    run.steps.forEach((s, i) => {
      if ((s.action !== 'email' && s.action !== 'whatsapp') || s.status === 'failed') return;
      items.push({
        id: `${run.id}-${i}`,
        kind: s.action,
        title: s.message,
        detail: `Automation: ${run.name}`,
        at: run.createdAt.toISOString(),
        state: 'done',
      });
    });
  }
  // Open items first (soonest due on top), then history, newest first.
  const open = items.filter((i) => i.state !== 'done').sort((a, b) => a.at.localeCompare(b.at));
  const done = items.filter((i) => i.state === 'done').sort((a, b) => b.at.localeCompare(a.at));
  return [...open, ...done].slice(0, LIMIT * 2);
}
