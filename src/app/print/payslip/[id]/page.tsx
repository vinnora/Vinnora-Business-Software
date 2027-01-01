import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { PrintButton } from '@/components/print/print-button';
import { requireUser } from '@/lib/auth/current';
import { isId, num, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import { eqData } from '@/lib/inventory/stock';
import { adminContext } from '@/lib/finance/system';
import { isHr } from '@/lib/hr/common';
import { slipValues } from '@/lib/hr/payroll';

export const metadata: Metadata = { title: 'Payslip' };

/** A payslip to print or save as PDF: for HR, and for the employee it belongs to once approved. */
export default function PayslipPrintPage(props: PageProps<'/print/payslip/[id]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-[80vh] w-full max-w-[210mm] animate-pulse rounded bg-gray-100" />}>
      <Payslip {...props} />
    </Suspense>
  );
}

const words = (n: number): string => {
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (x: number) => (x < 20 ? a[x] : `${b[Math.floor(x / 10)]}${x % 10 ? ` ${a[x % 10]}` : ''}`);
  const three = (x: number) => `${x >= 100 ? `${a[Math.floor(x / 100)]} Hundred${x % 100 ? ' ' : ''}` : ''}${x % 100 ? two(x % 100) : ''}`;
  let x = Math.round(n);
  if (!x) return 'Zero';
  const parts: string[] = [];
  for (const [d, label] of [
    [10000000, 'Crore'],
    [100000, 'Lakh'],
    [1000, 'Thousand'],
  ] as [number, string][]) {
    if (x >= d) {
      parts.push(`${three(Math.floor(x / d))} ${label}`);
      x %= d;
    }
  }
  if (x) parts.push(three(x));
  return parts.join(' ');
};

