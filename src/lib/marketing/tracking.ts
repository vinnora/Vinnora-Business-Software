/**
 * What happens after a message goes out: opens (an invisible picture), clicks (tracked short links,
 * which add the campaign tags to the address so the website tracking can follow the visitor),
 * unsubscribes and the opt-out list, SMS "stop" links, bounces and complaints from the mail
 * provider, replies, and which link or campaign brought in an enquiry. Server-only.
 */
import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { records } from '@/lib/db/schema';
import { isId, patchData, rawRecord, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { eqData } from '@/lib/inventory/stock';
import { bump, insertRows, openMToken, type Values } from './common';
import { mobileKey } from './audience';

const CAMPAIGN_FIELDS = { Email: 'emailCampaign', SMS: 'smsCampaign', WhatsApp: 'whatsappCampaign' } as Record<string, string>;

/** A record by its id alone (links opened without signing in), with its workspace. */
export async function anyRecord(id: string): Promise<(RawRecord & { orgId: string }) | null> {
  if (!isId(id)) return null;
  const db = await getDb();
  const [r] = await db.select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data, orgId: records.orgId, isDeleted: records.isDeleted }).from(records).where(eq(records.id, id)).limit(1);
  return r && !r.isDeleted ? r : null;
}

export async function traceOf(token: string) {
  const id = openMToken('m', token);
  const t = id ? await anyRecord(id) : null;
  return t && str(t.data.channel) ? t : null;
}

async function traceByCode(code: string) {
  if (!/^[A-Za-z0-9]{10}$/.test(code)) return null;
  const db = await getDb();
  const [r] = await db.select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data, orgId: records.orgId }).from(records).where(sql`${records.data}->>'code' = ${code} and ${records.data} ? 'channel' and not ${records.isDeleted}`).limit(1);
  return r ?? null;
}

const campaignOf = (t: RawRecord) => str(t.data.variant) || str(t.data[CAMPAIGN_FIELDS[str(t.data.channel)]]);
const counts = (t: RawRecord, c: Record<string, number>) => (t.data.isTest || isId(t.data.journey) ? Promise.resolve() : bump((t as RawRecord & { orgId: string }).orgId, campaignOf(t), c));

/** The invisible picture was loaded: opened (once). */
export async function markOpened(token: string) {
  const t = await traceOf(token);
  if (!t || t.data.openedAt) return;
  await patchData(t.orgId, t.id, { openedAt: new Date().toISOString(), status: ['Sent', 'Delivered'].includes(str(t.data.status)) ? 'Opened' : t.data.status });
  await counts(t, { openedCount: 1 });
}

/** A tracked link was clicked: counts, the message (if any) as clicked, and where to send the visitor. */
export async function clickLink(code: string, o: { m?: string; s?: string; ip?: string }): Promise<string | null> {
  if (!/^[A-Za-z0-9]{4,12}$/.test(code)) return null;
  const db = await getDb();
  const [link] = await db.select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data, orgId: records.orgId }).from(records).where(sql`${records.data}->>'code' = ${code} and ${records.data} ? 'targetUrl' and not ${records.isDeleted}`).limit(1);
  if (!link) return null;
  const t = o.m ? await traceOf(o.m) : o.s ? await traceByCode(o.s) : null;
  const who = t ? `t:${t.id}` : `ip:${createHash('sha256').update(`${link.id}:${o.ip ?? ''}`).digest('base64url').slice(0, 16)}`;
  const seen = Array.isArray(link.data._seen) ? (link.data._seen as string[]) : [];
  const unique = !seen.includes(who);
  await bump(link.orgId, link.id, { clicks: 1, uniqueClicks: unique ? 1 : 0 });
  await patchData(link.orgId, link.id, { lastClickAt: new Date().toISOString(), ...(unique ? { _seen: [...seen, who].slice(-5000) } : {}) });
  if (t && t.orgId === link.orgId && !t.data.clickedAt) {
    const now = new Date().toISOString();
    await patchData(t.orgId, t.id, { clickedAt: now, openedAt: t.data.openedAt ?? now, status: ['Sent', 'Delivered', 'Opened'].includes(str(t.data.status)) ? 'Clicked' : t.data.status });
    await counts(t, { clickedCount: 1, ...(t.data.openedAt ? {} : { openedCount: 1 }) });
  }
  let target: URL;
  try {
    target = new URL(str(link.data.targetUrl));
  } catch {
    return null;
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return null;
  const tag = (k: string, v: unknown) => str(v) && !target.searchParams.has(k) && target.searchParams.set(k, str(v));
  tag('utm_source', link.data.utmSource);
  tag('utm_medium', link.data.utmMedium);
  tag('utm_campaign', link.data.utmCampaign);
  target.searchParams.set('vn_l', code);
  if (t) target.searchParams.set('vn_m', t.id.slice(0, 8));
  return target.toString();
}

