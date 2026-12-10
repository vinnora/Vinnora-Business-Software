/**
 * Email-in for bills and expense receipts: each workspace has secret webhook addresses that an inbound
 * email service (Postmark, SendGrid Inbound Parse, Mailgun routes…) posts received emails to. Every PDF
 * or image attached becomes a document in the queue. Server-only.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getSecret } from '@/lib/auth/session';

/** bills, expenses: documents to read · leads, mail, calls, track: the sales endpoints (src/lib/sales). */
export type InboundKind = 'bills' | 'expenses' | 'leads' | 'mail' | 'calls' | 'track' | 'changes' | 'jobs';

const sig = (orgId: string, kind: InboundKind) => createHmac('sha256', getSecret()).update(`vinnora-inbound-${kind}:${orgId}`).digest('base64url').slice(0, 32);

export const inboundPath = (orgId: string, kind: InboundKind = 'bills') => `/api/inbound/${kind}/${orgId}.${sig(orgId, kind)}`;

export function openInboundToken(token: string, kind: InboundKind = 'bills'): string | null {
  const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m) return null;
  const want = Buffer.from(sig(m[1], kind));
  const given = Buffer.from(m[2]);
  return want.length === given.length && timingSafeEqual(want, given) ? m[1] : null;
}