async function Payslip({ params }: PageProps<'/print/payslip/[id]'>) {
  const { id } = await params;
  const cu = await requireUser();
  if (!isId(id)) notFound();
  const orgId = cu.org.id;
  const slip = await rawRecord(orgId, 'Payslip', id);
  if (!slip) notFound();
  const emp = await rawRecord(orgId, 'Employee', slip.data.employee);
  const own = emp?.data.user === cu.user.id && ['Approved', 'Paid'].includes(str(slip.data.status));
  if (!isHr(cu) && !own) notFound();
  // The employee can't read payslips through the record service: worked out with HR's access.
  const as = isHr(cu) ? cu : ((await adminContext(orgId)) ?? cu);
  const v = await slipValues(as, slip);
  const run = await rawRecord(orgId, 'PayrollRun', slip.data.payrollRun);
  const dep = await rawRecord(orgId, 'Department', emp?.data.department);
  const structure = await rawRecord(orgId, 'SalaryStructure', slip.data.salaryStructure);
  const compact = structure?.data.payslipTemplate === 'Compact';
  const lines = (await rawRecords(orgId, 'PayslipLine', eqData('payslip', id), 300)).sort((a, b) => num(a.data.sequence) - num(b.data.sequence));
  const entries = await rawRecords(orgId, 'WorkEntryLine', eqData('payslip', id), 100);
  const earn = lines.filter((l) => ['Earning', 'Reimbursement'].includes(str(l.data.category)) && num(l.data.amount));
  const ded = lines.filter((l) => str(l.data.category) === 'Deduction' && num(l.data.amount));
  const info = lines.filter((l) => ['Employer Contribution', 'Perquisite (not paid)'].includes(str(l.data.category)) && num(l.data.amount));
  const earnRows = earn.length ? earn.map((l) => [l.name, num(l.data.amount)] as [string, number]) : ([['Basic + DA', num(v.basic)], ['HRA', num(v.hra)], ['Special allowance', num(v.specialAllowance)], ['Other earnings', num(v.otherEarnings)]] as [string, number][]).filter(([, n]) => n);
  const dedRows = ded.length ? ded.map((l) => [l.name, num(l.data.amount)] as [string, number]) : ([['PF', num(v.pfEmployee)], ['Voluntary PF', num(v.vpf)], ['ESI', num(v.esiEmployee)], ['Professional tax', num(v.professionalTax)], ['Income tax (TDS)', num(v.tds)], ['Other deductions', num(v.otherDeductions)]] as [string, number][]).filter(([, n]) => n);
  const net = num(v.netPay);
  const period = run ? `${formatDateIN(run.data.periodStart)} – ${formatDateIN(run.data.periodEnd)}` : '';
  const row = (k: string, val: React.ReactNode) => (
    <div className="flex justify-between gap-3">
      <span className="text-gray-500">{k}</span>
      <span>{val}</span>
    </div>
  );
  return (
    <div className="min-h-screen bg-gray-100 py-6 print:bg-white print:py-0">
      <div className="mx-auto mb-3 flex max-w-[210mm] justify-end print:hidden">
        <PrintButton />
      </div>
      <article className="mx-auto max-w-[210mm] bg-white p-10 text-sm shadow print:shadow-none">
        <header className="flex items-start justify-between border-b pb-4">
          <div>
            <h1 className="text-xl font-semibold">{cu.org.name}</h1>
            <p className="text-gray-500">{[cu.org.city].filter(Boolean).join(', ')}</p>
          </div>
          <div className="text-right">
            <p className="text-lg font-semibold">Payslip</p>
            <p className="text-gray-500">{period}</p>
            <p className="text-gray-500">{slip.name}</p>
          </div>
        </header>
        <section className="grid grid-cols-2 gap-x-10 gap-y-1 border-b py-4">
          {row('Employee', emp?.name ?? '')}
          {row('Employee ID', str(emp?.data.employeeCode) || '—')}
          {row('Designation', str(emp?.data.designation) || '—')}
          {row('Department', dep?.name ?? '—')}
          {row('Date of joining', str(emp?.data.dateOfJoining) ? formatDateIN(emp?.data.dateOfJoining) : '—')}
          {row('PAN', str(emp?.data.pan) || '—')}
          {row('UAN', str(emp?.data.uan) || '—')}
          {row('Bank / IFSC', str(emp?.data.ifsc) || '—')}
          {row('Working days', num(v.workingDays))}
          {row('Paid days', num(v.paidDays))}
          {num(v.lopDays) > 0 && row('Loss of pay days', num(v.lopDays))}
          {num(slip.data.overtimeHours) > 0 && row('Overtime hours', num(slip.data.overtimeHours))}
        </section>
        <section className="grid grid-cols-2 gap-6 py-4">
          <div>
            <h2 className="mb-2 font-semibold">Earnings</h2>
            {earnRows.map(([k, n]) => row(k, formatINR(n)))}
            <div className="mt-2 border-t pt-1 font-semibold">{row('Gross earnings', formatINR(num(v.gross) + num(v.reimbursements)))}</div>
          </div>
          <div>
            <h2 className="mb-2 font-semibold">Deductions</h2>
            {dedRows.map(([k, n]) => row(k, formatINR(n)))}
            <div className="mt-2 border-t pt-1 font-semibold">{row('Total deductions', formatINR(num(v.totalDeductions)))}</div>
          </div>
        </section>
        <section className="rounded bg-gray-50 p-4 text-base">
          <div className="flex justify-between font-semibold">
            <span>Net pay</span>
            <span>{formatINR(net)}</span>
          </div>
          <p className="text-xs text-gray-500">Rupees {words(net)} only</p>
          {str(slip.data.paidOn) && <p className="text-xs text-gray-500">Paid on {formatDateIN(slip.data.paidOn)}{str(slip.data.paymentReference) ? ` · ref. ${str(slip.data.paymentReference)}` : ''}</p>}
        </section>
        {!compact && (info.length > 0 || entries.length > 0) && (
          <section className="grid grid-cols-2 gap-6 pt-4 text-xs">
            {entries.length > 0 && (
              <div>
                <h2 className="mb-1 font-semibold">Worked days and hours</h2>
                {entries.map((e) => row(e.name, [num(e.data.days) ? `${num(e.data.days)} d` : '', num(e.data.hours) ? `${num(e.data.hours)} h` : ''].filter(Boolean).join(' · ')))}
              </div>
            )}
            {info.length > 0 && (
              <div>
                <h2 className="mb-1 font-semibold">For information (not paid to you)</h2>
                {info.map((l) => row(l.name, formatINR(num(l.data.amount))))}
              </div>
            )}
          </section>
        )}
        {str(structure?.data.payslipNote) && <p className="mt-4 whitespace-pre-line border-t pt-3 text-xs text-gray-500">{str(structure?.data.payslipNote)}</p>}
        <p className="mt-6 text-center text-xs text-gray-400">This is a computer-generated payslip and needs no signature.</p>
      </article>
    </div>
  );
}
