/**
 * The daily people run, once a day per workspace from any app: accrual plans brought up to date,
 * contracts started or ended, a to-do before a contract ends, people past their last working day
 * marked as left, and fleet contracts. Server-only.
 */
import { adminContext, isoDay, rawRecords, str, type CU } from '@/lib/finance/system';
import { dateFromToday } from '@/lib/india';
import { addDays } from '@/lib/inventory/stock';
import { hrSave } from './common';

const ran = new Map<string, string>();

export async function hrDaily(cu: CU, today = isoDay()) {
  const orgId = cu.org.id;
  const { runAccruals } = await import('./leave');
  await runAccruals(cu, today);
  const { saveRecord } = await import('@/lib/data/records');
  const touched = new Set<string>();
  for (const c of await rawRecords(orgId, 'EmployeeContract', undefined, 20000)) {
    if (c.data.isTemplate === true) continue;
    const end = str(c.data.endDate);
    if (c.data.status === 'Running' && end && end < today) {
      await hrSave(cu, 'EmployeeContract', c.id, { status: 'Expired' });
      touched.add(str(c.data.employee));
    } else if (c.data.status === 'Running' && end === addDays(today, 30)) {
      const owner = str(c.data.hrResponsible) || undefined;
      await saveRecord(cu, 'FollowUp', null, { name: `Contract ${c.name} ends on ${end}: renew or plan offboarding`, type: 'To-do', status: 'Open', priority: 'High', dueDate: addDays(today, 14), relatedObject: 'EmployeeContract', relatedId: c.id, ownerId: owner }, { quiet: true, skipDuplicateCheck: true });
    } else if (c.data.status === 'Running' && str(c.data.startDate) === today) touched.add(str(c.data.employee));
  }
  const { syncEmployeeContract } = await import('./people');
  for (const e of touched) if (e) await syncEmployeeContract(cu, e, today);
  for (const e of await rawRecords(orgId, 'Employee', undefined, 20000)) {
    const last = str(e.data.lastWorkingDay);
    if (last && last < today && ['Active', 'On Probation', 'On Notice'].includes(str(e.data.status))) await hrSave(cu, 'Employee', e.id, { status: 'Resigned' });
  }
  const { fleetDaily } = await import('./fleet');
  await fleetDaily(cu, today);
}

export async function runHrDailyIfDue(orgId: string, timeZone: string) {
  const today = dateFromToday(timeZone);
  if (ran.get(orgId) === today) return;
  ran.set(orgId, today);
  // Only workspaces with people in them.
  if (!(await rawRecords(orgId, 'Employee', undefined, 1)).length) return;
  const cu = await adminContext(orgId);
  if (!cu) return;
  await hrDaily(cu, today);
}
