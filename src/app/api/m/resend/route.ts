/**
 * Delivery reports from the mail service (Resend webhooks, signed by Svix): delivered, bounced and
 * marked-as-spam emails. An address that bounced for good or complained gets no more email from us. Set RESEND_WEBHOOK_SECRET to the webhook's signing secret (whsec_…).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { blockAddress } from '@/lib/automation/blocked';
import { isId } from '@/lib/finance/system';
import { providerEvent } from '@/lib/marketing/tracking';
import { noteBadEmail } from '@/lib/ops/usage';

function verified(secret: string, id: string, ts: string, body: string, header: string) {
  if (!id || !ts || !header || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const want = Buffer.from(createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64'));
  return header.split(' ').some((part) => {
    const sig = Buffer.from(part.split(',')[1] ?? '');
    return sig.length === want.length && timingSafeEqual(sig, want);
  });
}

export async function POST(req: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: 'Not set up' }, { status: 404 });
  const body = await req.text();
  const h = req.headers;
  if (!verified(secret, h.get('svix-id') ?? '', h.get('svix-timestamp') ?? '', body, h.get('svix-signature') ?? '')) return NextResponse.json({ error: 'Bad signature' }, { status: 401 });
  let e: { type?: string; data?: { email_id?: string; to?: string[] | string; bounce?: { type?: string; message?: string }; tags?: Record<string, string> | { name: string; value: string }[] } };
  try {
    e = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 });
  }
  const providerId = e.data?.email_id;
  const kind = e.type === 'email.delivered' ? 'delivered' : e.type === 'email.bounced' ? 'bounced' : e.type === 'email.complained' ? 'complained' : e.type === 'email.opened' ? 'read' : null;
  // "Transient" bounces (mailbox full, server busy) may work next time.
  const stop = kind === 'complained' ? kind : kind === 'bounced' && /^permanent$/i.test(e.data?.bounce?.type ?? '') ? kind : null;
  if (stop) for (const to of [e.data?.to ?? []].flat()) await blockAddress(String(to), stop, e.data?.bounce?.message);
  // The workspace it was sent for: too many of these pause its email.
  const tags = e.data?.tags;
  const org = Array.isArray(tags) ? tags.find((t) => t.name === 'workspace')?.value : tags?.workspace;
  if (stop && org && isId(org)) await noteBadEmail(org, stop);
  if (providerId && kind) await providerEvent({ providerId }, kind, [e.data?.bounce?.type, e.data?.bounce?.message].filter(Boolean).join(': '));
  return NextResponse.json({ ok: true });
}
