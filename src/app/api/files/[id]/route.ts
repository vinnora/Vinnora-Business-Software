import { and, eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth/current';
import { getRecord, RecordError } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { recordFiles } from '@/lib/db/schema';
import { getObjectById } from '@/lib/metadata/describe';
import { seesExpense } from '@/lib/finance/expenses';
import { rawRecord } from '@/lib/finance/system';

async function expenseReviewer(cu: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>, object: string, recordId: string) {
  if (object === 'Expense') return seesExpense(cu, recordId);
  if (object !== 'CapturedDocument') return false;
  const doc = await rawRecord(cu.org.id, 'CapturedDocument', recordId);
  return doc?.data.kind === 'Expense Receipt' && seesExpense(cu, doc.data.expense);
}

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
    if (!(e instanceof RecordError)) throw e;
    // A manager reviewing an expense claim sees the receipts of the expenses in it.
    if (!(await expenseReviewer(cu, obj.apiName, f.recordId))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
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
