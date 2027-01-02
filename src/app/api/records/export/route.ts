import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/lib/audit/log';
import { getCurrentUser, hasSystemPermission } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { columnFields } from '@/lib/data/layout-view';
import { canQueryField, listAllRecords, RecordError, type RecordView } from '@/lib/data/records';
import { toCsv } from '@/lib/import/csv';
import { writeXlsx, type XCell } from '@/lib/import/xlsx';
import { describeObject, getListViews, type FieldDef } from '@/lib/metadata/describe';

const SAFE = /^[A-Za-z0-9_]+$/;
const MAX_ROWS = 50000;

/** Date-time stored in UTC → "YYYY-MM-DDTHH:MM" in Indian time. */
function istDateTime(v: unknown): string | null {
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 16);
}

/** One exported value: the CSV text/number and the Excel cell. */
function cellOf(f: FieldDef, r: RecordView): { csv: string | number; x: XCell } {
  const v = r.values[f.apiName];
  const text = (s: string) => ({ csv: s, x: s ? ({ t: 's', v: s } as XCell) : null });
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) {
    return f.type === 'checkbox' ? text('No') : text('');
  }
  const type = f.type === 'formula' || f.type === 'rollup' ? f.settings.returnType || (f.type === 'rollup' ? 'number' : 'text') : f.type;
  switch (type) {
    case 'number':
    case 'currency':
    case 'percent': {
      const n = Number(v);
      return Number.isFinite(n) ? { csv: n, x: { t: 'n', v: n } } : text(String(v));
    }
    case 'checkbox':
      return text(v === true || v === 'true' ? 'Yes' : 'No');
    case 'date': {
      const s = String(v).slice(0, 10);
      return { csv: s, x: { t: 'd', v: s } };
    }
    case 'datetime': {
      const s = istDateTime(v);
      return s ? { csv: s.replace('T', ' '), x: { t: 'dt', v: s } } : text(String(v));
    }
    case 'lookup':
    case 'masterdetail':
      return text(r.refNames[f.apiName] ?? String(v));
    case 'picklist': {
      const pv = f.settings.values?.find((x) => x.value === v);
      return text(pv?.label || String(v));
    }
    case 'multipicklist':
      return text((Array.isArray(v) ? v : String(v).split(';')).map((x) => f.settings.values?.find((p) => p.value === x)?.label || String(x)).join('; '));
    case 'geolocation': {
      const g = v as { lat?: number; lng?: number };
      return text(g?.lat !== undefined ? `${g.lat}, ${g.lng}` : '');
    }
    default:
      return text(typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
}

/**
 * GET ?object=Customer&view=<id>&q=&sort=&dir=&pf=&pid=&format=csv|xlsx&cols=all, or ?object=Customer&fields=name,phone&format=csv
 * The records of a list view (with its filters, search and sort) as a CSV or Excel file.
 */
export async function GET(req: NextRequest) {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  const one = (k: string) => sp.get(k) || undefined;
  if (!hasSystemPermission(cu, 'exportReports')) return NextResponse.json({ error: "You don't have permission to export data" }, { status: 403 });
  const object = sp.get('object') || '';
  if (!SAFE.test(object)) return NextResponse.json({ error: 'object required' }, { status: 400 });
  const obj = await describeObject(cu.org.id, object);
  if (!obj) return NextResponse.json({ error: 'This object does not exist' }, { status: 404 });
  if (!objectAccess(cu, obj.apiName).read) return NextResponse.json({ error: `You don't have access to ${obj.pluralLabel}` }, { status: 403 });

  // ?fields=a,b,c (Settings › Import / Export): every record, those fields, no list view filters.
  const chosen = (sp.get('fields') || '').split(',').filter((f) => SAFE.test(f));
  const views = chosen.length ? [] : await getListViews(cu.org.id, obj.id, cu.user.id);
  const view = views.find((v) => v.id === one('view')) || views[0];
  const pf = one('pf');
  const cols = chosen.length
    ? columnFields(cu, obj, chosen)
    : sp.get('cols') === 'all'
      ? columnFields(
          cu,
          obj,
          obj.fields.map((f) => f.apiName),
        )
      : columnFields(cu, obj, view?.columns?.length ? view.columns : ['name', 'ownerId', 'updatedAt']);
  if (!cols.length) return NextResponse.json({ error: 'Choose at least one field you can see' }, { status: 400 });
  const dir = one('dir');

  let result;
  try {
    result = await listAllRecords(
      cu,
      obj.apiName,
      {
        scope: (view?.scope as 'all' | 'mine' | 'recent') || 'all',
        filters: (view?.filters || []).filter((f) => canQueryField(cu, obj, f.field)),
        search: (one('q') || '').slice(0, 200),
        // Asked for by name, a hidden field is refused; one in a shared list view is left out.
        sortField: one('sort') || (view?.sortField && canQueryField(cu, obj, view.sortField) ? view.sortField : 'updatedAt'),
        sortDir: dir === 'asc' || dir === 'desc' ? dir : (view?.sortDir as 'asc' | 'desc') || 'desc',
        parentField: pf && obj.byApi[pf] ? pf : undefined,
        parentId: one('pid'),
      },
      MAX_ROWS,
    );
  } catch (e) {
    if (e instanceof RecordError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }

  const header = ['Record ID', ...cols.map((c) => c.label)];
  const date = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const base = `${obj.pluralLabel.replace(/[^\w\- ]+/g, '').trim() || obj.apiName}-${date}`;
  const headers = (ext: string, type: string) => ({
    'Content-Type': type,
    'Content-Disposition': `attachment; filename="${base}.${ext}"; filename*=UTF-8''${encodeURIComponent(`${base}.${ext}`)}`,
    'Cache-Control': 'no-store',
    ...(result.truncated ? { 'X-Export-Truncated': String(MAX_ROWS) } : {}),
  });

  const format = sp.get('format') === 'xlsx' ? 'xlsx' : 'csv';
  const n = result.records.length;
  await audit(cu, {
    category: 'data',
    action: 'records.exported',
    summary: `Exported ${n} ${n === 1 ? obj.label : obj.pluralLabel} to ${format === 'xlsx' ? 'Excel' : 'CSV'}`,
    details: { object: obj.apiName, rows: n, format, fields: cols.map((c) => c.apiName), view: chosen.length ? null : (view?.name ?? null), search: one('q') ?? null, truncated: result.truncated },
  });

  if (format === 'xlsx') {
    const rows: XCell[][] = result.records.map((r) => [{ t: 's', v: r.id }, ...cols.map((c) => cellOf(c, r).x)]);
    const buf = writeXlsx(obj.pluralLabel, header, rows);
    return new Response(new Uint8Array(buf), { headers: headers('xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') });
  }
  const rows = result.records.map((r) => [r.id, ...cols.map((c) => cellOf(c, r).csv)]);
  return new Response(toCsv([header, ...rows]), { headers: headers('csv', 'text/csv; charset=utf-8') });
}
