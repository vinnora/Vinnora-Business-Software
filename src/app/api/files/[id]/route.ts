import { and, eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth/current';
import { getRecord, RecordError } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { recordFiles } from '@/lib/db/schema';
import { getObjectById } from '@/lib/metadata/describe';

/** Types safe to show in the browser; everything else downloads. */
const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain']);

/** GET a file. Anyone who can see the record can open its files. ?download=1 forces a download. */
export async function GET(req: NextRequest, ctx: RouteContext<'/api/files/[id]'>) {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const db = await getDb();
  const [f] = await db.select().from(recordFiles).where(and(eq(recordFiles.id, id), eq(recordFiles.orgId, cu.org.id))).limit(1);
  if (!f) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const obj = await getObjectById(cu.org.id, f.objectId);
  if (!obj) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    await getRecord(cu, obj.apiName, f.recordId);
  } catch (e) {
    if (e instanceof RecordError) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    throw e;
  }
  const inline = INLINE.has(f.contentType) && req.nextUrl.searchParams.get('download') !== '1';
  const ascii = f.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'");
  return new Response(new Uint8Array(f.content), {
    headers: {
      'Content-Type': inline ? f.contentType : 'application/octet-stream',
      'Content-Length': String(f.content.length),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
      'X-Content-Type-Options': 'nosniff',
      // Chrome's PDF viewer doesn't run in a sandboxed document; other files are locked down.
      ...(f.contentType === 'application/pdf' ? {} : { 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" }),
      'Cache-Control': 'private, no-store',
    },
  });
}
