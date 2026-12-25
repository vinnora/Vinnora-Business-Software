import { NextResponse } from 'next/server';
import { audit } from '@/lib/audit/log';
import { getCurrentUser } from '@/lib/auth/current';
import { isId } from '@/lib/finance/system';
import { isHr } from '@/lib/hr/common';
import { bankFile } from '@/lib/hr/payroll';

/** GET the salary bank file (CSV) of an approved pay run: one row per payslip, for the bank's bulk payment upload. HR only. */
export async function GET(_req: Request, ctx: RouteContext<'/api/hr/bankfile/[runId]'>) {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  const { runId } = await ctx.params;
  if (!isId(runId) || !isHr(cu)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const f = await bankFile(cu, runId);
  if (!f) return NextResponse.json({ error: 'Approve the pay run first' }, { status: 409 });
  const n = f.csv.split('\n').filter((l) => l.trim()).length - 1;
  await audit(cu, { category: 'data', action: 'records.exported', summary: `Exported the salary bank file ${f.name} (${n} payment${n === 1 ? '' : 's'})`, details: { object: 'Payslip', report: 'bank-file', runId, rows: n, format: 'csv', missingBankDetails: f.missing.length } });
  return new NextResponse(f.csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${f.name.replace(/[^\w.-]/g, '_')}"`,
      'cache-control': 'no-store',
      ...(f.missing.length ? { 'x-missing-bank-details': String(f.missing.length) } : {}),
    },
  });
}
