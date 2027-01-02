/**
 * Marketing numbers: per campaign how many were sent, delivered, opened, clicked, replied and
 * bounced; the enquiries, orders and revenue each campaign, link and UTM source led to (enquiry →
 * converted deal → sales order → invoice); the website-visit-to-invoice funnel; and the messages that
 * failed in the last 24 hours. Server-only.
 */
import { and, eq, gte, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { objects, records, users } from '@/lib/db/schema';
import { adminContext, isId, num, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { mkt, patchMarketing, percent } from './common';
import type { CampaignObject } from './mailing';

const FIELD: Record<CampaignObject, string> = { EmailCampaign: 'emailCampaign', SmsCampaign: 'smsCampaign', WhatsappCampaign: 'whatsappCampaign' };

export interface Delivery {
  total: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  replied: number;
  bounced: number;
  failed: number;
  queued: number;
}
export const rates = (d: Delivery) => ({
  delivery: percent(d.delivered, d.sent),
  open: percent(d.opened, d.delivered),
  click: percent(d.clicked, d.delivered),
  reply: percent(d.replied, d.delivered),
  bounce: percent(d.bounced, d.sent),
});

/** Delivery numbers of every campaign of a kind, from the messages sent (tests left out). */
export async function deliveryBy(orgId: string, object: CampaignObject, since?: Date): Promise<Map<string, Delivery>> {
  const db = await getDb();
  const f = FIELD[object];
  const st = sql`${records.data}->>'status'`;
  // Inlined, not a bind parameter: Postgres must see the same expression in SELECT and GROUP BY (f is one of FIELD's constants).
  const byCampaign = sql`${records.data}->>${sql.raw(`'${f}'`)}`;
  const rows = await db
    .select({
      c: sql<string>`${byCampaign}`,
      total: sql<number>`count(*)::int`,
      sent: sql<number>`count(*) filter (where ${st} not in ('Queued', 'Failed', 'Cancelled', 'Excluded'))::int`,
      bounced: sql<number>`count(*) filter (where ${st} = 'Bounced' or ${records.data} ? 'bouncedAt')::int`,
      opened: sql<number>`count(*) filter (where ${records.data} ? 'openedAt')::int`,
      clicked: sql<number>`count(*) filter (where ${records.data} ? 'clickedAt')::int`,
      replied: sql<number>`count(*) filter (where ${records.data} ? 'repliedAt')::int`,
      failed: sql<number>`count(*) filter (where ${st} = 'Failed')::int`,
      queued: sql<number>`count(*) filter (where ${st} = 'Queued')::int`,
    })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(
      and(
        eq(records.orgId, orgId),
        eq(objects.apiName, 'MailingTrace'),
        eq(records.isDeleted, false),
        sql`${records.data} ? ${f}`,
        sql`not (${records.data} ? 'isTest')`,
        since ? gte(records.createdAt, since) : undefined,
      ),
    )
    .groupBy(byCampaign);
  return new Map(rows.map((r) => [r.c, { total: r.total, sent: r.sent, delivered: Math.max(0, r.sent - r.bounced), opened: r.opened, clicked: r.clicked, replied: r.replied, bounced: r.bounced, failed: r.failed, queued: r.queued }]));
}

export const sumDelivery = (ds: Iterable<Delivery>): Delivery => {
  const t: Delivery = { total: 0, sent: 0, delivered: 0, opened: 0, clicked: 0, replied: 0, bounced: 0, failed: 0, queued: 0 };
  for (const d of ds) for (const k of Object.keys(t) as (keyof Delivery)[]) t[k] += d[k];
  return t;
};

/* ------------------------------------------------------------------ */
/* Leads, orders and revenue                                           */
/* ------------------------------------------------------------------ */

export interface Outcome {
  leads: number;
  deals: number;
  orders: number;
  orderValue: number;
  invoiced: number;
}
const zero = (): Outcome => ({ leads: 0, deals: 0, orders: 0, orderValue: 0, invoiced: 0 });

/** Grand totals (worked out from their lines) of sales orders or invoices. */
async function totals(admin: CU, api: 'SalesOrder' | 'Invoice', ids: string[]): Promise<Map<string, number>> {
  const { getRecord } = await import('@/lib/data/records');
  const out = new Map<string, number>();
  for (const id of ids.slice(0, 5000)) {
    const r = await getRecord(admin, api, id).catch(() => null);
    if (r) out.set(id, num(r.record.values.grandTotal));
  }
  return out;
}

/**
 * What enquiries led to, grouped by a key of each enquiry (its email campaign, its campaign, the
 * link it came through…).
 */
export async function outcomes(orgId: string, keyOf: (e: RawRecord) => string[]): Promise<Map<string, Outcome>> {
  const admin = await adminContext(orgId);
  const out = new Map<string, Outcome>();
  if (!admin) return out;
  const enquiries = await rawRecords(orgId, 'Enquiry', undefined, 100000);
  const keyed = enquiries.map((e) => ({ e, keys: keyOf(e).filter(Boolean) })).filter((x) => x.keys.length);
  if (!keyed.length) return out;
  const dealIds = new Set(keyed.map((x) => str(x.e.data.convertedDeal)).filter(isId));
  const orders = dealIds.size ? (await rawRecords(orgId, 'SalesOrder', sql`${records.data}->>'deal' in (${sql.join([...dealIds].map((d) => sql`${d}`), sql`, `)})`, 100000)).filter((o) => str(o.data.status) !== 'Cancelled') : [];
  const invoices = orders.length ? (await rawRecords(orgId, 'Invoice', sql`${records.data}->>'salesOrder' in (${sql.join(orders.map((o) => sql`${o.id}`), sql`, `)})`, 100000)).filter((v) => !['Cancelled', 'Draft'].includes(str(v.data.status))) : [];
  const orderTotal = await totals(admin, 'SalesOrder', orders.map((o) => o.id));
  const invoiceTotal = await totals(admin, 'Invoice', invoices.map((v) => v.id));
  const ordersOfDeal = new Map<string, RawRecord[]>();
  for (const o of orders) ordersOfDeal.set(str(o.data.deal), [...(ordersOfDeal.get(str(o.data.deal)) ?? []), o]);
  const invoicedOfOrder = new Map<string, number>();
  for (const v of invoices) invoicedOfOrder.set(str(v.data.salesOrder), (invoicedOfOrder.get(str(v.data.salesOrder)) ?? 0) + (invoiceTotal.get(v.id) ?? 0));
  for (const { e, keys } of keyed) {
    const deal = str(e.data.convertedDeal);
    const os = isId(deal) ? (ordersOfDeal.get(deal) ?? []) : [];
    for (const k of new Set(keys)) {
      const o = out.get(k) ?? out.set(k, zero()).get(k)!;
      o.leads++;
      if (isId(deal)) o.deals++;
      o.orders += os.length;
      o.orderValue += os.reduce((a, x) => a + (orderTotal.get(x.id) ?? 0), 0);
      o.invoiced += os.reduce((a, x) => a + (invoicedOfOrder.get(x.id) ?? 0), 0);
    }
  }
  return out;
}

/** Leads, orders and revenue per email, SMS and parent campaign, and per tracked link. */
export const campaignOutcomes = (orgId: string) =>
  outcomes(orgId, (e) => [
    isId(e.data.emailCampaign) ? `EmailCampaign:${e.data.emailCampaign}` : '',
    isId(e.data.smsCampaign) ? `SmsCampaign:${e.data.smsCampaign}` : '',
    isId(e.data.campaign) ? `Campaign:${e.data.campaign}` : '',
    isId(e.data.trackedLink) ? `MarketingLink:${e.data.trackedLink}` : '',
  ]);

/* ------------------------------------------------------------------ */
/* UTM: from the website visit to the invoice                          */
/* ------------------------------------------------------------------ */

export interface FunnelRow {
  source: string;
  campaign: string;
  visits: number;
  visitors: number;
  leads: number;
  deals: number;
  orders: number;
  orderValue: number;
  invoiced: number;
}

/** Visits by source and campaign tag, and what the visitors went on to buy. */
export async function utmFunnel(orgId: string, days = 90): Promise<FunnelRow[]> {
  const since = new Date(Date.now() - days * 24 * 3600_000).toISOString();
  const visits = (await rawRecords(orgId, 'WebVisit', sql`${records.data}->>'visitedAt' >= ${since}`, 200000)).filter((v) => str(v.data.utmSource) || str(v.data.utmCampaign));
  const rows = new Map<string, FunnelRow & { vids: Set<string> }>();
  const firstTag = new Map<string, string>();
  const key = (v: RawRecord) => `${str(v.data.utmSource).toLowerCase() || '(none)'}|${str(v.data.utmCampaign).toLowerCase() || '(none)'}`;
  for (const v of visits.sort((a, b) => str(a.data.visitedAt).localeCompare(str(b.data.visitedAt)))) {
    const k = key(v);
    const r = rows.get(k) ?? rows.set(k, { source: k.split('|')[0], campaign: k.split('|')[1], visits: 0, visitors: 0, leads: 0, deals: 0, orders: 0, orderValue: 0, invoiced: 0, vids: new Set() }).get(k)!;
    r.visits++;
    r.vids.add(str(v.data.visitorId));
    // The first tagged visit of a visitor gets the credit (first touch).
    if (!firstTag.has(str(v.data.visitorId))) firstTag.set(str(v.data.visitorId), k);
  }
  const res = await outcomes(orgId, (e) => [firstTag.get(str(e.data.visitorId)) ?? '']);
  return [...rows.values()]
    .map(({ vids, ...r }) => ({ ...r, visitors: vids.size, ...(res.get(`${r.source}|${r.campaign}`) ?? zero()) }))
    .sort((a, b) => b.invoiced - a.invoiced || b.leads - a.leads || b.visits - a.visits);
}

/* ------------------------------------------------------------------ */
/* Undelivered                                                         */
/* ------------------------------------------------------------------ */

/** Messages that failed or bounced in the last hours. */
export async function undelivered(orgId: string, hours = 24) {
  const db = await getDb();
  const since = new Date(Date.now() - hours * 3600_000);
  return db
    .select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data, updatedAt: records.updatedAt })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(records.orgId, orgId), eq(objects.apiName, 'MailingTrace'), eq(records.isDeleted, false), gte(records.updatedAt, since), sql`${records.data}->>'status' in ('Failed', 'Bounced')`, sql`not (${records.data} ? 'isTest')`))
    .orderBy(sql`${records.updatedAt} desc`)
    .limit(1000);
}

