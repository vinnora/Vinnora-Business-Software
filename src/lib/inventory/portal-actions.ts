'use server';

/** Returns customers start on their portal. */
import { openPortalToken } from '@/lib/crm/share-link';
import { financeOf } from '@/lib/finance/settings';
import { adminContext, isId } from '@/lib/finance/system';
import { portalReturn } from './portal-returns';

export async function requestPortalReturn(token: string, orderId: string, input: { quantities: Record<string, number>; reason: string; notes: string }): Promise<{ ok: true; href: string } | { ok: false; error: string }> {
  const opened = await openPortalToken(String(token));
  if (!opened || !financeOf(opened.cu.org.settings).portal.enabled) return { ok: false, error: 'This link is no longer valid' };
  if (!isId(orderId)) return { ok: false, error: 'Order not found' };
  const quantities: Record<string, number> = {};
  for (const [k, q] of Object.entries(input?.quantities ?? {}).slice(0, 500)) if (isId(k) && Number.isFinite(Number(q)) && Number(q) > 0) quantities[k] = Number(q);
  const cu = (await adminContext(opened.cu.org.id)) ?? opened.cu;
  const r = await portalReturn(cu, opened.customerId, orderId, { quantities, reason: String(input?.reason ?? ''), notes: String(input?.notes ?? '') });
  if (!r.ok) return r;
  return { ok: true, href: `/portal/${token}/returns/${r.id}` };
}
