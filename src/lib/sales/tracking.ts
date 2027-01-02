/**
 * Website visits and live chat. The script from /api/track/<token> records each page a visitor views
 * (with country, state and city from their IP address), ties the visitor to their enquiry or contact
 * once they give an email, and can show a chat box with automatic replies. Server-only.
 *
 * Location comes from the headers a CDN adds (Cloudflare cf-ipcountry / cf-region / cf-ipcity, Vercel
 * x-vercel-ip-country / -country-region / -city). With "Look up locations" on in Settings → Sales,
 * visitors without them are looked up on ipapi.co, which is sent their IP address.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { NextRequest } from 'next/server';
import { getSecret } from '@/lib/auth/session';
import { records, type ChatRule } from '@/lib/db/schema';
import { saveRecord } from '@/lib/data/records';
import { isId, patchData, rawRecord, rawRecords, str, type CU } from '@/lib/finance/system';
import { istMinute } from '@/lib/india';
import { findPerson, receiveLead } from './inbound';

export interface Geo {
  ip: string;
  country?: string;
  region?: string;
  city?: string;
}

const regionName = (code: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
};

const header = (req: NextRequest, ...names: string[]) => {
  for (const n of names) {
    const v = req.headers.get(n);
    if (v && v !== 'XX' && v !== 'T1') {
      try {
        return decodeURIComponent(v);
      } catch {
        return v;
      }
    }
  }
  return undefined;
};

export function clientIp(req: NextRequest) {
  return (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? '').trim();
}

const lookups = new Map<string, Geo>();

/** Country, state and city of the visitor. */
export async function geoOf(req: NextRequest, lookup: boolean): Promise<Geo> {
  const ip = clientIp(req);
  const code = header(req, 'cf-ipcountry', 'x-vercel-ip-country', 'x-country-code');
  const geo: Geo = { ip, country: code ? regionName(code) : undefined, region: header(req, 'cf-region', 'x-vercel-ip-country-region-name', 'x-vercel-ip-country-region'), city: header(req, 'cf-ipcity', 'x-vercel-ip-city') };
  if (geo.country || !lookup || !ip || /^(127\.|10\.|192\.168\.|::1|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) return geo;
  const hit = lookups.get(ip);
  if (hit) return hit;
  try {
    const res = await fetch(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, { signal: AbortSignal.timeout(2500) });
    if (res.ok) {
      const j = (await res.json()) as Record<string, unknown>;
      Object.assign(geo, { country: str(j.country_name) || undefined, region: str(j.region) || undefined, city: str(j.city) || undefined });
    }
  } catch {
    // Location is optional.
  }
  if (lookups.size > 5000) lookups.clear();
  lookups.set(ip, geo);
  return geo;
}

/* ------------------------------------------------------------------ */
/* Visits                                                              */
/* ------------------------------------------------------------------ */

const VID = /^[A-Za-z0-9_-]{8,64}$/;

/** The enquiry and contact a visitor was already tied to. */
async function knownVisitor(orgId: string, vid: string) {
  const [v] = await rawRecords(orgId, 'WebVisit', sql`${records.data}->>'visitorId' = ${vid} and (${records.data} ? 'enquiry' or ${records.data} ? 'contact')`, 1);
  return { enquiry: isId(v?.data.enquiry) ? v.data.enquiry : undefined, contact: isId(v?.data.contact) ? v.data.contact : undefined };
}

export async function recordVisit(admin: CU, vid: string, page: { url: string; title: string; referrer: string }, geo: Geo) {
  if (!VID.test(vid)) return;
  let url: URL | null = null;
  try {
    url = new URL(page.url);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  const known = await knownVisitor(admin.org.id, vid);
  await saveRecord(
    admin,
    'WebVisit',
    null,
    {
      visitorId: vid,
      pageUrl: url.toString().slice(0, 1000),
      pageTitle: page.title.slice(0, 255) || url.pathname,
      referrer: page.referrer.slice(0, 255) || undefined,
      utmSource: url.searchParams.get('utm_source')?.slice(0, 255) || undefined,
      utmCampaign: url.searchParams.get('utm_campaign')?.slice(0, 255) || undefined,
      ipAddress: geo.ip.slice(0, 64) || undefined,
      country: geo.country,
      region: geo.region,
      city: geo.city,
      visitedAt: new Date().toISOString(),
      ...known,
    },
    { quiet: true, skipDuplicateCheck: true },
  );
}

/** A visitor gave their email (a form on the website): their visits go on their enquiry or contact. */
export async function identifyVisitor(admin: CU, vid: string, email: string) {
  if (!VID.test(vid) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const orgId = admin.org.id;
  const match = await findPerson(orgId, email, '');
  if (!match || match.object === 'Customer') return null;
  const link = match.object === 'Enquiry' ? { enquiry: match.record.id } : { contact: match.record.id };
  if (match.object === 'Enquiry' && !str(match.record.data.visitorId)) await patchData(orgId, match.record.id, { visitorId: vid });
  for (const v of await rawRecords(orgId, 'WebVisit', sql`${records.data}->>'visitorId' = ${vid}`, 2000)) if (!isId(v.data.enquiry) && !isId(v.data.contact)) await patchData(orgId, v.id, link);
  return match.object;
}

/* ------------------------------------------------------------------ */
/* Chat                                                                */
/* ------------------------------------------------------------------ */

const chatSig = (id: string) => createHmac('sha256', getSecret()).update(`vinnora-chat:${id}`).digest('base64url').slice(0, 24);
export const chatToken = (id: string) => `${id}.${chatSig(id)}`;
function openChat(token: string): string | null {
  const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{24})$/.exec(token);
  if (!m) return null;
  const a = Buffer.from(chatSig(m[1]));
  const b = Buffer.from(m[2]);
  return a.length === b.length && timingSafeEqual(a, b) ? m[1] : null;
}

/** Is the chat box shown for this country and page? Blank lists: everywhere. */
export function chatAllowed(rules: { countries?: string[]; pages?: string[] }, country: string | undefined, pageUrl: string) {
  const countries = (rules.countries ?? []).map((c) => c.trim().toLowerCase()).filter(Boolean);
  const pages = (rules.pages ?? []).map((p) => p.trim().toLowerCase()).filter(Boolean);
  if (countries.length && !countries.includes((country ?? '').toLowerCase())) return false;
  if (pages.length && !pages.some((p) => pageUrl.toLowerCase().includes(p))) return false;
  return true;
}

/** The first rule whose keywords appear in the message. */
export function botReply(rules: ChatRule[], message: string): string | null {
  const text = message.toLowerCase();
  for (const r of rules) {
    const words = r.keywords
      .split(',')
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean);
    if (words.some((w) => text.includes(w))) return r.reply;
  }
  return null;
}

const EMAIL_IN = /[^\s@<>,;]+@[^\s@<>,;]+\.[A-Za-z]{2,}/;
const MOBILE_IN = /(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/;

export async function chatMessage(
  admin: CU,
  input: { token?: string; vid: string; message: string; name?: string; pageUrl: string; channel?: string },
  geo: Geo,
): Promise<{ token: string; reply: string | null; messages?: { text: string; by: string }[]; options?: string[] }> {
  const orgId = admin.org.id;
  const cfg = admin.org.settings?.sales?.chat;
  const message = input.message.trim().slice(0, 2000);
  const stamp = istMinute().slice(11);
  let id = input.token ? openChat(input.token) : null;
  let convo = id ? await rawRecord(orgId, 'ChatConversation', id) : null;
  let fresh = false;
  const channelId = isId(input.channel) ? input.channel : isId(convo?.data.liveChannel) ? str(convo!.data.liveChannel) : '';
  const channel = channelId ? await rawRecord(orgId, 'LiveChatChannel', channelId) : null;
  if (!convo) {
    const { id: newId } = await saveRecord(
      admin,
      'ChatConversation',
      null,
      {
        channel: 'Website Chat',
        status: 'Waiting',
        visitorName: input.name?.slice(0, 255) || `Visitor${geo.city ? ` from ${geo.city}` : geo.country ? ` from ${geo.country}` : ''}`,
        startedAt: new Date().toISOString(),
        pageUrl: input.pageUrl.slice(0, 255),
        ...(VID.test(input.vid) ? { visitorId: input.vid } : {}),
        ...(channel ? { liveChannel: channel.id, team: isId(channel.data.team) ? channel.data.team : undefined } : {}),
        transcript: (channel ? str(channel.data.greeting) : cfg?.greeting) ? `[${stamp}] Bot: ${channel ? str(channel.data.greeting) : cfg?.greeting}` : '',
      },
      { quiet: true, skipDuplicateCheck: true },
    );
    id = newId;
    convo = await rawRecord(orgId, 'ChatConversation', id);
    fresh = true;
  }
  if (!convo || !id) throw new Error('chat not saved');
  // A channel with a chatbot: the bot answers until it hands over (or a person joins).
  {
    const { bump } = await import('@/lib/marketing/common');
    await bump(orgId, id, { visitorMessages: 1 });
    const bot = channel && isId(channel.data.chatbot) ? str(channel.data.chatbot) : '';
    const botOn = fresh ? Boolean(bot) : str(convo.data.status) === 'With Chatbot';
    if (botOn) {
      const live = await import('@/lib/service/livechat');
      await patchData(orgId, id, { transcript: `${str(convo.data.transcript)}
[${stamp}] Visitor: ${message}`.trim().slice(-120_000) });
      convo = (await rawRecord(orgId, 'ChatConversation', id))!;
      const out = fresh ? await live.startBot(admin, convo, bot) : await live.botTurn(admin, convo, message);
      if (out) return { token: chatToken(id), reply: null, messages: out.messages, ...(out.options?.length ? { options: out.options } : {}) };
    }
  }
  const lines = [str(convo.data.transcript), `[${stamp}] Visitor: ${message}`];
  const patch: Record<string, unknown> = {};

  // Contact details in the message: an enquiry (or the person we already know) for the team to follow up.
  const email = EMAIL_IN.exec(message)?.[0];
  const mobile = MOBILE_IN.exec(message)?.[0];
  let reply = botReply(cfg?.rules ?? [], message);
  if ((email || mobile) && !isId(convo.data.enquiry)) {
    const r = await receiveLead(admin, {
      lastName: input.name || (email ? email.split('@')[0] : `Chat visitor ${mobile}`),
      email,
      mobile,
      source: 'Live Chat',
      message: lines.filter(Boolean).join('\n').slice(-4000),
      visitorId: input.vid,
      country: geo.country,
      city: geo.city,
    });
    if (r.object === 'Enquiry') patch.enquiry = r.id;
    if (email) patch.email = email;
    if (mobile) patch.mobile = mobile;
    if (VID.test(input.vid) && email) await identifyVisitor(admin, input.vid, email);
    reply ??= 'Thank you! Someone from our team will get back to you shortly.';
  }
  // Someone from the team is in the chat: no automatic answers, their replies come through.
  const staffed = str(convo.data.status) === 'Active';
  if (staffed) reply = null;
  else reply ??= !isId(convo.data.enquiry) && !email && !mobile ? 'Thanks for your message. Could you share your email or mobile number so our team can reach you?' : cfg?.offlineMessage || 'Thanks, our team will reply soon.';
  if (reply) lines.push(`[${stamp}] Bot: ${reply}`);
  patch.transcript = lines.filter(Boolean).join('\n').slice(-120_000);
  await patchData(orgId, id, patch);
  const { takePending } = await import('@/lib/marketing/visitors');
  const waiting = VID.test(input.vid) ? await takePending(orgId, input.vid) : null;
  return { token: chatToken(id), reply, ...(waiting ? { messages: waiting.messages.map((m) => ({ text: m.text, by: m.by })) } : {}) };
}
