/**
 * Payroll: payslips computed from the contracts running in the period (raises mid-month are split by
 * day), the working schedule, holidays, approved leave and attendance (worked days lines), the salary
 * structure and its rules, pending inputs, expense claims paid with the salary and company-car
 * perquisites; Indian statutory deductions (PF, ESI, professional tax, TDS under the new regime);
 * checks before paying; pay runs for a group; the payroll journal entries, the bank file and payment;
 * offboarding settlements; and gross-to-net simulation for offers. Server-only.
 */
import { inTransaction } from '@/lib/db';
import { withLock } from '@/lib/db/lock';
import { compile, evaluate, type Value } from '@/lib/formula/engine';
import { ACCOUNT } from '@/lib/finance/chart';
import { RecordError } from '@/lib/data/records';
import { decryptValue } from '@/lib/data/crypto';
import { describeObject } from '@/lib/metadata/describe';
import { adminContext, isId, isoDay, num, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { eqData } from '@/lib/inventory/stock';
import { INPUT_TYPES } from '@/lib/metadata/hr-objects';
import { reportError } from '@/lib/ops/report';
import { eachDay, employees, holidayDays, hrSave, isCurrent, publicHoliday, scheduleOf, weekday, type Schedule, type Values } from './common';
import { shiftDay } from './attendance';
import { balances, leaveType } from './leave';
import { carValue, monthlyTds, monthsBetween, NOTHING_DECLARED, pfCeiling, providentFund, RATES_CHECKED_TO, taxYear, yearStart, type Declared, type YearPay } from './statutory';

type Result = { ok: true; message: string; id?: string } | { ok: false; error: string };

/* ------------------------------------------------------------------ */
/* Indian statutory amounts                                            */
/* ------------------------------------------------------------------ */

/**
 * Professional tax a month by state, on gross monthly pay. Each state lists its slabs by the day they
 * start: to change a rate, add a row with its date and leave the old one, so older months stay right.
 */
const PT_SLABS: Record<string, { from: string; tax: (gross: number, month: number) => number }[]> = {
  Karnataka: [{ from: '', tax: (g) => (g >= 25000 ? 200 : 0) }],
  Maharashtra: [{ from: '', tax: (g, m) => (g <= 7500 ? 0 : g <= 10000 ? 175 : m === 2 ? 300 : 200) }],
  Telangana: [{ from: '', tax: (g) => (g <= 15000 ? 0 : g <= 20000 ? 150 : 200) }],
  'Andhra Pradesh': [{ from: '', tax: (g) => (g <= 15000 ? 0 : g <= 20000 ? 150 : 200) }],
  'West Bengal': [{ from: '', tax: (g) => (g <= 10000 ? 0 : g <= 15000 ? 110 : g <= 25000 ? 130 : g <= 40000 ? 150 : 200) }],
  Gujarat: [{ from: '', tax: (g) => (g >= 12000 ? 200 : 0) }],
};
export const PT_STATES = Object.keys(PT_SLABS);
export function professionalTax(state: string, gross: number, month: number, day = isoDay()): number {
  const slab = (PT_SLABS[state] ?? []).filter((s) => s.from <= day).pop();
  return slab ? slab.tax(gross, month) : 0;
}
/** Starts the check of a payslip whose state has no slabs here: such a payslip can't be approved. */
const PT_MISSING = 'Professional tax is not set up for';

export const esiOf = (gross: number, rate: number) => (gross <= 21000 ? Math.ceil(gross * rate) : 0);
/** Taxable value a month of a company car also used privately. */
export const carPerquisite = (v: RawRecord, day = isoDay()) => (v.data.personalUse === false ? 0 : carValue(day, num(v.data.engineCc), v.data.chauffeur === true));

/* ------------------------------------------------------------------ */
/* Contracts and structures                                            */
/* ------------------------------------------------------------------ */

const PAYING = ['Running', 'Expired'];
export async function contractsOf(orgId: string, employeeId: string) {
  return (await rawRecords(orgId, 'EmployeeContract', eqData('employee', employeeId), 500)).filter((c) => c.data.isTemplate !== true).sort((a, b) => str(a.data.startDate).localeCompare(str(b.data.startDate)));
}
export async function contractsIn(orgId: string, employeeId: string, from: string, to: string) {
  return (await contractsOf(orgId, employeeId)).filter((c) => PAYING.includes(str(c.data.status)) && str(c.data.startDate) <= to && (!str(c.data.endDate) || str(c.data.endDate) >= from));
}
const onDay = (list: RawRecord[], day: string) => [...list].reverse().find((c) => str(c.data.startDate) <= day && (!str(c.data.endDate) || str(c.data.endDate) >= day)) ?? null;

export async function structureOf(orgId: string, id: unknown) {
  const s = isId(id) ? await rawRecord(orgId, 'SalaryStructure', id) : null;
  const rules = s ? (await rawRecords(orgId, 'SalaryRule', eqData('structure', s.id), 500)).filter((r) => r.data.isActive !== false).sort((a, b) => num(a.data.sequence) - num(b.data.sequence)) : [];
  return { structure: s, rules };
}
const pctOf = (s: RawRecord | null, key: string, def: number) => (s && s.data[key] !== undefined && s.data[key] !== null && s.data[key] !== '' ? num(s.data[key]) : def) / 100;
const on = (s: RawRecord | null, key: string) => s?.data[key] !== false;

/* ------------------------------------------------------------------ */
/* Computing a payslip                                                 */
/* ------------------------------------------------------------------ */

interface Line {
  name: string;
  code: string;
  category: string;
  amount: number;
  quantity?: number;
  rate?: number;
  rule?: string;
  basis?: string;
}
interface Entry {
  code: string;
  name: string;
  days: number;
  hours: number;
  amount: number;
  contract: string | null;
}

export async function periodOf(orgId: string, slip: RawRecord) {
  const run = isId(slip.data.payrollRun) ? await rawRecord(orgId, 'PayrollRun', slip.data.payrollRun) : null;
  return { run, from: str(run?.data.periodStart), to: str(run?.data.periodEnd) };
}

async function workEntryTypes(orgId: string) {
  const out = new Map<string, RawRecord>();
  for (const t of await rawRecords(orgId, 'WorkEntryType', undefined, 200)) out.set(str(t.data.code), t);
  return out;
}

function evalFormula(src: string, vars: Record<string, number>): number {
  const v: Value = evaluate(compile(src), { get: (n) => vars[n] ?? vars[n.toLowerCase()] ?? 0 });
  return typeof v === 'boolean' ? (v ? 1 : 0) : num(v);
}

export async function computePayslip(cu: CU, slipId: string): Promise<Result> {
  const orgId = cu.org.id;
  const slip = await rawRecord(orgId, 'Payslip', slipId);
  if (!slip) return { ok: false, error: 'Payslip not found' };
  if (!['Draft', ''].includes(str(slip.data.status))) return { ok: false, error: `${slip.name} is ${str(slip.data.status)}: only draft payslips are recomputed` };
  const { run, from, to } = await periodOf(orgId, slip);
  // Off-cycle: the salary is paid by the month's regular payslip, so only inputs and claims are.
  const offCycle = run?.data.runType === 'Off-cycle';
  if (!from || !to) return { ok: false, error: 'The payslip is not in a payroll run with a period' };
  const emp = await rawRecord(orgId, 'Employee', slip.data.employee);
  if (!emp) return { ok: false, error: 'The payslip has no employee' };

  let contracts = await contractsIn(orgId, emp.id, from, to);
  const checks: string[] = [];
  if (!contracts.length) {
    if (!(num(emp.data.ctc) > 0)) return { ok: false, error: `${emp.name} has no running contract in this period (and no annual CTC to fall back on)` };
    // Before contracts were kept: the CTC on the employee, for the whole period.
    contracts = [{ id: '', name: 'Employee CTC', ownerId: null, data: { wage: Math.round(num(emp.data.ctc) / 12), startDate: str(emp.data.dateOfJoining) || from, endDate: str(emp.data.lastWorkingDay) || null } }];
    checks.push('No contract: paid from the annual CTC on the employee');
  }
  const last = contracts[contracts.length - 1];
  const { structure, rules } = await structureOf(orgId, last.data.salaryStructure);
  const base = await scheduleOf(orgId, emp);
  const schedules = new Map<string, Schedule>();
  for (const c of contracts) schedules.set(c.id, await scheduleOf(orgId, emp, c.id ? c : null));
  const hol = await holidayDays(orgId, from, to);
  const join = str(emp.data.dateOfJoining);
  const leave = str(emp.data.lastWorkingDay);

  const reqs = (await rawRecords(orgId, 'LeaveRequest', eqData('employee', emp.id), 2000)).filter((r) => r.data.status === 'Approved' && str(r.data.fromDate) <= to && (str(r.data.toDate) || str(r.data.fromDate)) >= from);
  const types = new Map<string, RawRecord | null>();
  for (const r of reqs) if (!types.has(str(r.data.leaveType))) types.set(str(r.data.leaveType), await leaveType(orgId, r.data.leaveType));
  const attByDay = new Map<string, RawRecord[]>();
  const clocks: RawRecord[] = await rawRecords(orgId, 'Attendance', eqData('employee', emp.id), 20000);
  for (const a of clocks) {
    const d = shiftDay(cu, base, a.data.checkIn);
    if (d >= from && d <= to) attByDay.set(d, [...(attByDay.get(d) ?? []), a]);
  }
  // People who never clock in are paid by their contract alone; for those who do, a day with nothing is asked about.
  const absent: string[] = [];
  const today = isoDay();

  // Day by day: worked, paid leave, unpaid leave, holiday, home working; per contract.
  let workingDays = 0;
  const per = new Map<string, { worked: number; paidLeave: number; unpaidLeave: number; holiday: number; home: number }>();
  const leaveDays = new Map<string, number>();
  let overtime = 0;
  const conflicts: string[] = [];
  for (const d of eachDay(from, to)) {
    const c = (!join || d >= join) && (!leave || d <= leave) ? onDay(contracts, d) : null;
    const s = c ? schedules.get(c.id)! : base;
    const hours = s.hours[weekday(d)];
    const worked = (attByDay.get(d) ?? []).reduce((x, a) => x + num(a.data.workedHours), 0);
    if (c && !s.flexible && worked > 0) overtime += Math.max(0, worked - hours);
    if (!(hours > 0)) continue;
    workingDays++;
    if (!c) continue;
    const bucket = per.get(c.id) ?? { worked: 0, paidLeave: 0, unpaidLeave: 0, holiday: 0, home: 0 };
    per.set(c.id, bucket);
    if (publicHoliday(hol, d, emp.data.department)) {
      bucket.holiday++;
      continue;
    }
    const r = reqs.find((x) => str(x.data.fromDate) <= d && (str(x.data.toDate) || str(x.data.fromDate)) >= d);
    let away = 0;
    if (r) {
      const t = types.get(str(r.data.leaveType)) ?? null;
      away = r.data.halfDay === true ? 0.5 : str(t?.data.requestUnit) === 'Hours' ? Math.min(1, num(r.data.hours) / (s.hoursPerDay || 8)) : 1;
      if (t?.data.isPaid === false) bucket.unpaidLeave += away;
      else bucket.paidLeave += away;
      const key = `${t?.name ?? 'Leave'}|${t?.data.isPaid === false ? 'unpaid' : 'paid'}|${str(t?.data.workEntryType)}`;
      leaveDays.set(key, (leaveDays.get(key) ?? 0) + away);
      if (away >= 1 && worked > 0) conflicts.push(`Attendance on ${d}, a day of approved leave`);
    }
    bucket.worked += 1 - away;
    if (!away && clocks.length && !s.flexible && !attByDay.has(d) && d < today) absent.push(d);
    if ((attByDay.get(d) ?? []).some((a) => a.data.mode === 'Home')) bucket.home += 1 - away;
  }
  overtime = round2(overtime);

  // Pay for the days, contract by contract.
  let wage = 0;
  let paidDays = 0;
  let homeDays = 0;
  const entries: Entry[] = [];
  const wet = await workEntryTypes(orgId);
  for (const c of contracts) {
    const b = per.get(c.id);
    if (!b) continue;
    const paid = b.worked + b.paidLeave + b.holiday;
    paidDays += paid;
    homeDays += b.home;
    const dayRate = workingDays ? num(c.data.wage) / workingDays : 0;
    wage += dayRate * paid;
    const cid = c.id || null;
    const add = (code: string, name: string, days: number, payPct = 100) => days > 0 && entries.push({ code, name: wet.get(code)?.name ?? name, days: round2(days), hours: round2(days * (schedules.get(c.id)?.hoursPerDay ?? 8)), amount: round2(days * dayRate * (payPct / 100)), contract: cid });
    add('WORK100', 'Attendance', b.worked - b.home);
    add('WFH', 'Home Working', b.home);
    add('HOLIDAY', 'Public Holiday', b.holiday);
  }
  for (const [key, days] of leaveDays) {
    const [name, kind, wt] = key.split('|');
    const t = isId(wt) ? await rawRecord(orgId, 'WorkEntryType', wt) : null;
    entries.push({ code: str(t?.data.code) || (kind === 'unpaid' ? 'LEAVE_UNPAID' : 'LEAVE_PAID'), name: t?.name ?? name, days: round2(days), hours: 0, amount: 0, contract: last.id || null });
  }
  wage = round2(wage);
  paidDays = round2(paidDays);
  const ratio = workingDays ? paidDays / workingDays : 0;

  // The structure: basic and HRA out of the wage, then the rules.
  let basic = round2(wage * pctOf(structure, 'basicPct', 50));
  let hra = round2(basic * pctOf(structure, 'hraPct', 40));
  const lines: Line[] = [];
  const vars: Record<string, number> = { wage, basic, hra, paidDays, workingDays, overtimeHours: overtime, homeDays, gross: wage };
  let partOfWage = 0;
  let extra = 0;
  let recurring = 0; // of `extra`, what a full month usually brings: the rest is paid once
  let deductions = 0;
  let reimbursements = 0;
  let perquisites = 0;
  const hourly = workingDays ? num(last.data.wage) / workingDays / (base.hoursPerDay || 8) : 0;
  let otPaid = false;
  for (const r of rules) {
    try {
      if (str(r.data.condition) && !evalFormula(str(r.data.condition), vars)) continue;
      const amt = num(r.data.amount);
      const type = str(r.data.amountType) || 'Fixed Amount';
      let value =
        type === '% of Wage' ? (wage * amt) / 100
        : type === '% of Basic' ? (basic * amt) / 100
        : type === '% of Gross' ? ((wage + extra) * amt) / 100
        : type === 'Per Paid Day' ? amt * paidDays
        : type === 'Per Overtime Hour' ? amt * overtime
        : type === 'Formula' ? evalFormula(str(r.data.formula), vars)
        : r.data.partOfWage === true ? amt * ratio : amt;
      value = round2(value);
      if (type === 'Per Overtime Hour') otPaid = true;
      vars[str(r.data.code).toLowerCase()] = value;
      if (!value) continue;
      const cat = str(r.data.category) || 'Earning';
      if (cat === 'Earning') {
        if (r.data.partOfWage === true) partOfWage += value;
        else {
          extra += value;
          if (type !== 'Per Overtime Hour' && !/overtime/i.test(str(r.data.formula))) recurring += type === 'Fixed Amount' || !ratio ? value : value / ratio;
        }
        vars.gross = wage + extra;
      } else if (cat === 'Deduction') deductions += value;
      else if (cat === 'Reimbursement') reimbursements += value;
      else if (cat.startsWith('Perquisite')) perquisites += value;
      if (r.data.showOnPayslip !== false || cat === 'Employer Contribution') lines.push({ name: r.name, code: str(r.data.code), category: cat, amount: value, rule: r.id, basis: type === 'Formula' ? str(r.data.formula) : `${type}${amt ? ` ${amt}` : ''}` });
    } catch (e) {
      checks.push(`Rule ${r.name} could not be worked out: ${e instanceof Error ? e.message : 'error'}`);
    }
  }
  // Overtime at the structure's rate, unless a rule pays it.
  if (overtime > 0 && !otPaid) {
    const rate = num(structure?.data.overtimeRate) || 2;
    const value = round2(overtime * hourly * rate);
    extra += value;
    lines.push({ name: 'Overtime', code: 'OT', category: 'Earning', amount: value, quantity: overtime, rate: round2(hourly * rate), basis: `${overtime} h × ${rate} × hourly wage` });
    entries.push({ code: 'OT', name: wet.get('OT')?.name ?? 'Overtime', days: 0, hours: overtime, amount: value, contract: last.id || null });
  }
  // Benefits on the contract.
  const benefit = (name: string, code: string, value: number, basis: string) => {
    value = round2(value);
    if (value > 0) {
      extra += value;
      lines.push({ name, code, category: 'Earning', amount: value, basis });
    }
  };
  recurring += num(last.data.mealAllowance) + num(last.data.mobileAllowance) + num(last.data.homeOfficeAllowance) * homeDays;
  benefit('Meal Allowance', 'MEAL', num(last.data.mealAllowance) * ratio, 'Contract, for the days paid');
  benefit('Mobile & Internet', 'MOBILE', num(last.data.mobileAllowance), 'Contract');
  benefit('Home-office Allowance', 'HOME_OFFICE', num(last.data.homeOfficeAllowance) * homeDays, `${homeDays} day(s) worked from home`);
  if (offCycle) {
    wage = basic = hra = partOfWage = extra = deductions = reimbursements = perquisites = overtime = workingDays = paidDays = 0;
    lines.length = entries.length = conflicts.length = absent.length = 0;
  }
  const special = round2(Math.max(0, wage - basic - hra - partOfWage));

  // Inputs waiting for a payslip.
  const inputs = (await rawRecords(orgId, 'PayslipInput', eqData('employee', emp.id), 1000)).filter(
    (i) => (i.data.status === 'Pending' || !str(i.data.status)) && (!isId(i.data.payslip) || i.data.payslip === slip.id) && (!str(i.data.forMonth) || str(i.data.forMonth) <= to),
  );
  for (const i of inputs) {
    const t = INPUT_TYPES.find(([x]) => x === i.data.inputType);
    const cat = str(i.data.category) || t?.[2] || 'Earning';
    const value = round2(num(i.data.amount));
    if (cat === 'Deduction') deductions += value;
    else if (cat === 'Reimbursement') reimbursements += value;
    else extra += value;
    lines.push({ name: str(i.data.inputType) || 'Input', code: str(i.data.code) || t?.[1] || 'INPUT', category: cat, amount: value, basis: `${i.name}${str(i.data.description) ? `: ${str(i.data.description)}` : ''}` });
    if (i.data.payslip !== slip.id) await hrSave(cu, 'PayslipInput', i.id, { payslip: slip.id });
  }
  // Expense claims paid with the salary.
  const claims = (await rawRecords(orgId, 'ExpenseClaim', eqData('employee', emp.id), 500)).filter((c) => c.data.status === 'Approved' && c.data.reimburseVia === 'Next Payslip' && (!isId(c.data.payslip) || c.data.payslip === slip.id));
  const claimObj = await describeObject(orgId, 'ExpenseClaim');
  const { calculatedValues } = await import('@/lib/data/records');
  for (const c of claims) {
    const v = claimObj ? await calculatedValues(cu, claimObj, c.id, c.data) : c.data;
    const value = round2(num(v.toReimburse));
    if (!(value > 0)) continue;
    reimbursements += value;
    lines.push({ name: `Expense claim ${c.name}`, code: 'EXPENSES', category: 'Reimbursement', amount: value, basis: 'Approved expense claim, reimbursed with the salary' });
    if (c.data.payslip !== slip.id) await hrSave(cu, 'ExpenseClaim', c.id, { payslip: slip.id });
  }
  // Company car: a perquisite, taxed but not paid.
  let carMonthly = 0;
  for (const veh of await rawRecords(orgId, 'Vehicle', eqData('driver', emp.id), 20)) {
    const value = carPerquisite(veh, to);
    if (!value) continue;
    carMonthly += value;
    if (offCycle) continue;
    perquisites += value;
    lines.push({ name: `Company car ${veh.name}`, code: 'CAR', category: 'Perquisite (not paid)', amount: value, basis: 'Taxable value a month by engine size, more with a chauffeur' });
  }

  // Statutory deductions.
  const gross = round2(wage + extra);
  const noPf = !on(structure, 'applyPf');
  const noEsi = !on(structure, 'applyEsi') || (offCycle && num(last.data.wage) > 21000);
  const ceiling = pfCeiling(from, to);
  const fund = noPf ? null : providentFund(basic, ceiling, { pension: emp.data.noPension !== true, voluntaryPct: num(emp.data.vpfPct) });
  const pf = fund?.employee ?? 0;
  const vpf = fund?.voluntary ?? 0;
  const esi = noEsi ? 0 : esiOf(gross, 0.0075);
  // The state they work in, else the company's. Already deducted on the month's other payslips: not again.
  const state = str(emp.data.workState) || str(cu.org.settings?.hr?.ptState);
  let pt = 0;
  let ptBasis = state ? `${state} slab` : 'No work state set';
  if (on(structure, 'applyPt')) {
    const sameMonth = offCycle ? await Promise.all((await otherSlips(orgId, emp.id, slip.id, from, to)).map((x) => slipValues(cu, x.slip))) : [];
    if (!state) checks.push('No work state on the employee or in Settings → People: professional tax is not worked out');
    else if (!PT_STATES.includes(state)) {
      if (cu.org.settings?.hr?.ptNone?.includes(state)) ptBasis = `${state}: no professional tax`;
      else checks.push(`${PT_MISSING} ${state}: if it has none, mark it in Settings → People and recompute; otherwise ask Vinnora support to add its slabs`);
    } else if (!offCycle) pt = professionalTax(state, gross, Number(from.slice(5, 7)), to);
    else if (sameMonth.length) pt = Math.max(0, professionalTax(state, gross + sameMonth.reduce((s, v) => s + num(v.gross), 0), Number(from.slice(5, 7)), to) - sameMonth.reduce((s, v) => s + num(v.professionalTax), 0));
  }
  let tds = 0;
  let taxBasis = '';
  if (on(structure, 'applyTds')) {
    const y = await yearTax(cu, { slip, emp, contracts: await contractsOf(orgId, emp.id), from, to, gross, basic, hra, pf, vpf, pt, perquisites, monthlyPerquisites: carMonthly + (offCycle ? 0 : perquisites - carMonthly), offCycle, recurring, lastWage: num(last.data.wage), structure, noPf, checks });
    tds = y.tds;
    taxBasis = y.basis;
  }
  deductions = round2(deductions);
  reimbursements = round2(reimbursements);
  const net = round2(gross - pf - vpf - esi - pt - tds - deductions + reimbursements);

  lines.unshift(
    { name: 'Basic + DA', code: 'BASIC', category: 'Earning', amount: basic, basis: `${Math.round(pctOf(structure, 'basicPct', 50) * 100)}% of the wage earned` },
    { name: 'House Rent Allowance', code: 'HRA', category: 'Earning', amount: hra, basis: `${Math.round(pctOf(structure, 'hraPct', 40) * 100)}% of basic` },
    { name: 'Special Allowance', code: 'SPECIAL', category: 'Earning', amount: special, basis: 'Rest of the wage' },
  );
  const stat: Line[] = [
    { name: 'Provident Fund (Employee 12%)', code: 'PF', category: 'Deduction', amount: pf, basis: `12% of basic up to ₹${ceiling}` },
    { name: 'Voluntary Provident Fund', code: 'VPF', category: 'Deduction', amount: vpf, basis: `${num(emp.data.vpfPct)}% of basic` },
    { name: 'ESI (Employee 0.75%)', code: 'ESI', category: 'Deduction', amount: esi, basis: 'Gross up to ₹21,000' },
    { name: 'Professional Tax', code: 'PT', category: 'Deduction', amount: pt, basis: ptBasis },
    { name: 'Income Tax (TDS)', code: 'TDS', category: 'Deduction', amount: tds, basis: taxBasis },
    { name: 'Provident Fund (Employer 12%)', code: 'PF_ER', category: 'Employer Contribution', amount: pf, basis: `₹${fund?.pension ?? 0} to pension (EPS), ₹${pf - (fund?.pension ?? 0)} to the provident fund` },
    { name: 'PF Insurance and Administration', code: 'PF_CHARGES', category: 'Employer Contribution', amount: fund?.charges ?? 0, basis: '0.5% insurance (EDLI) and 0.5% administration' },
    { name: 'ESI (Employer 3.25%)', code: 'ESI_ER', category: 'Employer Contribution', amount: noEsi ? 0 : esiOf(gross, 0.0325), basis: 'Gross up to ₹21,000' },
  ];
  lines.push(...stat.filter((l) => l.amount));

  // Checks before paying.
  if (!str(decryptValue(emp.data.bankAccount)) || !str(emp.data.ifsc)) checks.push('No salary bank account or IFSC: can’t be paid by bank transfer');
  if (pf > 0 && !str(emp.data.uan)) checks.push('No UAN for PF');
  if (net <= 0) checks.push('Net pay is zero or below');
  if (!(paidDays > 0) && !offCycle) checks.push('No paid days in the period');
  if (absent.length) checks.push(`No attendance and no leave on ${absent.length} working day(s), paid in full: ${absent.slice(0, 10).join(', ')}${absent.length > 10 ? '…' : ''}. Add leave or attendance if they were away`);
  const minW = num(structure?.data.minWage);
  const maxW = num(structure?.data.maxWage);
  if ((minW && num(last.data.wage) < minW) || (maxW && num(last.data.wage) > maxW)) checks.push(`Wage ₹${num(last.data.wage)} is outside the structure’s range`);
  const earlier = (await rawRecords(orgId, 'Payslip', eqData('employee', emp.id), 200)).filter((p) => p.id !== slip.id && ['Approved', 'Paid', 'On Hold'].includes(str(p.data.status)));
  if (earlier.length && !offCycle) {
    const obj = await describeObject(orgId, 'Payslip');
    const withRun = await Promise.all(earlier.map(async (p) => {
      const at = await periodOf(orgId, p);
      return { p, from: at.from, regular: at.run?.data.runType !== 'Off-cycle' };
    }));
    const prev = withRun.filter((x) => x.regular && x.from < from).sort((a, b) => b.from.localeCompare(a.from));
    if (prev.length && obj) {
      const pv = await calculatedValues(cu, obj, prev[0].p.id, prev[0].p.data);
      const was = num(pv.netPay);
      if (was > 0 && Math.abs(net - was) / was > 0.25) checks.push(`Net pay ${net > was ? 'up' : 'down'} ${Math.round((Math.abs(net - was) / was) * 100)}% on last month (₹${was})`);
      const ot = prev.slice(0, 3).map((x) => num(x.p.data.overtimeHours));
      const avg = ot.reduce((s, x) => s + x, 0) / ot.length;
      if (overtime > 40 || (avg > 0 && overtime > avg * 2 && overtime - avg > 8)) checks.push(`Overtime ${overtime} h (usually ${round2(avg)} h)`);
    }
  } else if (overtime > 40) checks.push(`Overtime ${overtime} h this month`);
  for (const c of contracts) if (str(c.data.endDate) && str(c.data.endDate) >= from && str(c.data.endDate) <= to && !leave) checks.push(`Contract ${c.name} ends on ${str(c.data.endDate)}: renew it or end the employment`);
  checks.push(...conflicts.slice(0, 5));

  await hrSave(cu, 'Payslip', slip.id, {
    workingDays,
    paidDays,
    basic,
    hra,
    specialAllowance: special,
    otherEarnings: round2(gross - basic - hra - special),
    professionalTax: pt,
    tds,
    otherDeductions: deductions,
    reimbursements,
    perquisites: round2(perquisites),
    noPf,
    noEsi,
    pfCeiling: ceiling,
    pfPension: fund?.pension ?? 0,
    pfCharges: fund?.charges ?? 0,
    vpf,
    overtimeHours: overtime,
    contract: last.id || undefined,
    salaryStructure: structure?.id,
    computedAt: new Date().toISOString(),
    outdated: false,
    checks: checks.join('\n') || null,
  });
  await replaceChildren(cu, 'PayslipLine', slip.id, lines.map((l, i) => ({ name: l.name, code: l.code, category: l.category, sequence: (i + 1) * 10, amount: l.amount, quantity: l.quantity, rate: l.rate, rule: l.rule, basis: l.basis })));
  await replaceChildren(cu, 'WorkEntryLine', slip.id, entries.map((e) => ({ name: e.name, code: e.code, workEntryType: wet.get(e.code)?.id, days: e.days, hours: e.hours, amount: e.amount, contract: e.contract ?? undefined })));
  return { ok: true, message: `${slip.name}: ${paidDays} of ${workingDays} days paid, net ₹${net}${checks.length ? ` · ${checks.length} check(s)` : ''}` };
}

/** The declaration for the tax year, with what it lets off. Rejected ones don't count. */
async function declarationOf(orgId: string, employeeId: string, year: string): Promise<{ declared: Declared; record: RawRecord | null }> {
  const record = (await rawRecords(orgId, 'TaxDeclaration', eqData('employee', employeeId), 100)).find((d) => d.data.taxYear === year && d.data.status !== 'Rejected') ?? null;
  if (!record) return { declared: NOTHING_DECLARED, record };
  const v = record.data;
  return {
    record,
    declared: {
      regime: v.regime === 'Old' ? 'Old' : 'New',
      previousIncome: num(v.previousIncome),
      previousTds: num(v.previousTds),
      section80C: num(v.section80C),
      nps: num(v.nps),
      health: num(v.healthInsurance),
      homeLoanInterest: num(v.homeLoanInterest),
      rentPaid: num(v.rentPaid),
      metro: v.metro === true,
      other: num(v.otherDeductions),
    },
  };
}

interface TaxInput {
  slip: RawRecord;
  emp: RawRecord;
  contracts: RawRecord[];
  from: string;
  to: string;
  gross: number;
  basic: number;
  hra: number;
  pf: number;
  vpf: number;
  pt: number;
  perquisites: number;
  /** Benefits in kind of a usual month. */
  monthlyPerquisites: number;
  offCycle: boolean;
  /** Allowances a usual month brings on top of the wage. */
  recurring: number;
  lastWage: number;
  structure: RawRecord | null;
  noPf: boolean;
  checks: string[];
}
/**
 * Tax to deduct this month: what was paid since April, this month, and the usual pay for the months
 * left. Pay that comes once (bonus, overtime, encashment) is counted once.
 */
async function yearTax(cu: CU, i: TaxInput): Promise<{ tds: number; basis: string }> {
  const orgId = cu.org.id;
  const start = yearStart(i.to);
  const year = taxYear(i.to);
  const { declared, record } = await declarationOf(orgId, i.emp.id, year);

  // Payslips of earlier months this year, and others already approved for this month.
  const paid = new Map<number, Values[]>();
  let drafts = 0;
  let pfShort = 0;
  for (const p of await rawRecords(orgId, 'Payslip', eqData('employee', i.emp.id), 500)) {
    if (p.id === i.slip.id) continue;
    const done = ['Approved', 'Paid', 'On Hold'].includes(str(p.data.status));
    const period = await periodOf(orgId, p);
    if (!period.to || period.to < start || period.from > i.to || (period.from >= i.from && !done)) continue;
    if (!done) drafts++;
    const v = await slipValues(cu, p);
    const m = monthsBetween(start, period.to);
    paid.set(m, [...(paid.get(m) ?? []), v]);
    // Paid on the old ceiling, before the new one was known here.
    if (done && p.data.noPf !== true && !num(p.data.pfCeiling)) pfShort += providentFund(num(v.basic), pfCeiling(period.from, period.to)).employee - num(v.pfEmployee);
  }
  if (pfShort > 0) i.checks.push(`PF on earlier payslips used the old wage limit: ₹${pfShort} short for the employee and the same for the employer. Ask your accountant how to pay it`);
  const before = [...paid.values()].flat();
  const sum = (f: (v: Values) => number) => before.reduce((s, v) => s + f(v), 0);

  const now = monthsBetween(start, i.to);
  const leaves = str(i.emp.data.lastWorkingDay);
  const end = leaves && leaves < i.to ? now : leaves && monthsBetween(start, leaves) < 11 ? monthsBetween(start, leaves) : 11;
  // The usual pay of a month still to come: the contract then, or today's.
  const monthPay = (m: number) => {
    const first = new Date(Date.UTC(Number(start.slice(0, 4)), 3 + m, 1)).toISOString().slice(0, 10);
    const c = onDay(i.contracts.filter((x) => str(x.data.status) !== 'Cancelled' && str(x.data.status) !== 'Draft'), first);
    let wage = num(c?.data.wage) || i.lastWage;
    if (leaves && m === monthsBetween(start, leaves)) wage *= Math.min(1, Number(leaves.slice(8, 10)) / 30);
    const basic = wage * pctOf(i.structure, 'basicPct', 50);
    const mid = `${first.slice(0, 8)}28`;
    return { gross: wage + i.recurring, basic, hra: basic * pctOf(i.structure, 'hraPct', 40), pf: i.noPf ? 0 : providentFund(basic, pfCeiling(first, mid)).employee + (basic * num(i.emp.data.vpfPct)) / 100 };
  };

  // Months worked here this year with no payslip, e.g. when payroll moved here in September. Unless the
  // declaration gives those amounts, they count at the usual pay with their share of tax deducted.
  const joined = str(i.emp.data.dateOfJoining) || str(i.contracts[0]?.data.startDate) || i.from;
  const firstMonth = Math.max(0, joined > start ? monthsBetween(start, joined) : 0);
  const gaps: number[] = [];
  for (let m = firstMonth; m < now; m++) if (!paid.has(m)) gaps.push(m);
  const given = declared.previousIncome > 0 || declared.previousTds > 0;
  const estimated = given ? [] : gaps;
  if (estimated.length) i.checks.push(`No payslip here for ${estimated.length} earlier month(s) this tax year: pay and tax for them are estimated. Enter the real amounts in a tax declaration for ${year}`);
  else if (!gaps.length && !given && joined > start && !record) i.checks.push(`Joined during ${year}: ask for the pay and tax from the previous employer and enter them in a tax declaration`);

  // An off-cycle payslip before the month's salary is approved: that salary is still to come.
  const expected = [...estimated, ...(i.offCycle && !paid.has(now) && end >= now ? [now] : []), ...Array.from({ length: Math.max(0, end - now) }, (_, k) => now + 1 + k)].map(monthPay);
  const all = (f: (x: ReturnType<typeof monthPay>) => number) => expected.reduce((s, x) => s + f(x), 0);
  const pay: YearPay = {
    income: sum((v) => num(v.gross) + num(v.perquisites)) + i.gross + i.perquisites + all((x) => x.gross + i.monthlyPerquisites),
    basic: sum((v) => num(v.basic)) + i.basic + all((x) => x.basic),
    hra: sum((v) => num(v.hra)) + i.hra + all((x) => x.hra),
    employeePf: sum((v) => num(v.pfEmployee) + num(v.vpf)) + i.pf + i.vpf + all((x) => x.pf),
    professionalTax: sum((v) => num(v.professionalTax)) + i.pt * (1 + expected.length),
  };
  const born = str(i.emp.data.dateOfBirth);
  const age = born ? Number(start.slice(0, 4)) + 1 - Number(born.slice(0, 4)) - (born.slice(5) > '03-31' ? 1 : 0) : 0;
  const t = monthlyTds(pay, declared, { day: i.to, deducted: sum((v) => num(v.tds)), monthsLeft: 1 + expected.length, hasPan: Boolean(str(i.emp.data.pan)), age });

  if (t.noPan) i.checks.push('No PAN: tax is taken at 20%, or the normal rate when higher');
  if (drafts) i.checks.push(`${drafts} earlier payslip(s) this tax year are not approved yet: the tax here counts on them`);
  if (i.to > RATES_CHECKED_TO) i.checks.push(`Income tax rates for ${year} have not been checked: last year’s are used`);
  if (declared.regime === 'Old' && Number(i.to.slice(5, 7)) <= 3 && record?.data.status !== 'Proofs Accepted') i.checks.push('Tax declaration: the proofs are not accepted yet');
  const inr = (n: number) => Math.round(n).toLocaleString('en-IN');
  return { tds: t.month, basis: `${declared.regime} regime ${year}: tax ₹${inr(t.annualTax)} on ₹${inr(t.taxable)} for the year, over ${1 + expected.length} month(s)${sum((v) => num(v.tds)) + declared.previousTds > 0 ? ` after ₹${inr(sum((v) => num(v.tds)) + declared.previousTds)} deducted` : ''}` };
}

async function replaceChildren(cu: CU, object: string, slipId: string, rows: Values[]) {
  const { getDb } = await import('@/lib/db');
  const { records } = await import('@/lib/db/schema');
  const { inArray } = await import('drizzle-orm');
  const old = await rawRecords(cu.org.id, object, eqData('payslip', slipId), 1000);
  if (old.length) await (await getDb()).update(records).set({ isDeleted: true }).where(inArray(records.id, old.map((o) => o.id)));
  for (const r of rows) await hrSave(cu, object, null, { ...r, payslip: slipId });
}

/** Payslip values with the formulas worked out (gross, PF, ESI, net, company cost). */
export async function slipValues(cu: CU, slip: RawRecord) {
  const obj = await describeObject(cu.org.id, 'Payslip');
  const { calculatedValues } = await import('@/lib/data/records');
  return obj ? await calculatedValues(cu, obj, slip.id, slip.data) : slip.data;
}

/* ------------------------------------------------------------------ */
/* Pay runs                                                            */
/* ------------------------------------------------------------------ */

export async function runSlips(orgId: string, runId: string) {
  return (await rawRecords(orgId, 'Payslip', eqData('payrollRun', runId), 5000)).sort((a, b) => a.name.localeCompare(b.name));
}

/** The employee's other payslips whose run covers any of these days. */
async function otherSlips(orgId: string, employeeId: string, notId: string | null, from: string, to: string) {
  const out: { slip: RawRecord; run: RawRecord }[] = [];
  for (const slip of await rawRecords(orgId, 'Payslip', eqData('employee', employeeId), 1000)) {
    if (slip.id === notId) continue;
    const at = await periodOf(orgId, slip);
    if (at.run && at.from <= to && at.to >= from) out.push({ slip, run: at.run });
  }
  return out;
}
/** The regular payslip an employee already has for a run's period. None for an off-cycle run, which may always be added. */
export async function regularSlip(orgId: string, employeeId: string, run: RawRecord, notId: string | null) {
  if (run.data.runType === 'Off-cycle') return null;
  return (await otherSlips(orgId, employeeId, notId, str(run.data.periodStart), str(run.data.periodEnd))).find((x) => x.run.data.runType !== 'Off-cycle') ?? null;
}

/** Payslips for everyone in the run's group (department, job position, structure type) who has none yet, computed. */
export async function generatePayslips(cu: CU, runId: string): Promise<Result> {
  const orgId = cu.org.id;
  const run = await rawRecord(orgId, 'PayrollRun', runId);
  if (!run) return { ok: false, error: 'Payroll run not found' };
  if (!['Draft', 'Processing', ''].includes(str(run.data.status))) return { ok: false, error: `The run is ${str(run.data.status)}` };
  const from = str(run.data.periodStart);
  const to = str(run.data.periodEnd);
  if (!from || !to || to < from) return { ok: false, error: 'Set the period first' };
  const have = new Set((await runSlips(orgId, runId)).map((p) => str(p.data.employee)));
  let made = 0;
  const skipped: string[] = [];
  const paidAlready: string[] = [];
  const offCycle = run.data.runType === 'Off-cycle';
  const waiting = new Set<unknown>();
  if (offCycle) {
    for (const i of await rawRecords(orgId, 'PayslipInput', undefined, 50000)) if ((i.data.status === 'Pending' || !str(i.data.status)) && !isId(i.data.payslip) && (!str(i.data.forMonth) || str(i.data.forMonth) <= to)) waiting.add(i.data.employee);
    for (const c of await rawRecords(orgId, 'ExpenseClaim', undefined, 50000)) if (c.data.status === 'Approved' && c.data.reimburseVia === 'Next Payslip' && !isId(c.data.payslip)) waiting.add(c.data.employee);
  }
  // A department's run takes its sub-departments too.
  let deps: Set<unknown> | null = null;
  if (isId(run.data.department)) {
    const all = await rawRecords(orgId, 'Department', undefined, 5000);
    deps = new Set([run.data.department]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const d of all)
        if (!deps.has(d.id) && deps.has(d.data.parentDepartment)) {
          deps.add(d.id);
          grew = true;
        }
    }
  }
  for (const e of await employees(orgId)) {
    if (have.has(e.id) || (offCycle && !waiting.has(e.id))) continue;
    const joined = str(e.data.dateOfJoining);
    const left = str(e.data.lastWorkingDay);
    if ((joined && joined > to) || (left && left < from)) continue;
    if (!isCurrent(e, from) && !(left && left >= from)) continue;
    if (deps && !deps.has(e.data.department)) continue;
    if (isId(run.data.jobPosition) && e.data.jobPosition !== run.data.jobPosition) continue;
    const cs = await contractsIn(orgId, e.id, from, to);
    if (str(run.data.structureType)) {
      const st = cs.length ? (await structureOf(orgId, cs[cs.length - 1].data.salaryStructure)).structure : null;
      if (str(st?.data.structureType) !== str(run.data.structureType)) continue;
    }
    if (!cs.length && !(num(e.data.ctc) > 0)) {
      skipped.push(e.name);
      continue;
    }
    // One at a time per employee, so two runs started together can't both pay the month.
    const id = await withLock(`payslip:${orgId}:${e.id}`, async () => {
      const other = await regularSlip(orgId, e.id, run, null);
      if (other) paidAlready.push(`${e.name} (${other.slip.name} in ${other.run.name})`);
      return other ? null : (await hrSave(cu, 'Payslip', null, { employee: e.id, payrollRun: runId, workingDays: 0, paidDays: 0, basic: 0, status: 'Draft' })).id;
    });
    if (!id) continue;
    const r = await computePayslip(cu, id);
    if (!r.ok) skipped.push(`${e.name}: ${r.error}`);
    made++;
  }
  if (made) await hrSave(cu, 'PayrollRun', runId, { status: 'Processing' });
  const some = (l: string[]) => `${l.slice(0, 5).join(', ')}${l.length > 5 ? ` and ${l.length - 5} more` : ''}`;
  if (!made && offCycle && !skipped.length) return { ok: true, message: 'Nothing to pay off-cycle: no inputs or expense claims are waiting. Add a payslip input first, then generate' };
  return { ok: true, message: `${made} payslip(s) computed${paidAlready.length ? `; left out, already on a payslip for this period: ${some(paidAlready)}` : ''}${skipped.length ? `; not paid (no contract or CTC): ${some(skipped)}` : ''}` };
}

