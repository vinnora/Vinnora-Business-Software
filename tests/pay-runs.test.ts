/** PAY-04 to PAY-08: one salary a month, shift days, professional tax by state, corrections and held payslips, the PF return. */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { orgs } from '@/lib/db/schema';
import { rawRecords, type CU } from '@/lib/finance/system';
import { eqData } from '@/lib/inventory/stock';
import { approveRun, bankFile, computePayslip, generatePayslips, holdPayslip, payRun, pfReturn, professionalTax, recomputeRun, reopenRun } from '@/lib/hr/payroll';
import { errorsOf, ledgerOf, save, values, workspace } from './helpers';

let w: Awaited<ReturnType<typeof workspace>>;
beforeAll(async () => {
  w = await workspace();
});

const department = (name: string) => save(w.admin, 'Department', null, { name });
const person = async (lastName: string, wage: number, more: Record<string, unknown> = {}) => {
  const id = await save(w.admin, 'Employee', null, { lastName, dateOfJoining: '2025-06-01', pan: 'ABCPE1234F', ...more });
  await save(w.admin, 'EmployeeContract', null, { employee: id, name: lastName, wage, startDate: '2025-06-01', status: 'Running' });
  return id;
};
const newRun = (dep: string, more: Record<string, unknown> = {}) => save(w.admin, 'PayrollRun', null, { name: `Nov ${dep.slice(0, 4)}`, periodStart: '2026-11-01', periodEnd: '2026-11-30', department: dep, ...more });
const slipsOf = (run: string) => rawRecords(w.orgId, 'Payslip', eqData('payrollRun', run));
const message = (r: { ok: boolean; message?: string; error?: string }) => r.message ?? r.error ?? '';

/** What the payroll and its payments left in Salary Payable for these runs: what is still owed. */
async function owed(run: string) {
  const codes = new Map((await rawRecords(w.orgId, 'LedgerAccount')).map((a) => [a.id, String(a.data.code)]));
  const entries = new Set((await rawRecords(w.orgId, 'JournalEntry')).filter((e) => e.data.status === 'Posted' && String(e.data.source).includes(run)).map((e) => e.id));
  const salary = codes.size ? (await rawRecords(w.orgId, 'JournalLine')).filter((l) => entries.has(String(l.data.journalEntry)) && codes.get(String(l.data.account)) === SALARY) : [];
  return Math.round(salary.reduce((s, l) => s + Number(l.data.credit ?? 0) - Number(l.data.debit ?? 0), 0) * 100) / 100;
}
let SALARY = '';
beforeAll(async () => {
  SALARY = (await import('@/lib/finance/chart')).ACCOUNT.salaryPayable;
});

describe('PAY-04: one salary a month', () => {
  it('leaves out an employee already on a payslip for the period, and says so', async () => {
    const dep = await department('Once');
    const e = await person('Once', 50000, { department: dep });
    const first = await newRun(dep);
    const second = await newRun(dep);
    // Started together: only one may pay.
    const both = await Promise.all([generatePayslips(w.admin, first), generatePayslips(w.admin, second)]);
    expect((await slipsOf(first)).length + (await slipsOf(second)).length).toBe(1);
    expect(both.map(message).join()).toContain('already on a payslip for this period');
    const empty = (await slipsOf(first)).length ? second : first;
    expect(await errorsOf(save(w.admin, 'Payslip', null, { payrollRun: empty, employee: e, workingDays: 20, paidDays: 20, basic: 1 }))).toHaveProperty('employee');
  });

  it('an off-cycle run pays only the waiting bonus, without the salary or PF again', async () => {
    const dep = await department('Bonus');
    const e = await person('Bonus', 50000, { department: dep });
    await person('Nothing', 50000, { department: dep });
    const run = await newRun(dep);
    await generatePayslips(w.admin, run);
    await approveRun(w.admin, run);
    await save(w.admin, 'PayslipInput', null, { employee: e, inputType: 'Bonus', amount: 15000, forMonth: '2026-11-20', status: 'Pending' });
    const off = await newRun(dep, { runType: 'Off-cycle' });
    expect(message(await generatePayslips(w.admin, off))).toContain('1 payslip(s) computed');
    const [slip] = await slipsOf(off);
    expect(await values(w.admin, 'Payslip', slip.id)).toMatchObject({ employee: e, basic: 0, gross: 15000, pfEmployee: 0, esiEmployee: 0, netPay: 15000 });
    expect((await approveRun(w.admin, off)).ok).toBe(true);
  });
});

