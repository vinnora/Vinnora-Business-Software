/**
 * The service features' background work, at most once a minute per workspace: SLA breaches and
 * closing resolved tickets, booking reminders, and once a day the timesheet reminders. Started after
 * pages of the apps are served (src/app/app/[app]/layout.tsx) and by /api/cron/marketing. Not in suspended
 * and unpaid workspaces, nor in sandboxes.
 */
import { adminContext } from '@/lib/finance/system';
import { runsByItself } from '@/lib/ops/usage';
import { patchService, svc, todayIn } from './common';

const g = globalThis as unknown as { __vinnoraService?: Map<string, number> };
const last = (g.__vinnoraService ??= new Map());

export async function runServiceIfDue(orgId: string, force = false): Promise<string[]> {
  const now = Date.now();
  if (!force && now - (last.get(orgId) ?? 0) < 60_000) return [];
  last.set(orgId, now);
  const admin = await adminContext(orgId);
  if (!admin) return [];
  const s = svc(admin.org.settings);
  if (!force && s.lastRunAt && now - Date.parse(s.lastRunAt) < 55_000) return [];
  if (!(await runsByItself(orgId))) return [];
  const today = todayIn(admin.org.timezone);
  await patchService(orgId, (m) => ({ ...m, lastRunAt: new Date(now).toISOString(), ...(m.lastReminderDay !== today ? { lastReminderDay: today } : {}) }));
  const log: string[] = [];
  const { helpdeskTick } = await import('./helpdesk');
  const h = await helpdeskTick(admin);
  if (h.breached || h.closed) log.push(`tickets: ${h.breached} breached, ${h.closed} closed`);
  const { bookingReminders } = await import('./appointments');
  const r = await bookingReminders(admin);
  if (r) log.push(`booking reminders: ${r}`);
  if (s.lastReminderDay !== today) {
    const { timesheetReminders } = await import('./timesheets');
    const n = await timesheetReminders(admin, today);
    if (n) log.push(`timesheet reminders: ${n}`);
  }
  return log;
}
