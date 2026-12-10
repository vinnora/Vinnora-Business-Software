/** The invisible picture in a marketing email: loading it marks the email opened. */
import { markOpened } from '@/lib/marketing/tracking';

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

export async function GET(_req: Request, ctx: RouteContext<'/api/m/open/[t]'>) {
  await markOpened((await ctx.params).t).catch(() => undefined);
  return new Response(GIF, { headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, max-age=0' } });
}
