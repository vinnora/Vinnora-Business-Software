import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth/current';
import { canCreateFromLookup } from '@/lib/data/quick-create';
import { RecordError, searchRecords } from '@/lib/data/records';
import { describeObject } from '@/lib/metadata/describe';

/** GET ?object=Customer&q=shree — records for a Link field picker. X-Create-Label names a new record, when the user may create one. */
export async function GET(req: NextRequest) {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  const object = req.nextUrl.searchParams.get('object') || '';
  const q = (req.nextUrl.searchParams.get('q') || '').slice(0, 100);
  if (!/^[A-Za-z0-9_]+$/.test(object)) return NextResponse.json({ error: 'object required' }, { status: 400 });
  try {
    const [found, obj] = await Promise.all([searchRecords(cu, object, q, 10), object === 'User' ? null : describeObject(cu.org.id, object)]);
    const create = obj && (await canCreateFromLookup(cu, obj)) ? encodeURIComponent(obj.label) : '';
    return NextResponse.json(found, { headers: { 'X-Create-Label': create } });
  } catch (e) {
    if (e instanceof RecordError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
