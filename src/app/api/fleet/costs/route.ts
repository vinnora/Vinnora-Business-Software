import { NextResponse } from 'next/server';
import { audit } from '@/lib/audit/log';
import { getCurrentUser, hasSystemPermission } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { str } from '@/lib/finance/system';
import { fleetCosts } from '@/lib/fleet/core';

const cell = (v: unknown) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** GET fleet costs as CSV: one row per vehicle and month, contracts and services apart. */
export async function GET() {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  if (!objectAccess(cu, 'Vehicle').read) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!hasSystemPermission(cu, 'exportReports')) return NextResponse.json({ error: "You don't have permission to export data" }, { status: 403 });
  const { months, rows } = await fleetCosts(cu.org.id, 12);
  const out = [['Vehicle', 'Make', 'Model', 'Month', 'Contracts', 'Services and logs', 'Total'].join(',')];
  for (const r of rows) {
    for (const m of months) {
      const c = r.byMonth.get(m)!;
      if (!c.contract && !c.service) continue;
      out.push([r.v.name, str(r.v.data.make), str(r.v.data.model), m, c.contract.toFixed(2), c.service.toFixed(2), (c.contract + c.service).toFixed(2)].map(cell).join(','));
    }
  }
  await audit(cu, { category: 'data', action: 'records.exported', summary: `Exported fleet costs (${rows.length} vehicle${rows.length === 1 ? '' : 's'}) to CSV`, details: { object: 'Vehicle', report: 'fleet-costs', rows: out.length - 1, vehicles: rows.length, format: 'csv' } });
  return new NextResponse(`${out.join('\r\n')}\r\n`, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="fleet-costs.csv"', 'cache-control': 'no-store' } });
}
