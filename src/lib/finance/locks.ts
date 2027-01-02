/** Locked books: the lock dates in Settings → Finance, and closed fiscal periods. Server-only. */
import { sql } from 'drizzle-orm';
import { hasSystemPermission } from '@/lib/auth/current';
import { records } from '@/lib/db/schema';
import { financeOf } from './settings';
import { rawRecords, type CU } from './system';

export const canManage = (cu: CU) => hasSystemPermission(cu, 'manageAccounting') || hasSystemPermission(cu, 'modifyAllData');

/** Why this user can't touch the books on a day, or null when they can. */
export async function lockedReason(cu: CU, day: string): Promise<string | null> {
  if (!day) return null;
  const { lockDates } = financeOf(cu.org.settings);
  if (lockDates.all && day <= lockDates.all) return `The books are locked up to ${lockDates.all}. Entries on or before that date can't be added or changed.`;
  if (lockDates.others && day <= lockDates.others && !canManage(cu)) return `The books are locked up to ${lockDates.others}. Ask your finance manager to make this change.`;
  const [p] = await rawRecords(
    cu.org.id,
    'FiscalPeriod',
    sql`${records.data}->>'status' = 'Closed' and ${records.data}->>'startDate' <= ${day} and ${records.data}->>'endDate' >= ${day}`,
    1,
  );
  return p ? `${p.name} is closed. Reopen the period to add or change entries dated ${day}.` : null;
}
