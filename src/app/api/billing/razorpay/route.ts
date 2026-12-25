/**
 * Razorpay webhook (events payment.captured and order.paid): switches the plan when a payment comes
 * through, even if the payer closed the browser before Checkout reported back. Public, signed.
 */
import { eq } from 'drizzle-orm';
import { parseApps } from '@/lib/app-catalog';
import { audit } from '@/lib/audit/log';
import { activateOrder, orgOfOrder } from '@/lib/billing/activate';
import { validWebhookSignature } from '@/lib/billing/razorpay';
import { getDb } from '@/lib/db';
import { orgs } from '@/lib/db/schema';
import { appsLabel, quote } from '@/lib/pricing';

interface Payload {
  event?: string;
  payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number; currency?: string; status?: string } } };
}

export async function POST(req: Request) {
  const raw = await req.text();
  if (!validWebhookSignature(raw, req.headers.get('x-razorpay-signature') ?? '')) return new Response('Bad signature', { status: 400 });
  let body: Payload;
  try {
    body = JSON.parse(raw) as Payload;
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }
  if (body.event !== 'payment.captured' && body.event !== 'order.paid') return Response.json({ ignored: body.event ?? null });
  const p = body.payload?.payment?.entity;
  if (!p?.id || !p.order_id || typeof p.amount !== 'number' || p.currency !== 'INR' || p.status !== 'captured') return Response.json({ ignored: 'payment not captured' });
  const orgId = await orgOfOrder(p.order_id);
  // Not an open order here (already applied, or replaced by a newer checkout): nothing to do.
  if (!orgId) return Response.json({ ignored: 'unknown order' });
  const result = await activateOrder(orgId, p.order_id, p.id, p.amount / 100);
  if (result === 'activated') await auditPayment(orgId, p.id);
  return Response.json({ result });
}

/** Audit trail: the plan the webhook just switched on, in the subscriber's workspace. */
async function auditPayment(orgId: string, paymentId: string) {
  const db = await getDb();
  const [org] = await db.select({ sub: orgs.subscription }).from(orgs).where(eq(orgs.id, orgId)).limit(1);
  const paid = org?.sub?.payments?.find((x) => x.paymentId === paymentId);
  if (!paid) return;
  await audit(
    { orgId, name: 'Razorpay' },
    {
      category: 'billing',
      action: 'plan.paid',
      summary: `Paid ₹${paid.amount.toLocaleString('en-IN')} for ${quote({ plan: 'standard', apps: parseApps(paid.apps), months: paid.months, users: paid.users ?? 1 }).plan.name} · ${appsLabel(parseApps(paid.apps))} · ${paid.users ?? 1} login${(paid.users ?? 1) > 1 ? 's' : ''} · ${paid.months === 12 ? 'yearly' : 'monthly'}`,
      details: { orderId: paid.orderId, paymentId, plan: paid.plan, apps: paid.apps, months: paid.months, users: paid.users, amount: paid.amount, gst: paid.gst, via: 'webhook' },
    },
  );
}
