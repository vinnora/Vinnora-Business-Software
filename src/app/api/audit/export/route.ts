import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth/current';
import { audit, CATEGORY_LABELS } from '@/lib/audit/log';
import { canViewAuditTrail, detailLines, isAuditCategory, listAuditEvents } from '@/lib/audit/queries';
import { formatDateTimeIN } from '@/lib/india';
import { toCsv } from '@/lib/import/csv';

/** Most rows one download holds; narrow the filters for more. */
const MAX_ROWS = 20_000;

/** Settings → Audit Trail as CSV, with the page's filters: GET ?q=&category=&user=&period=7|30|90|all */
export async function GET(req: NextRequest) {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  if (!canViewAuditTrail(cu)) return NextResponse.json({ error: 'You need the View Audit Trail permission' }, { status: 403 });
  const sp = req.nextUrl.searchParams;
  const category = sp.get('category');
  const user = sp.get('user') ?? '';
  const period = sp.get('period') ?? '30';
  const days = period === 'all' ? null : [7, 30, 90].includes(Number(period)) ? Number(period) : 30;

  const { rows } = await listAuditEvents(
    cu.org.id,
    {
      category: isAuditCategory(category) ? category : null,
      q: (sp.get('q') ?? '').slice(0, 100),
      actorId: /^[0-9a-f-]{36}$/i.test(user) ? user : null,
      since: days ? new Date(Date.now() - days * 86400_000) : null,
    },
    MAX_ROWS,
  );
  const tz = cu.org.timezone;
  const csv = toCsv([
    ['When', 'Who', 'Email', 'Vinnora support', 'Area', 'Action', 'What happened', 'Details', 'Network address'],
    ...rows.map((r) => [
      formatDateTimeIN(r.createdAt, tz),
      r.actorName,
      r.actorEmail ?? '',
      r.supportBy ?? '',
      isAuditCategory(r.category) ? CATEGORY_LABELS[r.category] : r.category,
      r.action,
      r.summary,
      detailLines(r.details).join('; '),
      r.ip ?? '',
    ]),
  ]);
  await audit(cu, { category: 'data', action: 'audit-trail.exported', summary: `Downloaded the audit trail (${rows.length} entr${rows.length === 1 ? 'y' : 'ies'})` });
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="Audit-Trail-${stamp}.csv"`, 'Cache-Control': 'no-store' },
  });
}
