import { NextResponse } from 'next/server';
import { audit } from '@/lib/audit/log';
import { getCurrentUser } from '@/lib/auth/current';
import { isId } from '@/lib/finance/system';
import { isHr } from '@/lib/hr/common';
import { pfReturn } from '@/lib/hr/payroll';

/** GET the PF return (ECR text file) of an approved pay run, for the EPFO employer portal. HR only. */
export async function GET(_req: Request, ctx: RouteContext<'/api/hr/pf-return/[runId]'>) {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  const { runId } = await ctx.params;
  if (!isId(runId) || !isHr(cu)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const f = await pfReturn(cu, runId);
  if (!f) return NextResponse.json({ error: 'Approve the pay run first' }, { status: 409 });
  // A return with people left out would be filed short: say who, and make none.
  if (f.missing.length) return NextResponse.json({ error: `Add the 12-digit UAN of: ${f.missing.join(', ')}` }, { status: 409 });
  if (!f.members) return NextResponse.json({ error: 'No payslip in this run has PF' }, { status: 409 });
  await audit(cu, { category: 'data', action: 'records.exported', summary: `Exported the PF return ${f.name} (${f.members} member${f.members === 1 ? '' : 's'})`, details: { object: 'Payslip', report: 'pf-ecr', runId, rows: f.members, format: 'txt' } });
  return new NextResponse(f.text, {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': `attachment; filename="${f.name.replace(/[^\w.-]/g, '_')}"`, 'cache-control': 'no-store' },
  });
}
