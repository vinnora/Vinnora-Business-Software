import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth/current';
import { RecordError, searchRecords } from '@/lib/data/records';

/** GET ?object=Customer&q=shree — records for a Link field picker. */
export async function GET(req: NextRequest) {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  const object = req.nextUrl.searchParams.get('object') || '';
  const q = (req.nextUrl.searchParams.get('q') || '').slice(0, 100);
  if (!/^[A-Za-z0-9_]+$/.test(object)) return NextResponse.json({ error: 'object required' }, { status: 400 });
  try {
    return NextResponse.json(await searchRecords(cu, object, q, 10));
  } catch (e) {
    if (e instanceof RecordError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
