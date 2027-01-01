/**
 * Customer links to a quotation, sales order or invoice: /d/<object>.<id>.<signature>. The signature
 * (HMAC of the workspace secret) makes links unguessable without storing anything. Server-only.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { userContext } from '@/lib/auth/current';
import { getSecret } from '@/lib/auth/session';
import { getDb } from '@/lib/db';
import { appUrl } from '@/lib/env';
import { objects, records } from '@/lib/db/schema';
import { isPrintable } from './documents';

const sig = (object: string, id: string) => createHmac('sha256', getSecret()).update(`vinnora-share:${object}:${id}`).digest('base64url').slice(0, 24);

export const shareToken = (object: string, id: string) => `${object}.${id}.${sig(object, id)}`;

/** Path of the customer link, e.g. /d/Quotation.<id>.<sig>. */
export const sharePath = (object: string, id: string) => `/d/${shareToken(object, id)}`;

/** The document behind a link, and a user to read it as (its owner, else its creator). */
export async function openShareToken(token: string) {
  const m = /^([A-Za-z]+)\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{24})$/.exec(token);
  if (!m || !isPrintable(m[1])) return null;
  const [, object, id, given] = m;
  const want = Buffer.from(sig(object, id));
  if (want.length !== Buffer.from(given).length || !timingSafeEqual(want, Buffer.from(given))) return null;
  const db = await getDb();
  const [row] = await db
    .select({ orgId: records.orgId, ownerId: records.ownerId, createdById: records.createdById })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(records.id, id), eq(records.isDeleted, false), eq(objects.apiName, object)))
    .limit(1);
  if (!row) return null;
  for (const uid of [row.ownerId, row.createdById]) {
    const cu = uid ? await userContext(uid, row.orgId) : null;
    if (cu) return { cu, object, id };
  }
  return null;
}

const portalSig = (id: string) => createHmac('sha256', getSecret()).update(`vinnora-portal:Customer:${id}`).digest('base64url').slice(0, 24);

/** Path of a customer's portal: their quotations, orders and invoices, with pay links. */
export const portalPath = (customerId: string) => `/portal/${customerId}.${portalSig(customerId)}`;

/** The customer behind a portal link, and a user to read their documents as (the customer's owner). */
export async function openPortalToken(token: string) {
  const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{24})$/.exec(token);
  if (!m) return null;
  const [, id, given] = m;
  const want = Buffer.from(portalSig(id));
  if (want.length !== Buffer.from(given).length || !timingSafeEqual(want, Buffer.from(given))) return null;
  const db = await getDb();
  const [row] = await db
    .select({ orgId: records.orgId, ownerId: records.ownerId, createdById: records.createdById, name: records.name })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(records.id, id), eq(records.isDeleted, false), eq(objects.apiName, 'Customer')))
    .limit(1);
  if (!row) return null;
  for (const uid of [row.ownerId, row.createdById]) {
    const cu = uid ? await userContext(uid, row.orgId) : null;
    if (cu) return { cu, customerId: id, customerName: row.name };
  }
  return null;
}

/**
 * This site's address for links: APP_URL. Only in development may it come from the request, whose
 * headers the visitor controls: a forged one would send password-reset links to another site.
 */
export async function siteOrigin(): Promise<string> {
  const url = appUrl();
  if (url) return url;
  if (process.env.NODE_ENV === 'production') throw new Error('APP_URL must be set in production');
  const { headers } = await import('next/headers');
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000';
  const proto = h.get('x-forwarded-proto') ?? (/^(localhost|127\.|192\.168\.|10\.)/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}