export async function recomputeRun(cu: CU, runId: string): Promise<Result> {
  let n = 0;
  const errs: string[] = [];
  for (const p of await runSlips(cu.org.id, runId)) {
    if (p.data.status !== 'Draft') continue;
    const r = await computePayslip(cu, p.id);
    if (r.ok) n++;
    else errs.push(r.error);
  }
  return errs.length && !n ? { ok: false, error: errs[0] } : { ok: true, message: `${n} payslip(s) recomputed${errs.length ? `; ${errs.length} could not be` : ''}` };
}

interface Totals {
  gross: number;
  net: number;
  pfEmp: number;
  pfEr: number;
  pfCharges: number;
  esiEmp: number;
  esiEr: number;
  pt: number;
  tds: number;
  other: number;
  reimb: number;
}
export async function runTotals(cu: CU, runId: string, statuses: string[]): Promise<{ totals: Totals; slips: { slip: RawRecord; v: Values }[] }> {
  const t: Totals = { gross: 0, net: 0, pfEmp: 0, pfEr: 0, pfCharges: 0, esiEmp: 0, esiEr: 0, pt: 0, tds: 0, other: 0, reimb: 0 };
  const slips: { slip: RawRecord; v: Values }[] = [];
  for (const p of await runSlips(cu.org.id, runId)) {
    if (!statuses.includes(str(p.data.status))) continue;
    const v = await slipValues(cu, p);
    slips.push({ slip: p, v });
    t.gross += num(v.gross);
    t.net += num(v.netPay);
    t.pfEmp += num(v.pfEmployee) + num(v.vpf);
    t.pfCharges += num(v.pfCharges);
    t.pfEr += num(v.pfEmployer);
    t.esiEmp += num(v.esiEmployee);
    t.esiEr += num(v.esiEmployer);
    t.pt += num(v.professionalTax);
    t.tds += num(v.tds);
    t.other += num(v.otherDeductions);
    t.reimb += num(v.reimbursements);
  }
  for (const k of Object.keys(t) as (keyof Totals)[]) t[k] = round2(t[k]);
  return { totals: t, slips };
}