/* ------------------------------------------------------------------ */
/* Unsubscribing                                                       */
/* ------------------------------------------------------------------ */

/** Adds an email or number to the opt-out list (once per channel). */
export async function addOptOut(orgId: string, address: string, channel: 'Email' | 'SMS' | 'WhatsApp' | 'All', origin: string, reason?: string, by?: string | null) {
  const key = address.includes('@') ? address.toLowerCase().trim() : mobileKey(address);
  if (!key) return false;
  const have = (await rawRecords(orgId, 'MarketingOptOut', sql`lower(${records.name}) = ${key}`, 20)).some((o) => [channel, 'All'].includes(str(o.data.channel)));
  if (have) return false;
  await insertRows(orgId, 'MarketingOptOut', [{ name: key, data: { channel, origin, reason: reason?.slice(0, 250), optedOutAt: new Date().toISOString() } }], by ?? null);
  return true;
}

/** Lists the person is on (by email or mobile), for the unsubscribe page. */
export async function subscriptionsOf(orgId: string, email: string, mobile: string) {
  const key = email.toLowerCase();
  const m = mobileKey(mobile);
  const lists = (await rawRecords(orgId, 'MailingList', undefined, 500)).filter((l) => l.data.isPublic !== false);
  const members = (await rawRecords(orgId, 'MailingContact', undefined, 200000)).filter((x) => (key && str(x.data.email).toLowerCase() === key) || (m && mobileKey(str(x.data.mobile)) === m));
  return { lists, members };
}

export async function unsubscribeInfo(token: string) {
  const t = await traceOf(token);
  if (!t) return null;
  const { lists, members } = await subscriptionsOf(t.orgId, str(t.data.email), str(t.data.mobile));
  const on = new Set(members.filter((x) => x.data.optedOut !== true).map((x) => str(x.data.mailingList)));
  return { t, lists: lists.map((l) => ({ id: l.id, name: l.name, description: str(l.data.description), subscribed: on.has(l.id) })), address: str(t.data.email) || str(t.data.mobile) };
}

/** The person's choice on the unsubscribe page: stay on some lists, or no marketing at all. */
export async function unsubscribe(token: string, input: { keep: string[]; everything: boolean; reason?: string }) {
  const info = await unsubscribeInfo(token);
  if (!info) return { ok: false as const, error: 'This link is no longer valid' };
  const { t } = info;
  const channel = str(t.data.channel) as 'Email' | 'SMS' | 'WhatsApp';
  const { members } = await subscriptionsOf(t.orgId, str(t.data.email), str(t.data.mobile));
  const now = new Date().toISOString();
  let left = 0;
  for (const x of members) {
    const stay = !input.everything && input.keep.includes(str(x.data.mailingList));
    if (!stay && x.data.optedOut !== true) {
      await patchData(t.orgId, x.id, { optedOut: true, optedOutAt: now });
      left++;
    }
    if (stay && x.data.optedOut === true) await patchData(t.orgId, x.id, { optedOut: false, optedOutAt: null });
  }
  // From a campaign to everyone (not a list) or "no more marketing": the opt-out list.
  const campaignToAll = !members.length || input.everything;
  if (campaignToAll) await addOptOut(t.orgId, str(t.data.email) || str(t.data.mobile), input.everything ? 'All' : channel, 'Unsubscribe Link', input.reason);
  if (!t.data.unsubscribedAt) {
    await patchData(t.orgId, t.id, { unsubscribedAt: now });
    await counts(t, { unsubscribedCount: 1 });
  }
  // The person's record: email opt-out ticked.
  if (channel === 'Email' && isId(t.data.personId) && ['Contact', 'Enquiry'].includes(str(t.data.personObject)) && (campaignToAll || input.everything)) await patchData(t.orgId, str(t.data.personId), { emailOptOut: true });
  return { ok: true as const, message: input.everything ? 'You won’t get any more marketing messages from us.' : left ? 'Your preferences are saved.' : 'You are unsubscribed.' };
}

/** "Stop" link in an SMS. */
export async function smsStop(code: string) {
  const t = await traceByCode(code);
  if (!t) return null;
  await addOptOut(t.orgId, str(t.data.mobile), 'SMS', 'Unsubscribe Link');
  if (!t.data.unsubscribedAt) {
    await patchData(t.orgId, t.id, { unsubscribedAt: new Date().toISOString() });
    await counts(t, { unsubscribedCount: 1 });
  }
  return t;
}

/* ------------------------------------------------------------------ */
/* Provider reports, replies                                           */
/* ------------------------------------------------------------------ */

async function traceByProvider(providerId: string) {
  if (!providerId) return null;
  const db = await getDb();
  const [r] = await db.select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data, orgId: records.orgId }).from(records).where(sql`${records.data}->>'providerId' = ${providerId} and ${records.data} ? 'channel' and not ${records.isDeleted}`).limit(1);
  return r ?? null;
}

