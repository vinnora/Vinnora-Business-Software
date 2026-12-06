import type { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth/current';
import { definitionOf, getReportForUser, ReportError, runReport } from '@/lib/reports/engine';
import { reportCsv } from '@/lib/reports/csv';

/** GET /api/reports/:id/csv: the report's result as a CSV file (opens in Excel and Google Sheets). */
export async function GET(_req: NextRequest, ctx: RouteContext<'/api/reports/[id]/csv'>) {
  const cu = await getCurrentUser();
  if (!cu) return new Response('Please sign in', { status: 401 });
  const { id } = await ctx.params;
  const found = await getReportForUser(cu, id);
  if (!found) return new Response('Report not found', { status: 404 });
  try {
    const result = await runReport(cu, found.obj, definitionOf(found.row));
    const name = found.row.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'report';
    return new Response(reportCsv(result), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    if (e instanceof ReportError) return new Response(e.message, { status: 403 });
    throw e;
  }
}
