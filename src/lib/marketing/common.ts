/**
 * Shared pieces of the Marketing app: settings, signed links, who may run campaigns, fast inserts of
 * per-recipient rows, placeholders, and the people a campaign can reach. Server-only.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { getSecret } from '@/lib/auth/session';
import { hasSystemPermission } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { objects, orgs, records, type MarketingSettings, type OrgSettings } from '@/lib/db/schema';
import { objectAccess } from '@/lib/data/access';
import { decryptValue, encryptValue } from '@/lib/data/crypto';
import { isId, str, type CU, type RawRecord } from '@/lib/finance/system';
import { applyPersonName, PERSON_OBJECTS } from '@/lib/metadata/field-rules';
import { appUrl } from '@/lib/env';
import { publicData } from './privacy';

export type Values = Record<string, unknown>;
export type Result = { ok: true; message: string; id?: string; href?: string } | { ok: false; error: string };

export const mkt = (s: OrgSettings | null | undefined): MarketingSettings => s?.marketing ?? {};
export const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[A-Za-z]{2,}$/;

/** Marketing users: those who can change email campaigns, or send bulk email. */
export const canMarket = (cu: CU) => objectAccess(cu, 'EmailCampaign').edit || hasSystemPermission(cu, 'sendBulkEmail');

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export async function patchMarketing(orgId: string, patch: (m: MarketingSettings) => MarketingSettings) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, orgId)).for('update').limit(1);
    const s = row?.settings ?? {};
    await tx.update(orgs).set({ settings: { ...s, marketing: patch(mkt(s)) } }).where(eq(orgs.id, orgId));
  });
}

export const seal = (plain: string) => (plain ? encryptValue(plain) : '');
export const unseal = (stored: unknown) => {
  try {
    return stored ? decryptValue(stored) : '';
  } catch {
    return '';
  }
};

/** A secret kept on a record (tokens of social and WhatsApp accounts), outside its fields. */
export const recordSecret = (r: RawRecord | null, key = 'secret') => unseal(r?.data[`_${key}`]);

/* ------------------------------------------------------------------ */
/* Signed links                                                        */
/* ------------------------------------------------------------------ */

const sign = (kind: string, id: string) => createHmac('sha256', getSecret()).update(`vinnora-mkt-${kind}:${id}`).digest('base64url').slice(0, 22);
/** A token for a link opened without signing in: <id>.<signature>. */
export const mToken = (kind: string, id: string) => `${id}.${sign(kind, id)}`;
export function openMToken(kind: string, token: string): string | null {
  const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{22})$/.exec(str(token));
  if (!m) return null;
  const a = Buffer.from(sign(kind, m[1]));
  const b = Buffer.from(m[2]);
  return a.length === b.length && timingSafeEqual(a, b) ? m[1] : null;
}
export const shortCode = (n = 7) => randomBytes(n).toString('base64url').replace(/[-_]/g, 'x').slice(0, n);

/** The site's address for links in messages: APP_URL, else the address last seen by a page. */
export async function originFor(orgId: string, fallback?: string): Promise<string> {
  const url = appUrl();
  if (url) return url;
  // The address last seen by a page comes from a request, so production doesn't trust it.
  if (process.env.NODE_ENV === 'production') throw new Error('APP_URL must be set in production');
  if (fallback) return fallback;
  const db = await getDb();
  const [row] = await db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, orgId)).limit(1);
  return str(mkt(row?.settings).origin) || 'http://localhost:3000';
}

/* ------------------------------------------------------------------ */
/* Fast rows                                                           */
/* ------------------------------------------------------------------ */

const objectIds = new Map<string, string>();
async function objectId(orgId: string, api: string) {
  const k = `${orgId}:${api}`;
  let id = objectIds.get(k);
  if (!id) {
    const db = await getDb();
    const [o] = await db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, orgId), eq(objects.apiName, api))).limit(1);
    if (!o) throw new Error(`No ${api} object`);
    id = o.id;
    objectIds.set(k, id);
  }
  return id;
}