/** Delivered, bounced, failed, read or complained: from the mail, SMS or WhatsApp provider. */
export async function providerEvent(ref: { providerId?: string; trace?: RawRecord & { orgId: string } }, kind: 'delivered' | 'bounced' | 'failed' | 'read' | 'complained', why?: string) {
  const t = ref.trace ?? (await traceByProvider(str(ref.providerId)));
  if (!t) return false;
  const now = new Date().toISOString();
  const status = str(t.data.status);
  if (kind === 'delivered') {
    if (!t.data.deliveredAt) await patchData(t.orgId, t.id, { deliveredAt: now, status: status === 'Sent' ? 'Delivered' : status });
  } else if (kind === 'read') {
    if (!t.data.openedAt) {
      await patchData(t.orgId, t.id, { openedAt: now, deliveredAt: t.data.deliveredAt ?? now, status: ['Sent', 'Delivered'].includes(status) ? 'Opened' : status });
      await counts(t, str(t.data.channel) === 'WhatsApp' ? { readCount: 1 } : { openedCount: 1 });
    }
  } else if (kind === 'complained') {
    await addOptOut(t.orgId, str(t.data.email), 'Email', 'Unsubscribe Link', 'Marked as spam');
  } else if (!['Bounced', 'Failed'].includes(status)) {
    await patchData(t.orgId, t.id, { status: kind === 'bounced' ? 'Bounced' : 'Failed', bouncedAt: now, error: str(why).slice(0, 250) || (kind === 'bounced' ? 'Bounced' : 'Not delivered') });
    await counts(t, kind === 'bounced' ? { bouncedCount: 1, deliveredCount: -1 } : { failedCount: 1, deliveredCount: -1 });
    if (kind === 'bounced' && /hard|permanent|does not exist|unknown user/i.test(str(why))) await addOptOut(t.orgId, str(t.data.email), 'Email', 'Bounced', str(why));
  }
  return true;
}

/** An email came in from someone we emailed in the last 30 days: their last message is replied. */
export async function markReplied(orgId: string, from: string) {
  const email = from.toLowerCase().trim();
  if (!email.includes('@')) return;
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const ts = (await rawRecords(orgId, 'MailingTrace', sql`lower(${records.data}->>'email') = ${email} and ${records.data}->>'channel' = 'Email'`, 200)).filter((t) => str(t.data.sentAt) >= since && !t.data.repliedAt);
  const last = ts.sort((a, b) => str(b.data.sentAt).localeCompare(str(a.data.sentAt)))[0];
  if (!last) return;
  await patchData(orgId, last.id, { repliedAt: new Date().toISOString(), status: 'Replied' });
  if (!last.data.isTest && !isId(last.data.journey)) await bump(orgId, campaignOf(last), { repliedCount: 1 });
}

/* ------------------------------------------------------------------ */
/* Where an enquiry came from                                          */
/* ------------------------------------------------------------------ */

/** Ties an enquiry to the tracked link and campaign its visitor came through (first touch). */
export async function attributeEnquiry(orgId: string, enquiryId: string) {
  const e = await rawRecord(orgId, 'Enquiry', enquiryId);
  if (!e || isId(e.data.trackedLink)) return;
  const vid = str(e.data.visitorId);
  const visits = vid ? (await rawRecords(orgId, 'WebVisit', eqData('visitorId', vid), 500)).sort((a, b) => str(a.data.visitedAt).localeCompare(str(b.data.visitedAt))) : [];
  const patch: Values = {};
  for (const v of visits) {
    let u: URL;
    try {
      u = new URL(str(v.data.pageUrl));
    } catch {
      continue;
    }
    const code = u.searchParams.get('vn_l');
    if (code && /^[A-Za-z0-9]{4,12}$/.test(code)) {
      const [link] = await rawRecords(orgId, 'MarketingLink', eqData('code', code), 1);
      if (link) {
        patch.trackedLink = link.id;
        if (isId(link.data.campaign)) patch.campaign = link.data.campaign;
        if (isId(link.data.emailCampaign)) patch.emailCampaign = link.data.emailCampaign;
        if (isId(link.data.smsCampaign)) patch.smsCampaign = link.data.smsCampaign;
        break;
      }
    }
    const tag = str(v.data.utmCampaign);
    if (tag && !patch.campaign) {
      const [c] = (await rawRecords(orgId, 'Campaign', undefined, 2000)).filter((x) => str(x.data.utmCampaign).toLowerCase() === tag.toLowerCase());
      if (c) patch.campaign = c.id;
    }
  }
  if (isId(e.data.campaign)) delete patch.campaign;
  if (Object.keys(patch).length) await patchData(orgId, e.id, patch);
}
