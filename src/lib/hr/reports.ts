/**
 * People reports: headcount trends (joiners, leavers, turnover, absence), the salary report by
 * month and pay item, and the payroll budget against what the company actually spent, by
 * department, over the financial year (April to March). Server-only.
 */
import { isId, isoDay, num, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { addMonthsTo, monthEnd } from './common';
import { slipValues } from './payroll';

export const fyStart = (day = isoDay()) => (Number(day.slice(5, 7)) >= 4 ? `${day.slice(0, 4)}-04` : `${Number(day.slice(0, 4)) - 1}-04`);

const employedOn = (e: RawRecord, day: string) => {
  const join = str(e.data.dateOfJoining);
  const left = str(e.data.lastWorkingDay);
  if (join && join > day) return false;
  if (left && left < day) return false;
  if (!left && ['Resigned', 'Terminated'].includes(str(e.data.status))) return false;
  return true;
};

/** Paid slips by month (the month of the pay period), with their worked-out values. */
async function slipsByMonth(cu: CU, months: string[]) {
  const orgId = cu.org.id;
  const runs = new Map((await rawRecords(orgId, 'PayrollRun', undefined, 2000)).map((r) => [r.id, str(r.data.periodStart).slice(0, 7)]));
  const out = new Map<string, { slip: RawRecord; v: Record<string, unknown> }[]>(months.map((m) => [m, []]));
  for (const s of await rawRecords(orgId, 'Payslip', undefined, 100000)) {
    if (!['Approved', 'Paid', 'On Hold'].includes(str(s.data.status))) continue;
    const m = runs.get(str(s.data.payrollRun));
    if (!m || !out.has(m)) continue;
    out.get(m)!.push({ slip: s, v: await slipValues(cu, s) });
  }
  return out;
}

export async function peopleTrends(cu: CU, months = 12, groupBy: 'department' | 'employmentType' = 'department') {
  const orgId = cu.org.id;
  const end = isoDay().slice(0, 7);
  const list = Array.from({ length: months }, (_, i) => addMonthsTo(end, i - months + 1));
  const [emps, leave, depts] = await Promise.all([rawRecords(orgId, 'Employee', undefined, 20000), rawRecords(orgId, 'LeaveRequest', undefined, 100000), rawRecords(orgId, 'Department', undefined, 2000)]);
  const slips = await slipsByMonth(cu, list);
  const deptName = new Map(depts.map((d) => [d.id, d.name]));
  const groupOf = (e: RawRecord) => (groupBy === 'department' ? deptName.get(str(e.data.department)) || 'No department' : str(e.data.employmentType) || 'Not set');
  const rows = list.map((m) => {
    const last = monthEnd(`${m}-01`);
    const headcount = emps.filter((e) => employedOn(e, last)).length;
    const opening = emps.filter((e) => employedOn(e, `${m}-01`)).length;
    const joiners = emps.filter((e) => str(e.data.dateOfJoining).slice(0, 7) === m).length;
    const leavers = emps.filter((e) => str(e.data.lastWorkingDay).slice(0, 7) === m).length;
    const absent = leave.filter((l) => l.data.status === 'Approved' && str(l.data.fromDate).slice(0, 7) === m).reduce((s, l) => s + (num(l.data.durationDays) || (l.data.halfDay === true ? 0.5 : 1)), 0);
    const paid = slips.get(m) ?? [];
    const groups = new Map<string, number>();
    for (const e of emps) if (employedOn(e, last)) groups.set(groupOf(e), (groups.get(groupOf(e)) ?? 0) + 1);
    return {
      month: m,
      headcount,
      joiners,
      leavers,
      turnoverPct: (opening + headcount) / 2 > 0 ? round2((leavers / ((opening + headcount) / 2)) * 100) : 0,
      absenceDays: round2(absent),
      gross: round2(paid.reduce((s, x) => s + num(x.v.gross), 0)),
      companyCost: round2(paid.reduce((s, x) => s + num(x.v.companyCost), 0)),
      groups,
    };
  });
  const groupNames = [...new Set(rows.flatMap((r) => [...r.groups.keys()]))].sort();
  return { rows, groupNames };
}

/** Pay items by month: every payslip line code, summed. */
export async function salaryReport(cu: CU, months = 6) {
  const orgId = cu.org.id;
  const end = isoDay().slice(0, 7);
  const list = Array.from({ length: months }, (_, i) => addMonthsTo(end, i - months + 1));
  const runs = new Map((await rawRecords(orgId, 'PayrollRun', undefined, 2000)).map((r) => [r.id, str(r.data.periodStart).slice(0, 7)]));
  const slipMonth = new Map<string, string>();
  for (const s of await rawRecords(orgId, 'Payslip', undefined, 100000)) if (['Approved', 'Paid', 'On Hold'].includes(str(s.data.status))) slipMonth.set(s.id, runs.get(str(s.data.payrollRun)) ?? '');
  const items = new Map<string, { name: string; category: string; byMonth: Map<string, number> }>();
  for (const l of await rawRecords(orgId, 'PayslipLine', undefined, 500000)) {
    const m = slipMonth.get(str(l.data.payslip));
    if (!m || !list.includes(m)) continue;
    const code = str(l.data.code) || l.name;
    const it = items.get(code) ?? { name: l.name, category: str(l.data.category), byMonth: new Map() };
    it.byMonth.set(m, round2((it.byMonth.get(m) ?? 0) + num(l.data.amount)));
    items.set(code, it);
  }
  const ORDER = ['Earning', 'Reimbursement', 'Perquisite (not paid)', 'Deduction', 'Employer Contribution'];
  return { months: list, items: [...items.entries()].map(([code, x]) => ({ code, ...x })).sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category) || a.code.localeCompare(b.code)) };
}

