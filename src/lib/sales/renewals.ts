/**
 * Contract renewals, once a day: subscriptions set to renew automatically move their end date on by
 * the renewal term, and the owner of a subscription or agreement nearing its end gets a to-do (once
 * per end date). Server-only.
 */
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { addMonths } from '@/lib/finance/hooks';
import { adminContext, isId, num, patchData, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { dateFromToday, formatDateIN } from '@/lib/india';
import { reportError } from '@/lib/ops/report';

const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

async function todo(cu: CU, object: string, id: string, owner: unknown, name: string, status: 'Open' | 'Completed', due: string) {
  const { saveRecord } = await import('@/lib/data/records');
  await saveRecord(cu, 'FollowUp', null, { name: name.slice(0, 255), type: 'To-do', status, priority: status === 'Open' ? 'High' : 'Normal', dueDate: due, relatedObject: object, relatedId: id, ownerId: isId(owner) ? owner : undefined }, { quiet: true, skipDuplicateCheck: true });
}

/** Moves an auto-renewing subscription's end date past `upTo`; returns the end date it has now. */
export async function renewSubscription(cu: CU, s: RawRecord, upTo: string): Promise<string> {
  let end = str(s.data.endDate);
  if (!end || s.data.autoRenew !== true || s.data.status !== 'Active') return end;
  const months = Math.max(1, Math.round(num(s.data.renewalTermMonths)) || 12);
  const was = end;
  for (let i = 0; i < 50 && end < upTo; i++) end = addMonths(end, months);
  if (end === was) return end;
  await patchData(cu.org.id, s.id, { endDate: end });
  s.data.endDate = end;
  await todo(cu, 'Subscription', s.id, s.data.ownerId, `${s.name} renewed until ${formatDateIN(end)}`, 'Completed', upTo);
  return end;
}

/** Renewals and renewal reminders for subscriptions and agreements. */
export async function renewals(cu: CU, today: string) {
  const orgId = cu.org.id;
  const subs = await rawRecords(orgId, 'Subscription', sql`${records.data}->>'status' = 'Active' and coalesce(${records.data}->>'endDate', '') <> ''`, 5000);
  for (const s of subs) {
    const end = await renewSubscription(cu, s, today);
    const before = str(s.data.renewalReminderDays) === '' ? 30 : num(s.data.renewalReminderDays);
    if (!end || before <= 0 || end < today || days(today, end) > before || s.data.renewalRemindedFor === end) continue;
    const what = s.data.autoRenew === true ? `renews automatically on ${formatDateIN(end)}: check the plan and options with the customer` : `ends on ${formatDateIN(end)}: offer the renewal`;
    await todo(cu, 'Subscription', s.id, s.data.ownerId, `Renewal: ${s.name} ${what}`, 'Open', today);
    await patchData(orgId, s.id, { renewalRemindedFor: end });
  }
  const agreements = await rawRecords(orgId, 'Agreement', sql`${records.data}->>'status' = 'Active'`, 5000);
  for (const a of agreements) {
    const before = num(a.data.renewalReminderDays);
    if (before <= 0 || !str(a.data.startDate) || num(a.data.termMonths) <= 0) continue;
    const end = addMonths(str(a.data.startDate), Math.round(num(a.data.termMonths)));
    if (end < today || days(today, end) > before || a.data.renewalRemindedFor === end) continue;
    await todo(cu, 'Agreement', a.id, a.data.ownerId, `Renewal: agreement ${a.name} ends on ${formatDateIN(end)}`, 'Open', today);
    await patchData(orgId, a.id, { renewalRemindedFor: end });
  }
}

const g = globalThis as unknown as { __vinnoraSalesRuns?: Map<string, string> };
const ran = (g.__vinnoraSalesRuns ??= new Map());

/** Runs the day's sales jobs once a day per workspace. Safe to call on every page view. */
export async function runSalesDailyIfDue(orgId: string, timeZone: string) {
  const today = dateFromToday(timeZone);
  if (ran.get(orgId) === today) return;
  ran.set(orgId, today);
  const cu = await adminContext(orgId);
  if (!cu) return;
  await renewals(cu, today).catch((e) => reportError('sales daily', e, 'renewals'));
}
