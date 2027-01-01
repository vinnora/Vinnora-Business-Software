/** PAY-01 and PAY-02: income tax over the whole tax year, and provident fund on the limit in force. */
import { beforeAll, describe, expect, it } from 'vitest';
import { objectAccess } from '@/lib/data/access';
import { rawRecords } from '@/lib/finance/system';
import { approveRun, computePayslip, generatePayslips } from '@/lib/hr/payroll';
import { carValue, incomeTax, monthlyTds, NOTHING_DECLARED, pfCeiling, providentFund, taxableIncome, taxYear } from '@/lib/hr/statutory';
import { errorsOf, ledgerOf, save, values, workspace } from './helpers';

const D = '2026-12-31';

describe('PAY-01: tax for a year', () => {
  it.each([
    ['New', 1200000, 0],
    ['New', 1210000, 10400], // relief: tax is the ₹10,000 above the limit, plus cess
    ['New', 1275000, 74100],
    ['New', 1725000, 150800],
    ['New', 2400000, 312000],
    ['New', 5000000, 1123200],
    ['New', 5100000, 1227200], // surcharge with relief
    ['New', 10000000, 2951520],
    ['New', 20000000, 6673680],
    ['New', 60000000, 22854000], // the new regime stops at 25% surcharge
    ['Old', 250000, 0],
    ['Old', 500000, 0],
    ['Old', 500010, 13002], // no relief in the old regime
    ['Old', 1000000, 117000],
    ['Old', 60000000, 25379250],
  ] as const)('%s regime, ₹%i of taxable income: ₹%i', (regime, income, tax) => expect(incomeTax(income, D, regime)).toBe(tax));

  it('uses the age limits of the old regime and the rates of the payslip’s own year', () => {
    expect([incomeTax(1000000, D, 'Old', 65), incomeTax(1000000, D, 'Old', 82)]).toEqual([114400, 104000]);
    expect([incomeTax(1000000, '2025-02-28'), incomeTax(1000000, '2026-02-28')]).toEqual([52000, 0]);
    expect([taxYear('2026-03-31'), taxYear('2026-04-01')]).toEqual(['2025-26', '2026-27']);
  });

  it('caps old-regime deductions and ignores them in the new regime', () => {
    const pay = { income: 1200000, basic: 600000, hra: 240000, employeePf: 36000, professionalTax: 2400 };
    const d = { ...NOTHING_DECLARED, section80C: 200000, health: 25000, rentPaid: 240000, nps: 60000, homeLoanInterest: 0 };
    // 12,00,000 − 50,000 − HRA 1,80,000 − 2,400 − 1,50,000 − 50,000 − 25,000
    expect(taxableIncome(pay, { ...d, regime: 'Old' }, D)).toBe(742600);
    expect(taxableIncome(pay, d, D)).toBe(1125000);
  });

  it('takes at least 20% without a PAN, and nothing when no tax is due', () => {
    const pay = { income: 1500000, basic: 0, hra: 0, employeePf: 0, professionalTax: 0 };
    expect(monthlyTds(pay, NOTHING_DECLARED, { day: D, deducted: 0, monthsLeft: 12, hasPan: false })).toMatchObject({ annualTax: 285000, month: 23750, noPan: true });
    expect(monthlyTds({ ...pay, income: 900000 }, NOTHING_DECLARED, { day: D, deducted: 0, monthsLeft: 12, hasPan: false })).toMatchObject({ month: 0, noPan: false });
  });
});

describe('PAY-02: provident fund', () => {
  it('uses the limit in force, and weighs the month it changed by days', () => {
    expect([pfCeiling('2026-08-01', '2026-08-31'), pfCeiling('2026-09-01', '2026-09-30'), pfCeiling('2026-10-01', '2026-10-31')]).toEqual([15000, 19666.67, 25000]);
    expect([providentFund(40000, 15000).employee, providentFund(40000, 25000).employee, providentFund(12000, 25000).employee]).toEqual([1800, 3000, 1440]);
  });
  it('splits the employer’s share and works out the charges and voluntary PF', () => {
    expect(providentFund(40000, 15000, { voluntaryPct: 5 })).toEqual({ employee: 1800, employer: 1800, pension: 1250, charges: 150, voluntary: 2000 });
    expect(providentFund(40000, 15000, { pension: false }).pension).toBe(0);
  });
  it('values a company car by the year', () => expect([carValue('2026-03-31', 1200, true), carValue('2026-04-30', 1800, true)]).toEqual([2700, 10000]));
});