/** Budget against actual company cost, by department, for the financial year to date. */
export async function payrollBudget(cu: CU, day = isoDay()) {
  const orgId = cu.org.id;
  const start = fyStart(day);
  const list = Array.from({ length: 12 }, (_, i) => addMonthsTo(start, i)).filter((m) => m <= day.slice(0, 7));
  const [depts, emps] = await Promise.all([rawRecords(orgId, 'Department', undefined, 2000), rawRecords(orgId, 'Employee', undefined, 20000)]);
  const deptOf = new Map(emps.map((e) => [e.id, str(e.data.department)]));
  const slips = await slipsByMonth(cu, list);
  const actual = new Map<string, number>();
  for (const xs of slips.values()) for (const x of xs) {
    const d = deptOf.get(str(x.slip.data.employee)) || '';
    actual.set(d, (actual.get(d) ?? 0) + num(x.v.companyCost));
  }
  const share = list.length / 12;
  const rows = depts
    .map((d) => {
      const budget = num(d.data.annualBudget);
      const spent = round2(actual.get(d.id) ?? 0);
      const toDate = round2(budget * share);
      return { department: d, budget, budgetToDate: toDate, spent, variance: round2(toDate - spent), usedPct: budget > 0 ? round2((spent / budget) * 100) : null };
    })
    .filter((r) => r.budget > 0 || r.spent > 0);
  const none = round2(actual.get('') ?? 0);
  if (none) rows.push({ department: { id: '', name: 'No department', data: {} } as unknown as RawRecord, budget: 0, budgetToDate: 0, spent: none, variance: -none, usedPct: null });
  // The current monthly cost of running contracts: where the year will end at today's headcount.
  const running = (await rawRecords(orgId, 'EmployeeContract', undefined, 20000)).filter((c) => c.data.status === 'Running' && c.data.isTemplate !== true && isId(c.data.employee));
  const monthly = round2(running.reduce((s, c) => s + num(c.data.wage) + num(c.data.employerCostMonthly), 0));
  const spentAll = round2([...actual.values()].reduce((s, x) => s + x, 0));
  return { from: start, months: list, rows, monthlyRunRate: monthly, projectedYear: round2(spentAll + monthly * (12 - list.length)), spent: spentAll, budget: round2(depts.reduce((s, d) => s + num(d.data.annualBudget), 0)) };
}
