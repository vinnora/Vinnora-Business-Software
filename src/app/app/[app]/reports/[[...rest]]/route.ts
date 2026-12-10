import { NextResponse, type NextRequest } from 'next/server';

/** Reports were replaced by each app's home dashboard: old links and bookmarks go to the app's home. */
export async function GET(req: NextRequest, ctx: RouteContext<'/app/[app]/reports/[[...rest]]'>) {
  const { app } = await ctx.params;
  return NextResponse.redirect(new URL(`/app/${encodeURIComponent(app)}`, req.url));
}