describe('payslips', () => {
  let w: Awaited<ReturnType<typeof workspace>>;
  beforeAll(async () => {
    w = await workspace();
  });
  const person = async (lastName: string, wage: number, more: Record<string, unknown> = {}) => {
    const id = await save(w.admin, 'Employee', null, { lastName, dateOfJoining: '2025-06-01', pan: 'ABCPE1234F', ...more });
    await save(w.admin, 'EmployeeContract', null, { employee: id, name: lastName, wage, startDate: '2025-06-01', status: 'Running' });
    return id;
  };
  const bonus = (employee: string, amount: number, forMonth: string) => save(w.admin, 'PayslipInput', null, { employee, inputType: 'Bonus', amount, forMonth, status: 'Pending' });
  const department = (name: string) => save(w.admin, 'Department', null, { name });
  const run = async (month: string, dep: string, approve = true) => {
    const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
    const id = await save(w.admin, 'PayrollRun', null, { name: `${month} ${dep.slice(0, 4)}`, periodStart: `${month}-01`, periodEnd: end, department: dep });
    expect((await generatePayslips(w.admin, id)).ok).toBe(true);
    if (approve) expect((await approveRun(w.admin, id)).ok).toBe(true);
    const slips = (await rawRecords(w.orgId, 'Payslip')).filter((p) => p.data.payrollRun === id);
    return { id, slip: await values(w.admin, 'Payslip', slips[0].id), slipId: slips[0].id };
  };

  it('₹80,000 a month with a one-time ₹1,00,000 bonus pays no tax', async () => {
    const dep = await department('A');
    await bonus(await person('Nair', 80000, { department: dep }), 100000, '2026-12-15');
    const { slip } = await run('2026-12', dep, false);
    expect(slip).toMatchObject({ gross: 180000, tds: 0 });
    expect(slip.checks).toContain('estimated');
  });

  it('over twelve payslips, with a bonus in one, deducts exactly the year’s tax', async () => {
    const dep = await department('B');
    await bonus(await person('Rao', 150000, { department: dep }), 100000, '2026-12-15');
    const tds: number[] = [];
    for (const m of ['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03']) tds.push(Number((await run(m, dep)).slip.tds));
    expect(tds[0]).toBe(12567); // 1,50,800 over 12 months
    expect(tds.reduce((a, b) => a + b, 0)).toBe(171600); // tax on 19,00,000 − 75,000
  }, 180000);

  it('counts pay and tax from before, once declared, and recomputes the draft', async () => {
    const dep = await department('C');
    const employee = await person('Iyer', 150000, { department: dep, dateOfJoining: '2026-12-01' });
    const r = await run('2026-12', dep, false);
    expect(r.slip).toMatchObject({ tds: 0 }); // only four months’ pay so far: no tax
    await save(w.admin, 'TaxDeclaration', null, { employee, taxYear: '2026-27', previousIncome: 1200000, previousTds: 100000 });
    expect((await values(w.admin, 'Payslip', r.slipId)).outdated).toBe(true);
    await computePayslip(w.admin, r.slipId);
    expect((await values(w.admin, 'Payslip', r.slipId)).tds).toBe(12700); // (1,50,800 − 1,00,000) ÷ 4
    expect(await errorsOf(save(w.admin, 'TaxDeclaration', null, { employee, taxYear: '2026-27' }))).toHaveProperty('taxYear');
    expect(await errorsOf(save(w.admin, 'TaxDeclaration', null, { employee, taxYear: '2026' }))).toHaveProperty('taxYear');
  });

  it('August uses ₹15,000 and October ₹25,000, and the payroll entry balances with the charges', async () => {
    const dep = await department('D');
    await person('Das', 80000, { department: dep, vpfPct: 5 });
    const aug = await run('2026-08', dep);
    expect(aug.slip).toMatchObject({ pfEmployee: 1800, pfEmployer: 1800, pfPension: 1250, pfCharges: 150, vpf: 2000, netPay: 80000 - 1800 - 2000, companyCost: 81950 });
    const oct = await run('2026-10', dep);
    expect(oct.slip).toMatchObject({ pfEmployee: 3000, pfEmployer: 3000, pfCharges: 250 });
    const { entries, by } = await ledgerOf(w.orgId, 'PayrollRun', aug.id);
    expect(entries).toBe(1);
    expect(Math.round(Object.values(by).reduce((a, b) => a + b, 0))).toBe(0);
    expect(by[2330]).toBe(-(1800 + 2000 + 1800 + 150));
  });

  it('keeps tax declarations from people outside HR', async () => {
    const staff = await w.person('Standard User');
    expect(objectAccess(staff, 'TaxDeclaration').read).toBe(false);
    expect(objectAccess(w.admin, 'TaxDeclaration').edit).toBe(true);
  });
});
