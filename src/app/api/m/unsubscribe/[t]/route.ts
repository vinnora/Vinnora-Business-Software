/** One-click unsubscribe from the mail app's own button (RFC 8058 List-Unsubscribe-Post). */
import { NextResponse } from 'next/server';
import { unsubscribe } from '@/lib/marketing/tracking';

export async function POST(_req: Request, ctx: RouteContext<'/api/m/unsubscribe/[t]'>) {
  const r = await unsubscribe((await ctx.params).t, { keep: [], everything: false, reason: 'One-click unsubscribe' });
  return NextResponse.json(r, { status: r.ok ? 200 : 404 });
}
