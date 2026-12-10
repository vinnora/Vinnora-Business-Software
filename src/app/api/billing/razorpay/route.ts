/**
 * Razorpay webhook (events payment.captured and order.paid): switches the plan when a payment comes
 * through, even if the payer closed the browser before Checkout reported back. Public, signed.
 */
import { activateOrder, orgOfOrder } from '@/lib/billing/activate';
import { validWebhookSignature } from '@/lib/billing/razorpay';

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
  return Response.json({ result });
}