describe('PAY-05: the day a shift counts for', () => {
  it('counts shifts at 00:15, 05:00 and 22:00 on the day they start in India', async () => {
    const dep = await department('Shifts');
    const e = await person('Shift', 50000, { department: dep });
    const clock = (checkIn: string, checkOut: string) => save(w.admin, 'Attendance', null, { employee: e, checkIn, checkOut });
    await clock('2026-11-02T18:45:00Z', '2026-11-03T02:45:00Z'); // 3 Nov 00:15
    await clock('2026-11-03T23:30:00Z', '2026-11-04T07:30:00Z'); // 4 Nov 05:00
    await clock('2026-11-05T16:30:00Z', '2026-11-06T00:30:00Z'); // 5 Nov 22:00 to 6 Nov 06:00
    await clock('2026-10-31T19:00:00Z', '2026-11-01T01:00:00Z'); // Sunday 1 Nov 00:30: all overtime
    const run = await newRun(dep);
    await generatePayslips(w.admin, run);
    const v = await values(w.admin, 'Payslip', (await slipsOf(run))[0].id);
    const days = String(v.checks);
    expect(days).toContain('No attendance and no leave on 18 working day(s)'); // 21 weekdays less the three worked
    expect(days).toContain('2026-11-02, 2026-11-06');
    expect(v).toMatchObject({ overtimeHours: 6, paidDays: 21 });
  });
});

describe('PAY-06: professional tax where people work', () => {
  const as = async (hr: Record<string, unknown>): Promise<CU> => {
    const [o] = await w.db.select().from(orgs).where(eq(orgs.id, w.orgId));
    return { ...w.admin, org: { ...w.admin.org, settings: { ...o.settings, hr } } } as CU;
  };
  it('two states in one run each get their own tax, and the slab in force on the day', async () => {
    const dep = await department('States');
    const a = await person('Bengaluru', 30000, { department: dep, workState: 'Karnataka' });
    const b = await person('Kolkata', 30000, { department: dep, workState: 'West Bengal' });
    const run = await newRun(dep);
    await generatePayslips(w.admin, run);
    const pt = new Map(await Promise.all((await slipsOf(run)).map(async (s) => [s.data.employee, (await values(w.admin, 'Payslip', s.id)).professionalTax] as const)));
    expect([pt.get(a), pt.get(b)]).toEqual([200, 150]);
    expect([professionalTax('Maharashtra', 30000, 2), professionalTax('Delhi', 30000, 2)]).toEqual([300, 0]);
  });

  it('a state with no slabs here blocks approval until it is marked as having none', async () => {
    const dep = await department('Delhi');
    await person('Delhi', 30000, { department: dep, workState: 'Delhi' });
    const run = await newRun(dep);
    await generatePayslips(w.admin, run);
    expect(message(await approveRun(w.admin, run))).toContain('professional tax is not set up');
    expect((await ledgerOf(w.orgId, 'PayrollRun', run)).entries).toBe(0);
    await recomputeRun(await as({ ptNone: ['Delhi'] }), run);
    expect((await approveRun(w.admin, run)).ok).toBe(true);
  });
});

