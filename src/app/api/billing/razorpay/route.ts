/**
 * Razorpay webhook (events payment.captured, order.paid, refund.processed and payment.failed): switches the
 * plan when a payment comes through, even if the payer closed the browser before Checkout reported back,
 * issues the credit note of a refund, and tells the administrators when a payment failed. Public, signed. A failure answers 500, so Razorpay sends it again.
 */
import { paymentFailed } from '@/lib/billing/notify';
import { validWebhookSignature, type RazorpayRefund } from '@/lib/billing/razorpay';
import { takePayment, takeRefund } from '@/lib/billing/settle';

interface Payload {
  event?: string;
  payload?: { payment?: { entity?: { id?: string; order_id?: string | null; amount?: number; currency?: string; status?: string; error_description?: string | null } }; refund?: { entity?: Partial<RazorpayRefund> } };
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
  if (body.event === 'refund.processed') {
    const r = body.payload?.refund?.entity;
    if (!r?.id || !r.payment_id || typeof r.amount !== 'number') return Response.json({ ignored: 'no refund' });
    return Response.json({ result: (await takeRefund({ id: r.id, payment_id: r.payment_id, amount: r.amount })) ? 'refund recorded' : 'nothing new' });
  }
  if (body.event === 'payment.failed') {
    const f = body.payload?.payment?.entity;
    return Response.json({ result: f?.id && (await paymentFailed({ ...f, id: f.id })) ? 'told' : 'nothing to tell' });
  }
  if (body.event !== 'payment.captured' && body.event !== 'order.paid') return Response.json({ ignored: body.event ?? null });
  const p = body.payload?.payment?.entity;
  if (!p?.id || typeof p.amount !== 'number' || !p.currency || p.status !== 'captured') return Response.json({ ignored: 'payment not captured' });
  const r = await takePayment({ id: p.id, order_id: p.order_id ?? null, amount: p.amount, currency: p.currency }, 'webhook');
  return Response.json({ result: r.result });
}
