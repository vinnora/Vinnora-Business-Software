/**
 * The daily people run (src/lib/ops/daily.ts): accrual plans brought up to date, contracts started or
 * ended, a to-do before a contract ends, people past their last working day marked as left. Server-only.
 */
import { isoDay, rawRecords, str, type CU } from '@/lib/finance/system';
import { addDays } from '@/lib/inventory/stock';
import { firstTime, tasks } from '@/lib/ops/tasks';
import { hrSave } from './common';

const WARN_DAYS = 30;
const WORKING = ['Active', 'On Probation', 'On Notice'];

/** `since`: the last day this was done, so nothing due on a day in between is missed. */
export async function hrDaily(cu: CU, today = isoDay(), since = addDays(today, -1)) {
  const orgId = cu.org.id;
  const work = tasks('people daily', orgId);
  const { runAccruals } = await import('./leave');
  await work.step('accruals', () => runAccruals(cu, today));
  const { saveRecord } = await import('@/lib/data/records');
  const { syncEmployeeContract } = await import('./people');
  const sync = async (employee: string) => {
    if (employee) await syncEmployeeContract(cu, employee, today);
  };
  const contracts = (await rawRecords(orgId, 'EmployeeContract', undefined, 20000)).filter((c) => c.data.isTemplate !== true && c.data.status === 'Running');
  await work.each('contracts', contracts, async (c) => {
    if (c.data.status !== 'Running') return;
    const end = str(c.data.endDate);
    const start = str(c.data.startDate);
    if (end && end < today) {
      await hrSave(cu, 'EmployeeContract', c.id, { status: 'Expired' });
      return sync(str(c.data.employee));
    }
    if (end > addDays(since, WARN_DAYS) && end <= addDays(today, WARN_DAYS)) {
      const owner = str(c.data.hrResponsible) || undefined;
      await firstTime(orgId, `${c.id}:end:${end}`, () =>
        saveRecord(cu, 'FollowUp', null, { name: `Contract ${c.name} ends on ${end}: renew or plan offboarding`, type: 'To-do', status: 'Open', priority: 'High', dueDate: addDays(today, 14), relatedObject: 'EmployeeContract', relatedId: c.id, ownerId: owner }, { quiet: true, skipDuplicateCheck: true }),
      );
    }
    if (start > since && start <= today) await sync(str(c.data.employee));
  });
  const leaving = (await rawRecords(orgId, 'Employee', undefined, 20000)).filter((e) => str(e.data.lastWorkingDay) && str(e.data.lastWorkingDay) < today && WORKING.includes(str(e.data.status)));
  await work.each('people who left', leaving, async (e) => {
    if (WORKING.includes(str(e.data.status))) await hrSave(cu, 'Employee', e.id, { status: 'Resigned' });
  });
  work.end();
}