describe('PAY-07: corrections, held payslips and the ledger', () => {
  it('a reopened run posts again with the corrected amounts', async () => {
    const dep = await department('Redo');
    const e = await person('Redo', 50000, { department: dep });
    const run = await newRun(dep);
    await generatePayslips(w.admin, run);
    await approveRun(w.admin, run);
    const [slip] = await slipsOf(run);
    const before = await values(w.admin, 'Payslip', slip.id);
    expect(await owed(run)).toBe(before.netPay);
    expect(await errorsOf(save(w.admin, 'Payslip', slip.id, { reimbursements: 999 }))).toHaveProperty('reimbursements');
    expect(await errorsOf(save(w.admin, 'PayrollRun', run, { periodEnd: '2026-11-29' }))).toHaveProperty('periodEnd');
    expect((await approveRun(w.admin, run)).ok).toBe(false);

    expect((await reopenRun(w.admin, run)).ok).toBe(true);
    expect(await owed(run)).toBe(0);
    await save(w.admin, 'PayslipInput', null, { employee: e, inputType: 'Bonus', amount: 5000, forMonth: '2026-11-20', status: 'Pending' });
    expect(message(await approveRun(w.admin, run))).toContain('recomputing first');
    await computePayslip(w.admin, slip.id);
    expect((await approveRun(w.admin, run)).ok).toBe(true);
    const after = await values(w.admin, 'Payslip', slip.id);
    expect(after.gross).toBe(Number(before.gross) + 5000);
    expect((await ledgerOf(w.orgId, 'PayrollRun', run)).entries).toBe(1);
    expect(await owed(run)).toBe(after.netPay);
  });

  it('a held payslip stays owed, and is paid once it is released', async () => {
    const dep = await department('Hold');
    for (const n of ['Paid', 'Held']) await person(n, 50000, { department: dep, bankAccount: '123456789012', ifsc: 'HDFC0001234' });
    const run = await newRun(dep);
    await generatePayslips(w.admin, run);
    await approveRun(w.admin, run);
    const [held, other] = await slipsOf(run);
    const net = Number((await values(w.admin, 'Payslip', held.id)).netPay);
    expect((await holdPayslip(w.admin, held.id, true)).ok).toBe(true);
    const rows = async () => (await bankFile(w.admin, run))!.csv.trim().split('\r\n').length - 1;
    expect(await rows()).toBe(1);
    expect(message(await payRun(w.admin, run, { paidOn: '2026-11-30' }))).toContain('1 still on hold');
    expect([(await values(w.admin, 'Payslip', held.id)).status, (await values(w.admin, 'Payslip', other.id)).status]).toEqual(['On Hold', 'Paid']);
    expect(await owed(run)).toBe(net);
    expect((await payRun(w.admin, run, {})).ok).toBe(false);
    expect((await reopenRun(w.admin, run)).ok).toBe(false);

    await holdPayslip(w.admin, held.id, false);
    expect(await rows()).toBe(1); // only the released one: nobody is paid twice
    expect((await payRun(w.admin, run, { paidOn: '2026-12-05' })).ok).toBe(true);
    expect((await values(w.admin, 'Payslip', held.id)).status).toBe('Paid');
    expect(await owed(run)).toBe(0);
  });

  it('approves nothing when the month is locked and the entry can’t be posted', async () => {
    const dep = await department('Locked');
    await person('Locked', 50000, { department: dep });
    const run = await save(w.admin, 'PayrollRun', null, { name: 'Locked', periodStart: '2026-05-01', periodEnd: '2026-05-31', department: dep });
    await generatePayslips(w.admin, run);
    const [o] = await w.db.select().from(orgs).where(eq(orgs.id, w.orgId));
    await w.db.update(orgs).set({ settings: { ...o.settings, finance: { ...o.settings?.finance, lockDates: { all: '2026-06-30' } } } as never }).where(eq(orgs.id, w.orgId));
    const locked = { ...w.admin, org: { ...w.admin.org, settings: { ...o.settings, finance: { ...o.settings?.finance, lockDates: { all: '2026-06-30' } } } } } as CU;
    const r = await approveRun(locked, run);
    await w.db.update(orgs).set({ settings: o.settings }).where(eq(orgs.id, w.orgId));
    expect(r.ok).toBe(false);
    expect((await slipsOf(run))[0].data.status).toBe('Draft');
  });
});

describe('PAY-08: the PF return', () => {
  it('writes one line a member, and names those without a UAN', async () => {
    const dep = await department('PF');
    await person('Sen', 80000, { firstName: 'Asha', department: dep, uan: '100123456789', vpfPct: 5 });
    await person('NoUan', 20000, { department: dep });
    const run = await newRun(dep);
    await generatePayslips(w.admin, run);
    expect(await pfReturn(w.admin, run)).toBeNull();
    await approveRun(w.admin, run);
    const f = (await pfReturn(w.admin, run))!;
    expect(f.missing).toHaveLength(1);
    // Basic 40,000 on the ₹25,000 limit: 3,000 + 2,000 voluntary; the employer's 3,000 split with the pension.
    const v = await values(w.admin, 'Payslip', (await slipsOf(run)).find((s) => s.data.vpf === 2000)!.id);
    expect(f.text).toBe(`100123456789#~#ASHA SEN#~#80000#~#25000#~#25000#~#25000#~#5000#~#${v.pfPension}#~#${3000 - Number(v.pfPension)}#~#0#~#0\r\n`);
  });
});
