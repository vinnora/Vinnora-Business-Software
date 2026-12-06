/**
 * In-app reminders: the signed-in user's open follow-ups that are due today or overdue, or whose
 * reminder time has passed. Worked out when the page loads, so there is no job to schedule.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { objects, records } from '@/lib/db/schema';
import { dateFromToday } from '@/lib/india';

type CU = NonNullable<CurrentUser>;

export interface Reminder {
  id: string;
  name: string;
  type: string | null;
  dueDate: string | null;
  /** Reminder time (ISO), if one was set. */
  remindAt: string | null;
  overdue: boolean;
  related: { object: string; id: string } | null;
}

/** `which`: everything due, only what is due today (or whose reminder time has come), or only what is overdue. */
export async function dueReminders(cu: CU, limit = 20, which: 'all' | 'today' | 'overdue' = 'all'): Promise<{ items: Reminder[]; total: number; overdue: number }> {
  const db = await getDb();
  const [fu] = await db
    .select({ id: objects.id })
    .from(objects)
    .where(and(eq(objects.orgId, cu.org.id), eq(objects.apiName, 'FollowUp')))
    .limit(1);
  if (!fu) return { items: [], total: 0, overdue: 0 };
  const today = dateFromToday(cu.org.timezone, 0);
  const isOverdue = sql`(${records.data}->>'dueDate') < ${today}`;
  const base = and(
    eq(records.orgId, cu.org.id),
    eq(records.objectId, fu.id),
    eq(records.isDeleted, false),
    eq(records.ownerId, cu.user.id),
    sql`coalesce(${records.data}->>'status', 'Open') in ('Open', 'In Progress')`,
    sql`((${records.data}->>'dueDate') <= ${today} or (${records.data}->>'reminderAt')::timestamptz <= now())`,
  );
  const where = which === 'overdue' ? and(base, isOverdue) : which === 'today' ? and(base, sql`not coalesce(${isOverdue}, false)`) : base;
  const [rows, [{ n, late }]] = await Promise.all([
    db
      .select({ id: records.id, name: records.name, data: records.data })
      .from(records)
      .where(where)
      .orderBy(asc(sql`${records.data}->>'dueDate'`), asc(sql`${records.data}->>'reminderAt'`))
      .limit(limit),
    db
      .select({ n: sql<number>`count(*)::int`, late: sql<number>`(count(*) filter (where ${isOverdue}))::int` })
      .from(records)
      .where(base),
  ]);
  const all = Number(n) || 0;
  const overdue = Number(late) || 0;
  return {
    total: which === 'overdue' ? overdue : which === 'today' ? all - overdue : all,
    overdue,
    items: rows.map((r) => {
      const due = typeof r.data.dueDate === 'string' ? r.data.dueDate : null;
      const relObj = typeof r.data.relatedObject === 'string' ? r.data.relatedObject : null;
      const relId = typeof r.data.relatedId === 'string' ? r.data.relatedId : null;
      return {
        id: r.id,
        name: r.name || 'Follow-up',
        type: typeof r.data.type === 'string' ? r.data.type : null,
        dueDate: due,
        remindAt: typeof r.data.reminderAt === 'string' ? r.data.reminderAt : null,
        overdue: Boolean(due && due < today),
        related: relObj && relId && /^[A-Za-z0-9_]+$/.test(relObj) ? { object: relObj, id: relId } : null,
      };
    }),
  };
}
