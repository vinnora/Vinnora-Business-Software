import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Download } from 'lucide-react';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { isId, num, rawRecord, rawRecords, round2, str } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import { addDays } from '@/lib/inventory/stock';
import { employees, isCurrent, isHr, monthEnd, monthLabel } from '@/lib/hr/common';
import { carPerquisite, contractsOf, pendingLeaveIn, simulate, wageForCtc } from '@/lib/hr/payroll';
import { payrollBudget, salaryReport } from '@/lib/hr/reports';
import { todayIn } from '@/lib/hr/attendance';
import { NewPayRun } from '@/components/hr/hr-controls';
import { Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Payroll' };

const VIEWS = [
  ['todo', 'To do'],
  ['runs', 'Pay runs'],
  ['salary', 'Salary report'],
  ['budget', 'Budget'],
  ['simulate', 'Salary simulator'],
] as const;

export default function PayrollPage(props: PageProps<'/app/[app]/payroll'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Payroll {...props} />
    </Suspense>
  );
}

async function Payroll({ params, searchParams }: PageProps<'/app/[app]/payroll'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'PayrollRun').read || !isHr(cu)) notFound();
  const orgId = cu.org.id;
  const appHref = `/app/${app}`;
  const base = `${appHref}/payroll`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'todo';
  const today = todayIn(cu);
  const month = today.slice(0, 7);
  const runs = (await rawRecords(orgId, 'PayrollRun', undefined, 2000)).sort((a, b) => str(b.data.periodStart).localeCompare(str(a.data.periodStart)) || b.name.localeCompare(a.name));
  let body: React.ReactNode = null;

  if (view === 'todo') {
    const all = (await employees(orgId)).filter((e) => isCurrent(e, today));
    const noContract = [];
    const ending = [];
    for (const e of all) {
      const cs = (await contractsOf(orgId, e.id)).filter((c) => c.data.isTemplate !== true);
      const live = cs.find((c) => c.data.status === 'Running' && str(c.data.startDate) <= monthEnd(today) && (!str(c.data.endDate) || str(c.data.endDate) >= `${month}-01`));
      if (!live) noContract.push(e);
      else if (str(live.data.endDate) && str(live.data.endDate) <= addDays(today, 30)) ending.push({ e, c: live });
    }
    const noBank = all.filter((e) => !str(e.data.bankAccount) || !str(e.data.ifsc) || !str(e.data.pan));
    const inputs = (await rawRecords(orgId, 'PayslipInput', undefined, 10000)).filter((i) => i.data.status === 'Pending');
    const leave = await pendingLeaveIn(orgId, `${month}-01`, monthEnd(today));
    const claims = (await rawRecords(orgId, 'ExpenseClaim', undefined, 10000)).filter((c) => c.data.status === 'Approved' && c.data.reimburseVia === 'Next Payslip' && !isId(c.data.payslip));
    const thisRun = runs.find((r) => str(r.data.periodStart).slice(0, 7) === month);
    const drafts = runs.filter((r) => r.data.status === 'Draft');
    const outdated = drafts.length ? (await rawRecords(orgId, 'Payslip', undefined, 20000)).filter((p) => p.data.outdated === true && p.data.status === 'Draft') : [];
    const payDay = num(cu.org.settings?.hr?.payDay);
    const due = payDay ? `${month}-${String(Math.min(payDay, Number(monthEnd(today).slice(8)))).padStart(2, '0')}` : '';
    const steps: { done: boolean; text: React.ReactNode }[] = [
      { done: !leave.length, text: <>Time off waiting for approval this month: {leave.length ? <Link className="text-el hover:underline" href={`${appHref}/timeoff`}>{leave.length}</Link> : 'none'}</> },
      { done: !noContract.length, text: <>Employees without a running contract: {noContract.length ? noContract.slice(0, 8).map((e, i) => <span key={e.id}>{i ? ', ' : ''}<Link className="text-el hover:underline" href={`${appHref}/Employee/${e.id}`}>{e.name}</Link></span>) : 'none'}{noContract.length > 8 ? ` and ${noContract.length - 8} more` : ''}</> },
      { done: !noBank.length, text: <>Missing PAN, bank account or IFSC: {noBank.length ? noBank.slice(0, 8).map((e, i) => <span key={e.id}>{i ? ', ' : ''}<Link className="text-el hover:underline" href={`${appHref}/Employee/${e.id}`}>{e.name}</Link></span>) : 'none'}</> },
      { done: Boolean(thisRun), text: thisRun ? <>Pay run for {monthLabel(month)}: <Link className="text-el hover:underline" href={`${appHref}/PayrollRun/${thisRun.id}`}>{thisRun.name}</Link> ({str(thisRun.data.status)})</> : <>No pay run for {monthLabel(month)} yet: start one under Pay runs</> },
      { done: !outdated.length, text: <>Draft payslips out of date (time off, attendance or inputs changed): {outdated.length || 'none'}</> },
      { done: thisRun?.data.status === 'Approved' || thisRun?.data.status === 'Paid', text: <>Payslips approved and journal posted</> },
      { done: thisRun?.data.status === 'Paid', text: <>Bank file downloaded and salaries marked paid{due ? ` by ${formatDateIN(due)}` : ''}</> },
    ];
    body = (
      <>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label="Employees" value={all.length} />
          <Tile label="Pending inputs" value={inputs.length} hint={inputs.length ? formatINR(round2(inputs.reduce((s, i) => s + num(i.data.amount), 0))) : undefined} href={`${appHref}/PayslipInput`} />
          <Tile label="Expenses for next payslip" value={claims.length} href={`${appHref}/ExpenseClaim`} />
          <Tile label="Pay day" value={due ? formatDateIN(due) : 'Not set'} hint={due ? undefined : 'Settings → People'} />
        </div>
        <Section title={`${monthLabel(month)} checklist`}>
          <ol className="divide-y divide-line text-sm">
            {steps.map((s, i) => (
              <li key={i} className="flex items-start gap-3 px-5 py-2.5">
                <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs ${s.done ? 'bg-emerald-600 text-white' : 'border border-gray-300 text-muted'}`}>{s.done ? '✓' : i + 1}</span>
                <span>{s.text}</span>
              </li>
            ))}
          </ol>
        </Section>
        {ending.length > 0 && (
          <Section title="Contracts ending in 30 days">
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {ending.map(({ e, c }) => (
                  <tr key={c.id}>
                    <td className={TD}>
                      <Link className="text-el hover:underline" href={`${appHref}/EmployeeContract/${c.id}`}>
                        {e.name}
                      </Link>
                    </td>
                    <td className={TD}>{formatDateIN(c.data.endDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}
      </>
    );
  } else if (view === 'runs') {
    const [deps, jobs, slips] = await Promise.all([rawRecords(orgId, 'Department', undefined, 500), rawRecords(orgId, 'JobOpening', undefined, 500), rawRecords(orgId, 'Payslip', undefined, 100000)]);
    const slipCount = new Map<string, number>();
    for (const p of slips) slipCount.set(str(p.data.payrollRun), (slipCount.get(str(p.data.payrollRun)) ?? 0) + 1);
    body = (
      <>
        <Section title="New pay run" hint="Payslips for everyone in the group, computed from contracts, schedules, time off, attendance, inputs and benefits">
          <NewPayRun appHref={appHref} departments={deps.map((d) => ({ id: d.id, name: d.name }))} jobs={jobs.map((j) => ({ id: j.id, name: j.name }))} month={month} />
        </Section>
        <Section title="Pay runs">
          {runs.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>Run</th>
                  <th className={TH}>Period</th>
                  <th className={TH}>Status</th>
                  <th className={THR}>Payslips</th>
                  <th className={THR} />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {runs.slice(0, 50).map((r) => (
                  <tr key={r.id}>
                    <td className={TD}>
                      <Link className="text-el hover:underline" href={`${appHref}/PayrollRun/${r.id}`}>
                        {r.name}
                      </Link>
                    </td>
                    <td className={TD}>
                      {formatDateIN(r.data.periodStart)} – {formatDateIN(r.data.periodEnd)}
                    </td>
                    <td className={`${TD} text-xs`}>{str(r.data.status)}</td>
                    <td className={TDR}>{slipCount.get(r.id) ?? 0}</td>
                    <td className={`${TD} text-right`}>
                      {['Approved', 'Paid'].includes(str(r.data.status)) && (
                        <a className="inline-flex items-center gap-1 text-el hover:underline" href={`/api/hr/bankfile/${r.id}`}>
                          <Download className="h-3.5 w-3.5" /> Bank file
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No pay runs yet." />
          )}
        </Section>
      </>
    );
  } else if (view === 'salary') {
    const { months, items } = await salaryReport(cu, 6);
    body = (
      <Section title="Salary report" hint="Approved and paid payslips, pay item by month">
        {items.length ? (
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH}>Item</th>
                <th className={TH}>Category</th>
                {months.map((m) => (
                  <th key={m} className={THR}>
                    {monthLabel(m)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((it) => (
                <tr key={it.code}>
                  <td className={TD}>
                    {it.name} <span className="text-xs text-muted">{it.code}</span>
                  </td>
                  <td className={`${TD} text-xs text-muted`}>{it.category}</td>
                  {months.map((m) => (
                    <td key={m} className={TDR}>
                      {it.byMonth.get(m) ? formatINR(it.byMonth.get(m)!) : '·'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty text="No approved payslips in the last six months." />
        )}
      </Section>
    );
  } else if (view === 'budget') {
    const b = await payrollBudget(cu, today);
    body = (
      <>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label="Yearly budget" value={formatINR(b.budget)} hint="Sum of department budgets" />
          <Tile label="Spent this financial year" value={formatINR(b.spent)} hint={`From ${monthLabel(b.from)}, company cost`} />
          <Tile label="Monthly run rate" value={formatINR(b.monthlyRunRate)} hint="Running contracts: wage + employer cost" />
          <Tile label="Projected for the year" value={formatINR(b.projectedYear)} warn={b.budget > 0 && b.projectedYear > b.budget} />
        </div>
        <Section title="By department" hint="Budget to date is the year’s budget spread evenly over the months gone">
          {b.rows.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>Department</th>
                  <th className={THR}>Yearly budget</th>
                  <th className={THR}>Budget to date</th>
                  <th className={THR}>Company cost</th>
                  <th className={THR}>Variance</th>
                  <th className={THR}>Used</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {b.rows.map((r) => (
                  <tr key={r.department.id || 'none'}>
                    <td className={TD}>{r.department.name}</td>
                    <td className={TDR}>{r.budget ? formatINR(r.budget) : '—'}</td>
                    <td className={TDR}>{r.budgetToDate ? formatINR(r.budgetToDate) : '—'}</td>
                    <td className={TDR}>{formatINR(r.spent)}</td>
                    <td className={`${TDR} ${r.variance < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{formatINR(r.variance)}</td>
                    <td className={TDR}>{r.usedPct === null ? '' : `${r.usedPct}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="Set yearly budgets on departments to compare them with payroll cost." />
          )}
        </Section>
      </>
    );
  } else {
    const structures = (await rawRecords(orgId, 'SalaryStructure', undefined, 200)).filter((s) => s.data.isActive !== false);
    const cars = (await rawRecords(orgId, 'Vehicle', undefined, 500)).filter((v) => !['Sold'].includes(str(v.data.status)));
    const s = structures.find((x) => x.id === one(sp.structure)) ?? structures[0] ?? null;
    const ctc = num(one(sp.ctc));
    const wageIn = num(one(sp.wage));
    const meal = one(sp.meal) === 'yes' ? 2200 : 0;
    const mobile = one(sp.mobile) === 'yes' ? 1000 : 0;
    const car = isId(one(sp.car)) ? await rawRecord(orgId, 'Vehicle', one(sp.car)) : null;
    const wage = wageIn > 0 ? wageIn : ctc > 0 ? wageForCtc(ctc, s, { meal, mobile }) : 0;
    const sim = wage > 0 ? simulate(wage, s, { meal, mobile, perquisite: car ? carPerquisite(car) : 0, ptState: cu.org.settings?.hr?.ptState }) : null;
    body = (
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Salary simulator" hint="From a yearly CTC or a monthly wage: what the employee takes home and what they cost">
          <form className="grid gap-3 p-4 sm:grid-cols-2" action={base}>
            <input type="hidden" name="view" value="simulate" />
            <label className="text-sm">
              <span className="block text-xs text-muted">Yearly CTC (₹)</span>
              <input className="field-input w-full" type="number" name="ctc" defaultValue={ctc || ''} />
            </label>
            <label className="text-sm">
              <span className="block text-xs text-muted">Or monthly wage (₹)</span>
              <input className="field-input w-full" type="number" name="wage" defaultValue={wageIn || ''} />
            </label>
            <label className="text-sm">
              <span className="block text-xs text-muted">Structure</span>
              <select className="field-input w-full" name="structure" defaultValue={s?.id}>
                {structures.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="block text-xs text-muted">Company car</span>
              <select className="field-input w-full" name="car" defaultValue={car?.id ?? ''}>
                <option value="">None</option>
                {cars.map((v) => (
                  <option key={v.id} value={v.id}>
                    {[str(v.data.make), str(v.data.model), v.name].filter(Boolean).join(' ')}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="meal" value="yes" defaultChecked={meal > 0} /> Meal card ₹2,200 / month
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="mobile" value="yes" defaultChecked={mobile > 0} /> Mobile & internet ₹1,000 / month
            </label>
            <div className="sm:col-span-2">
              <button className="btn-primary">Simulate</button>
            </div>
          </form>
        </Section>
        <Section title="Result (per month)">
          {sim ? (
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {(
                  [
                    ['Basic + DA', sim.basic],
                    ['HRA', sim.hra],
                    ['Special allowance', sim.special],
                    ['Benefits', sim.benefits],
                    ['Gross', sim.gross],
                    ['PF (employee)', -sim.pf],
                    ['ESI (employee)', -sim.esi],
                    ['Professional tax', -sim.pt],
                    ['Income tax (estimate)', -sim.tds],
                    ['Take-home', sim.net],
                    ['Car perquisite (taxed, not paid)', sim.perquisite],
                    ['PF + ESI (employer)', sim.pfEmployer + sim.esiEmployer],
                    ['Cost to company / month', sim.costMonthly],
                    ['Cost to company / year', sim.costYearly],
                  ] as [string, number][]
                ).map(([k, n]) => (
                  <tr key={k} className={['Gross', 'Take-home', 'Cost to company / year'].includes(k) ? 'font-semibold' : ''}>
                    <td className={TD}>{k}</td>
                    <td className={TDR}>{formatINR(n)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="Enter a CTC or a wage." />
          )}
        </Section>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Head title="Payroll" text={`Pay runs, payslips and what they cost. Statutory deductions follow Indian rules (PF, ESI, professional tax, TDS estimate).`} />
      <Tabs base={base} views={VIEWS} current={view} label="Payroll views" />
      {body}
    </div>
  );
}