/** Many system rows at once (messages sent, feed items), without save rules: for volume. */
export async function insertRows(orgId: string, api: string, rows: { name: string; ownerId?: string | null; data: Values }[], by?: string | null): Promise<string[]> {
  if (!rows.length) return [];
  const db = await getDb();
  const objId = await objectId(orgId, api);
  // People (subscribers…) are stored as First Name + Last Name, like records saved in the app.
  if (PERSON_OBJECTS.has(api)) {
    rows = rows.map((r) => {
      if (r.data.lastName) return r;
      const v: Record<string, unknown> = { name: r.name };
      applyPersonName(v, true);
      return { ...r, data: { ...r.data, firstName: v.firstName ?? null, lastName: v.lastName ?? null } as Values };
    });
  }
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const ins = await db
      .insert(records)
      .values(chunk.map((r) => ({ orgId, objectId: objId, name: r.name.slice(0, 255), ownerId: r.ownerId ?? by ?? null, data: r.data, createdById: by ?? null, updatedById: by ?? null })))
      .returning({ id: records.id });
    out.push(...ins.map((x) => x.id));
  }
  return out;
}

/** Adds to number fields atomically (opens, clicks, sent…). */
export async function bump(orgId: string, id: string, counts: Record<string, number>) {
  const db = await getDb();
  let expr = sql`${records.data}`;
  for (const [k, n] of Object.entries(counts)) {
    if (!n || !/^[a-zA-Z]+$/.test(k)) continue;
    expr = sql`jsonb_set(${expr}, ${`{${k}}`}::text[], to_jsonb(coalesce((${records.data}->>${k})::numeric, 0) + ${n}))`;
  }
  await db.update(records).set({ data: expr, updatedAt: new Date() }).where(and(eq(records.id, id), eq(records.orgId, orgId)));
}

/** Records of an object by id, in one query. */
export async function byIds(orgId: string, api: string, ids: string[]): Promise<Map<string, RawRecord>> {
  const list = [...new Set(ids.filter(isId))];
  if (!list.length) return new Map();
  const db = await getDb();
  const rows = await db
    .select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(records.orgId, orgId), eq(objects.apiName, api), eq(records.isDeleted, false), inArray(records.id, list)));
  return new Map(rows.map((r) => [r.id, r]));
}

/* ------------------------------------------------------------------ */
/* People                                                              */
/* ------------------------------------------------------------------ */

export interface Person {
  object: string;
  id: string;
  name: string;
  firstName: string;
  email: string;
  mobile: string;
  data: Values;
}

/** Email, mobile and first name of a record. Private fields are left out, so no message or formula can use them. */
export function personOf(object: string, r: RawRecord): Person {
  const d = r.data;
  const emailOf = str(d.email) || str(d.workEmail) || str(d.personalEmail);
  const mobileOf = str(d.mobile) || str(d.whatsapp) || str(d.phone) || str(d.respondentMobile);
  const name = str(r.name) || str(d.respondentName) || emailOf;
  return { object, id: r.id, name, firstName: str(d.firstName) || name.split(' ')[0] || '', email: emailOf.toLowerCase(), mobile: mobileOf, data: publicData(object, d) };
}

/** {{first_name}}, {{name}}, {{company}}, {{city}}, {{email}} and any {{field}} of the person. */
export function fill(text: string, p: Partial<Person> | null, extra: Record<string, string> = {}) {
  return text.replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g, (_, k: string) => {
    if (k in extra) return extra[k];
    if (!p) return '';
    const key = k.toLowerCase();
    if (key === 'first_name' || key === 'firstname') return p.firstName || p.name || '';
    if (key === 'name') return p.name ?? '';
    if (key === 'email') return p.email ?? '';
    if (key === 'mobile') return p.mobile ?? '';
    if (key === 'company') return str(p.data?.company) || str(p.data?.companyName) || '';
    const v = p.data?.[k];
    return v === undefined || v === null || typeof v === 'object' ? '' : String(v);
  });
}

export const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
