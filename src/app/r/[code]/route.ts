/** A tracked link from an email, SMS or social post: counts the click, then sends the visitor on. */
import { NextResponse, type NextRequest } from 'next/server';
import { clickLink } from '@/lib/marketing/tracking';
import { clientIp } from '@/lib/sales/tracking';

export async function GET(req: NextRequest, ctx: RouteContext<'/r/[code]'>) {
  const { code } = await ctx.params;
  const q = req.nextUrl.searchParams;
  const to = await clickLink(code, { m: q.get('m') ?? undefined, s: q.get('s') ?? undefined, ip: clientIp(req) });
  if (!to) return new NextResponse('This link is no longer available.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  return NextResponse.redirect(to, { status: 302, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer-when-downgrade' } });
}