/** Tells campaign owners (by email) about messages that failed since the last check, at most hourly. */
export async function notifyUndelivered(orgId: string) {
  const admin = await adminContext(orgId);
  if (!admin) return 0;
  const m = mkt(admin.org.settings);
  const last = m.lastUndeliveredAt ? Date.parse(m.lastUndeliveredAt) : 0;
  if (Date.now() - last < 3600_000) return 0;
  await patchMarketing(orgId, (s) => ({ ...s, lastUndeliveredAt: new Date().toISOString() }));
  const fresh = (await undelivered(orgId, 24)).filter((t) => t.updatedAt.getTime() > (last || Date.now() - 3600_000));
  if (!fresh.length) return 0;
  const byOwner = new Map<string, typeof fresh>();
  for (const t of fresh) {
    const o = t.ownerId ?? admin.user.id;
    byOwner.set(o, [...(byOwner.get(o) ?? []), t]);
  }
  const db = await getDb();
  const { sendEmail } = await import('@/lib/automation/senders');
  const origin = process.env.APP_URL?.replace(/\/+$/, '') || m.origin || '';
  for (const [owner, ts] of byOwner) {
    const [u] = await db.select({ email: users.email }).from(users).where(and(eq(users.id, owner), eq(users.orgId, orgId), eq(users.isActive, true))).limit(1);
    if (!u?.email) continue;
    const lines = ts.slice(0, 20).map((t) => `• ${t.name}: ${str(t.data.status)}${str(t.data.error) ? ` (${str(t.data.error).slice(0, 120)})` : ''}`);
    await sendEmail({
      org: orgId,
      fromName: admin.org.name,
      to: [u.email],
      subject: `${ts.length} marketing message${ts.length > 1 ? 's' : ''} not delivered`,
      text: `These messages could not be delivered in the last hour:\n\n${lines.join('\n')}${ts.length > 20 ? `\n…and ${ts.length - 20} more` : ''}${origin ? `\n\nSee them all: ${origin}/app/marketing/mailings?view=undelivered` : ''}`,
    }).catch(() => undefined);
  }
  return fresh.length;
}