/** Does all of it or nothing, and turns a refusal into a message. */
async function settle(fn: () => Promise<Result>): Promise<Result> {
  try {
    return await inTransaction(fn);
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors ?? {}).join('; ') || e.message };
    reportError('payroll', e, 'pay run step');
    return { ok: false, error: 'Nothing was changed: the journal entry could not be posted. Try again, and tell your accountant if it keeps failing' };
  }
}
const NOT_POSTED = 'Nothing was changed: the journal entry could not be posted. Load the accounting setup in Settings → Finance, then try again';

/** Approves the draft payslips of a run and posts the payroll journal entry, both or neither. */
export async function approveRun(cu: CU, runId: string): Promise<Result> {
  const orgId = cu.org.id;
  return settle(() => withLock(`payrun:${runId}`, async () => {
    const run = await rawRecord(orgId, 'PayrollRun', runId);
    if (!run) return { ok: false, error: 'Payroll run not found' };
    if (['Approved', 'Paid'].includes(str(run.data.status))) return { ok: false, error: `The run is already ${str(run.data.status).toLowerCase()}` };
    const slips = await runSlips(orgId, runId);
    if (!slips.length) return { ok: false, error: 'The run has no payslips' };
    const drafts = slips.filter((p) => p.data.status === 'Draft');
    const names = (l: RawRecord[]) => `${l.map((p) => p.name).slice(0, 3).join(', ')}${l.length > 3 ? '…' : ''}`;
    const stale = drafts.filter((p) => p.data.outdated === true);
    if (stale.length) return { ok: false, error: `${stale.length} payslip(s) need recomputing first (leave or inputs changed): ${names(stale)}` };
    const noPt = drafts.filter((p) => str(p.data.checks).includes(PT_MISSING));
    if (noPt.length) return { ok: false, error: `${noPt.length} payslip(s) are for a state whose professional tax is not set up: ${names(noPt)}. See their checks, then recompute` };
    for (const p of drafts) await hrSave(cu, 'Payslip', p.id, { status: 'Approved' });
    await hrSave(cu, 'PayrollRun', runId, { status: 'Approved' });
    const { totals: t } = await runTotals(cu, runId, ['Approved', 'Paid', 'On Hold']);
    const { post, undo } = await import('@/lib/finance/posting');
    const ref = run.name;
    // The run was open, so an entry still standing is from before it was corrected.
    await undo(cu, `PayrollRun:${runId}`);
    const je = await post((await adminContext(orgId)) ?? cu, {
      source: `PayrollRun:${runId}`,
      entryDate: str(run.data.periodEnd) || isoDay(),
      journal: 'Payroll',
      reference: ref,
      narration: `Payroll ${ref}`,
      lines: [
        { account: ACCOUNT.salaries, debit: t.gross, description: 'Gross salaries' },
        { account: ACCOUNT.employerContributions, debit: round2(t.pfEr + t.pfCharges + t.esiEr), description: 'Employer PF, PF charges and ESI' },
        { account: ACCOUNT.employeePayable, debit: t.reimb, description: 'Expense claims paid with salaries' },
        { account: ACCOUNT.pfPayable, credit: round2(t.pfEmp + t.pfEr + t.pfCharges) },
        { account: ACCOUNT.esiPayable, credit: round2(t.esiEmp + t.esiEr) },
        { account: ACCOUNT.ptPayable, credit: t.pt },
        { account: ACCOUNT.tdsPayable, credit: t.tds },
        { account: ACCOUNT.payrollDeductions, credit: t.other },
        { account: ACCOUNT.salaryPayable, credit: t.net },
      ],
    });
    if (!je && t.gross + t.reimb > 0) throw new RecordError(NOT_POSTED);
    return { ok: true, message: `${drafts.length} payslip(s) approved; net pay ₹${t.net}${je ? ', journal entry posted' : ''}` };
  }));
}

