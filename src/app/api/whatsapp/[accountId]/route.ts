/**
 * The webhook of a WhatsApp Business number (one address per account, shown on the WhatsApp page):
 * Meta checks it with GET (hub.verify_token), then POSTs incoming messages and delivery / read
 * receipts, signed with the app secret.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { adminContext, str } from '@/lib/finance/system';
import { anyRecord } from '@/lib/marketing/tracking';
import { receiveWebhook, signatureOk } from '@/lib/marketing/whatsapp';
import { reportError } from '@/lib/ops/report';

async function account(id: string) {
  const a = await anyRecord(id);
  return a && str(a.data.phoneNumberId) && 'verifyToken' in a.data ? a : null;
}

export async function GET(req: NextRequest, ctx: RouteContext<'/api/whatsapp/[accountId]'>) {
  const a = await account((await ctx.params).accountId);
  const q = req.nextUrl.searchParams;
  if (a && q.get('hub.mode') === 'subscribe' && str(a.data.verifyToken) && q.get('hub.verify_token') === str(a.data.verifyToken)) {
    return new NextResponse(q.get('hub.challenge') ?? '', { headers: { 'Content-Type': 'text/plain' } });
  }
  return new NextResponse('Forbidden', { status: 403 });
}

export async function POST(req: NextRequest, ctx: RouteContext<'/api/whatsapp/[accountId]'>) {
  const a = await account((await ctx.params).accountId);
  if (!a) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const raw = await req.text();
  // Unsigned calls are refused: the App Secret must be saved on the account.
  if (!signatureOk(a, raw, req.headers.get('x-hub-signature-256'))) return NextResponse.json({ error: 'Bad signature' }, { status: 401 });
  const admin = await adminContext(a.orgId);
  if (!admin) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 });
  }
  await receiveWebhook(admin, a, body).catch((e) => reportError('whatsapp webhook', e));
  return NextResponse.json({ ok: true });
}
