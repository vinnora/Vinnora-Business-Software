/** "View in browser": the email as the person got it (their name filled in, links tracked as sent). */
import { siteOrigin } from '@/lib/crm/share-link';
import { emailHtml, fillHtml } from '@/lib/marketing/mailing';
import { traceOf } from '@/lib/marketing/tracking';
import { personOf } from '@/lib/marketing/common';
import { isAudienceObject } from '@/lib/marketing/privacy';
import { rawRecord, str } from '@/lib/finance/system';

export async function GET(_req: Request, ctx: RouteContext<'/m/view/[t]'>) {
  const { t: token } = await ctx.params;
  const t = await traceOf(token);
  const c = t && str(t.data.channel) === 'Email' ? await rawRecord(t.orgId, 'EmailCampaign', str(t.data.variant) || t.data.emailCampaign) : null;
  if (!t || !c) return new Response('This email is no longer available.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  const origin = await siteOrigin();
  const rec = isAudienceObject(str(t.data.personObject)) ? await rawRecord(t.orgId, str(t.data.personObject), t.data.personId) : null;
  const person = rec ? personOf(str(t.data.personObject), rec) : { object: '', id: '', name: str(t.data.recipient), firstName: str(t.data.recipient).split(' ')[0], email: str(t.data.email), mobile: '', data: {} };
  const html = fillHtml(await emailHtml(t.orgId, c, { unsubscribeUrl: `${origin}/m/unsubscribe/${token}` }), person);
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "script-src 'none'; frame-ancestors 'none'", 'X-Robots-Tag': 'noindex' } });
}