/** Takes an approved run back to draft to be corrected: its journal entry is cancelled, and approving posts a new one. */
export async function reopenRun(cu: CU, runId: string): Promise<Result> {
  const orgId = cu.org.id;
  return settle(() => withLock(`payrun:${runId}`, async () => {
    const run = await rawRecord(orgId, 'PayrollRun', runId);
    if (!run) return { ok: false, error: 'Payroll run not found' };
    const slips = await runSlips(orgId, runId);
    if (run.data.status === 'Paid' || slips.some((p) => p.data.status === 'Paid')) return { ok: false, error: 'Salaries of this run are already paid. Put the difference right with a payslip input on the next payslip, or in an off-cycle run' };
    if (run.data.status !== 'Approved') return { ok: false, error: 'The run is not approved, so it can be changed as it is' };
    await (await import('@/lib/finance/posting')).undo(cu, `PayrollRun:${runId}`);
    const held = slips.filter((p) => p.data.status === 'On Hold').length;
    for (const p of slips) if (['Approved', 'On Hold'].includes(str(p.data.status))) await hrSave(cu, 'Payslip', p.id, { status: 'Draft', outdated: true });
    await hrSave(cu, 'PayrollRun', runId, { status: 'Processing' });
    return { ok: true, message: `The run is open again and its journal entry cancelled. Correct it, recompute, then approve${held ? `. ${held} payslip(s) were on hold: hold them again after approving` : ''}` };
  }));
}