/* ------------------------------------------------------------------ */
/* Spreadsheet export                                                  */
/* ------------------------------------------------------------------ */

const cell = (v: unknown) => {
  const s = String(v ?? '');
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) || safe !== s ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(',')).join('\r\n');

/** Every campaign of a kind with its numbers, for a spreadsheet. */
export async function campaignsCsv(orgId: string, object: CampaignObject) {
  const camps = await rawRecords(orgId, object, undefined, 20000);
  const d = await deliveryBy(orgId, object);
  const res = await campaignOutcomes(orgId);
  const head = ['Campaign', 'Status', 'Sent At', 'Sent', 'Delivered', 'Opened', 'Clicked', 'Replied', 'Bounced', 'Failed', 'Delivery %', 'Open %', 'Click %', 'Bounce %', 'Enquiries', 'Deals', 'Orders', 'Order Value', 'Invoiced'];
  const rows = camps.map((c) => {
    const x = d.get(c.id) ?? sumDelivery([]);
    const r = rates(x);
    const o = res.get(`${object}:${c.id}`) ?? zero();
    return [c.name, str(c.data.status), str(c.data.sentAt), x.sent, x.delivered, x.opened, x.clicked, x.replied, x.bounced, x.failed, r.delivery, r.open, r.click, r.bounce, o.leads, o.deals, o.orders, o.orderValue, o.invoiced];
  });
  return toCsv([head, ...rows]);
}