/** Holds back the payment of an approved payslip, or releases it. What is owed stays in Salary Payable. */
export async function holdPayslip(cu: CU, slipId: string, hold: boolean): Promise<Result> {
  const slip = await rawRecord(cu.org.id, 'Payslip', slipId);
  if (!slip) return { ok: false, error: 'Payslip not found' };
  return settle(() => withLock(`payrun:${str(slip.data.payrollRun)}`, async () => {
    const now = await rawRecord(cu.org.id, 'Payslip', slipId);
    if (now?.data.status !== (hold ? 'Approved' : 'On Hold')) return { ok: false, error: hold ? 'Only an approved payslip that is not paid yet can be held' : 'The payslip is not on hold' };
    await hrSave(cu, 'Payslip', slipId, { status: hold ? 'On Hold' : 'Approved' });
    return { ok: true, message: hold ? `${slip.name} is on hold: it is left out of the payment and the bank file` : `${slip.name} is released: pay it from its payroll run` };
  }));
}

/** Pays the approved payslips of a run: inputs applied, expense claims reimbursed, payment posted. Held payslips are paid later, once released. */
export async function payRun(cu: CU, runId: string, input: { paidOn?: string; reference?: string }): Promise<Result> {
  const orgId = cu.org.id;
  return settle(() => withLock(`payrun:${runId}`, async () => {
    const run = await rawRecord(orgId, 'PayrollRun', runId);
    if (!run) return { ok: false, error: 'Payroll run not found' };
    if (!['Approved', 'Paid'].includes(str(run.data.status))) return { ok: false, error: 'Approve the run first' };
    const day = /^\d{4}-\d{2}-\d{2}$/.test(str(input.paidOn)) ? str(input.paidOn) : isoDay();
    const { totals: t, slips } = await runTotals(cu, runId, ['Approved']);
    if (!slips.length) return { ok: false, error: run.data.status === 'Paid' ? 'Every payslip is paid, or still on hold' : 'No payslip is ready to pay: release those on hold first' };
    for (const { slip } of slips) {
      await hrSave(cu, 'Payslip', slip.id, { status: 'Paid', paidOn: day, paymentReference: str(input.reference) || undefined });
      for (const i of await rawRecords(orgId, 'PayslipInput', eqData('payslip', slip.id), 200)) await hrSave(cu, 'PayslipInput', i.id, { status: 'Applied' });
      for (const c of await rawRecords(orgId, 'ExpenseClaim', eqData('payslip', slip.id), 200)) await hrSave(cu, 'ExpenseClaim', c.id, { status: 'Reimbursed', reimbursedOn: day });
    }
    if (run.data.status !== 'Paid') await hrSave(cu, 'PayrollRun', runId, { status: 'Paid', payDate: day });
    const { entryForSource, post } = await import('@/lib/finance/posting');
    // Payslips released later are a payment of their own.
    const first = `PayrollRunPaid:${runId}`;
    const je = await post((await adminContext(orgId)) ?? cu, {
      source: (await entryForSource(orgId, first)) ? `${first}:${slips[0].slip.id}` : first,
      entryDate: day,
      journal: 'Bank',
      reference: run.name,
      narration: `Salaries paid for ${run.name}${str(input.reference) ? ` (UTR ${str(input.reference)})` : ''}`,
      lines: [
        { account: ACCOUNT.salaryPayable, debit: t.net },
        { account: ACCOUNT.bank, credit: t.net },
      ],
    });
    if (!je && t.net > 0) throw new RecordError(NOT_POSTED);
    const held = (await runSlips(orgId, runId)).filter((p) => p.data.status === 'On Hold').length;
    return { ok: true, message: `${slips.length} payslip(s) paid, ₹${t.net}${je ? '; payment posted' : ''}${held ? `; ${held} still on hold` : ''}` };
  }));
}

/**
 * The monthly PF return (ECR 2.0 text file) for the EPFO employer portal: one member a line, whole
 * rupees, fields separated by #~#. Members without a UAN are left out and named.
 */
export async function pfReturn(cu: CU, runId: string): Promise<{ text: string; missing: string[]; members: number; name: string } | null> {
  const orgId = cu.org.id;
  const run = await rawRecord(orgId, 'PayrollRun', runId);
  if (!run || !['Approved', 'Paid'].includes(str(run.data.status))) return null;
  const rows: string[] = [];
  const missing: string[] = [];
  for (const { slip, v } of (await runTotals(cu, runId, ['Approved', 'Paid', 'On Hold'])).slips) {
    if (!(num(v.pfEmployee) > 0)) continue;
    const e = await rawRecord(orgId, 'Employee', slip.data.employee);
    const uan = decryptValue(e?.data.uan).replace(/\s/g, '');
    if (!/^\d{12}$/.test(uan)) {
      missing.push(e?.name ?? slip.name);
      continue;
    }
    const wages = Math.round(Math.min(num(v.basic), num(v.pfCeiling) || 15000));
    const eps = Math.round(num(v.pfPension));
    rows.push([uan, e!.name.replace(/[^A-Za-z .]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase(), Math.round(num(v.gross)), wages, eps ? wages : 0, wages, Math.round(num(v.pfEmployee) + num(v.vpf)), eps, Math.round(num(v.pfEmployer)) - eps, Math.round(num(v.lopDays)), 0].join('#~#'));
  }
  return { text: rows.length ? rows.join('\r\n') + '\r\n' : '', missing, members: rows.length, name: `pf-ecr-${str(run.data.periodStart).slice(0, 7)}-${run.name.replace(/[^\w-]+/g, '-')}.txt` };
}

const csvCell = (v: unknown) => {
  const s = str(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** The bank's bulk-payment file for an approved run: one row per payslip with the account to pay. */
export async function bankFile(cu: CU, runId: string): Promise<{ csv: string; missing: string[]; name: string } | null> {
  const orgId = cu.org.id;
  const run = await rawRecord(orgId, 'PayrollRun', runId);
  if (!run || !['Approved', 'Paid'].includes(str(run.data.status))) return null;
  const { slips: all } = await runTotals(cu, runId, ['Approved', 'Paid']);
  // Only what is still to pay, so nobody is paid twice; once all are paid, the file is the record of it.
  const open = all.filter((s) => s.slip.data.status === 'Approved');
  const slips = open.length ? open : all;
  const rows = [['Beneficiary Name', 'Account Number', 'IFSC', 'Amount', 'Payment Mode', 'Narration', 'Employee ID', 'Email'].join(',')];
  const missing: string[] = [];
  for (const { slip, v } of slips) {
    const e = await rawRecord(orgId, 'Employee', slip.data.employee);
    const acct = decryptValue(e?.data.bankAccount);
    const ifsc = str(e?.data.ifsc).toUpperCase();
    if (!acct || !ifsc) {
      missing.push(e?.name ?? slip.name);
      continue;
    }
    const amt = round2(num(v.netPay));
    if (!(amt > 0)) continue;
    rows.push([e!.name, acct, ifsc, amt.toFixed(2), amt >= 200000 ? 'RTGS' : 'NEFT', `Salary ${run.name}`, str(e!.data.employeeCode), str(e!.data.workEmail) || str(e!.data.personalEmail)].map(csvCell).join(','));
  }
  await hrSave(cu, 'PayrollRun', runId, { bankFileOn: new Date().toISOString() });
  return { csv: rows.join('\r\n') + '\r\n', missing, name: `salaries-${run.name.replace(/[^\w-]+/g, '-')}.csv` };
}

/* ------------------------------------------------------------------ */
/* Offboarding and simulations                                         */
/* ------------------------------------------------------------------ */

/** Leaving: last day, contract ended, unused encashable leave paid out on the final payslip. */
export async function offboard(cu: CU, empId: string, input: { lastDay: string; reason: string }): Promise<Result & { encashed?: number }> {
  const orgId = cu.org.id;
  const emp = await rawRecord(orgId, 'Employee', empId);
  if (!emp) return { ok: false, error: 'Employee not found' };
  const day = str(input.lastDay);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, error: 'Enter the last working day' };
  const reason = ['Resigned', 'Terminated'].includes(input.reason) ? input.reason : 'Resigned';
  await hrSave(cu, 'Employee', empId, { status: day > isoDay() ? 'On Notice' : reason, lastWorkingDay: day });
  for (const c of await contractsOf(orgId, empId)) {
    if (!['Running', 'Draft'].includes(str(c.data.status))) continue;
    if (str(c.data.startDate) > day) await hrSave(cu, 'EmployeeContract', c.id, { status: 'Cancelled' });
    else if (!str(c.data.endDate) || str(c.data.endDate) > day) await hrSave(cu, 'EmployeeContract', c.id, { endDate: day });
  }
  // Unused encashable leave at basic ÷ 26 a day.
  const cs = await contractsOf(orgId, empId);
  const last = cs.filter((c) => PAYING.includes(str(c.data.status))).pop();
  const { structure } = await structureOf(orgId, last?.data.salaryStructure);
  const dayBasic = last ? (num(last.data.wage) * pctOf(structure, 'basicPct', 50)) / 26 : num(emp.data.ctc) / 12 / 2 / 26;
  let encashed = 0;
  for (const b of await balances(orgId, empId, day)) {
    if (b.type.data.encashable !== true || !(b.left > 0)) continue;
    const amount = round2(b.left * dayBasic);
    encashed += amount;
    await hrSave(cu, 'PayslipInput', null, { employee: empId, inputType: 'Leave Encashment', code: 'LEAVE_ENCASH', category: 'Earning', amount, forMonth: day, status: 'Pending', description: `${b.left} day(s) of ${b.type.name} unused at leaving` });
  }
  return { ok: true, message: `${emp.name} leaves on ${day}${encashed ? `; ₹${round2(encashed)} leave encashment on the final payslip` : ''}`, encashed };
}

export interface Simulation {
  wage: number;
  basic: number;
  hra: number;
  special: number;
  benefits: number;
  gross: number;
  pf: number;
  esi: number;
  pt: number;
  tds: number;
  net: number;
  pfEmployer: number;
  esiEmployer: number;
  perquisite: number;
  costMonthly: number;
  costYearly: number;
}

/** Gross to net and the cost to the company for a monthly wage, a structure and benefits. */
export function simulate(wage: number, s: RawRecord | null, o: { meal?: number; mobile?: number; perquisite?: number; ptState?: string } = {}): Simulation {
  const basic = round2(wage * pctOf(s, 'basicPct', 50));
  const hra = round2(basic * pctOf(s, 'hraPct', 40));
  const special = round2(Math.max(0, wage - basic - hra));
  const benefits = round2(num(o.meal) + num(o.mobile));
  const gross = round2(wage + benefits);
  const today = isoDay();
  const fund = on(s, 'applyPf') ? providentFund(basic, pfCeiling(today, today)) : null;
  const pf = fund?.employee ?? 0;
  const esi = on(s, 'applyEsi') ? esiOf(gross, 0.0075) : 0;
  const esiEr = on(s, 'applyEsi') ? esiOf(gross, 0.0325) : 0;
  const pt = on(s, 'applyPt') && o.ptState ? professionalTax(o.ptState, gross, 4) : 0;
  const perq = num(o.perquisite);
  const year: YearPay = { income: (gross + perq) * 12, basic: basic * 12, hra: hra * 12, employeePf: pf * 12, professionalTax: pt * 12 };
  const tds = on(s, 'applyTds') ? monthlyTds(year, NOTHING_DECLARED, { day: today, deducted: 0, monthsLeft: 12, hasPan: true }).month : 0;
  const net = round2(gross - pf - esi - pt - tds);
  const pfEmployer = pf + (fund?.charges ?? 0);
  const cost = round2(gross + pfEmployer + esiEr);
  return { wage, basic, hra, special, benefits, gross, pf, esi, pt, tds, net, pfEmployer, esiEmployer: esiEr, perquisite: perq, costMonthly: cost, costYearly: round2(cost * 12) };
}

/** The monthly wage whose yearly cost to the company is a given CTC. */
export function wageForCtc(ctc: number, s: RawRecord | null, o: { meal?: number; mobile?: number } = {}) {
  let lo = 0;
  let hi = ctc / 12;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (simulate(mid, s, o).costYearly > ctc) hi = mid;
    else lo = mid;
  }
  return Math.floor(lo);
}

/** Leave requests overlapping a period, for payroll warnings. */
export async function pendingLeaveIn(orgId: string, from: string, to: string) {
  return (await rawRecords(orgId, 'LeaveRequest', undefined, 20000)).filter((r) => r.data.status === 'Submitted' && str(r.data.fromDate) <= to && (str(r.data.toDate) || str(r.data.fromDate)) >= from);
}
