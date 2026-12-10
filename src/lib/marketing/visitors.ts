/**
 * Visitors on the website now (from the tracking script), and messages to them. A message to a
 * visitor waits on their chat until their next action on a tracked page (a page view, or the chat
 * box checking in), then opens the chat box with it. Server-only.
 */
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { saveRecord } from '@/lib/data/records';
import { isId, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { byIds, type Result } from './common';

export interface Pending {
  text: string;
  by: string;
  at: string;
}
export interface OnlineVisitor {
  vid: string;
  lastAt: string;
  firstAt: string;
  pages: number;
  lastPage: string;
  lastTitle: string;
  referrer: string;
  source: string;
  campaign: string;
  place: string;
  enquiry?: { id: string; name: string };
  contact?: { id: string; name: string };
  chat?: { id: string; status: string; waiting: number };
}

const VID = /^[A-Za-z0-9_-]{8,64}$/;
const stamp = () => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
export const pendingOf = (c: RawRecord | null): Pending[] => (Array.isArray(c?.data.pendingMessages) ? (c!.data.pendingMessages as Pending[]) : []);

/** Visitors seen in the last `minutes`, most recent first. */
export async function onlineVisitors(orgId: string, minutes = 30): Promise<OnlineVisitor[]> {
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  const today = new Date(Date.now() - 12 * 3600_000).toISOString();
  const recent = await rawRecords(orgId, 'WebVisit', sql`${records.data}->>'visitedAt' >= ${today}`, 20000);
  const by = new Map<string, RawRecord[]>();
  for (const v of recent) {
    const k = str(v.data.visitorId);
    if (k) by.set(k, [...(by.get(k) ?? []), v]);
  }
  const online = [...by.entries()].filter(([, vs]) => vs.some((v) => str(v.data.visitedAt) >= since));
  const enquiries = await byIds(orgId, 'Enquiry', online.flatMap(([, vs]) => vs.map((v) => str(v.data.enquiry))));
  const contacts = await byIds(orgId, 'Contact', online.flatMap(([, vs]) => vs.map((v) => str(v.data.contact))));
  const chats = await rawRecords(orgId, 'ChatConversation', sql`${records.data}->>'channel' = 'Website Chat' and ${records.data} ? 'visitorId' and ${records.data}->>'status' <> 'Closed'`, 5000);
  return online
    .map(([vid, vs]) => {
      const sorted = [...vs].sort((a, b) => str(a.data.visitedAt).localeCompare(str(b.data.visitedAt)));
      const last = sorted[sorted.length - 1];
      const e = enquiries.get(str(vs.find((v) => isId(v.data.enquiry))?.data.enquiry));
      const c = contacts.get(str(vs.find((v) => isId(v.data.contact))?.data.contact));
      const chat = chats.find((x) => str(x.data.visitorId) === vid);
      return {
        vid,
        lastAt: str(last.data.visitedAt),
        firstAt: str(sorted[0].data.visitedAt),
        pages: vs.length,
        lastPage: str(last.data.pageUrl),
        lastTitle: str(last.data.pageTitle),
        referrer: str(sorted[0].data.referrer),
        source: str(sorted.find((v) => v.data.utmSource)?.data.utmSource),
        campaign: str(sorted.find((v) => v.data.utmCampaign)?.data.utmCampaign),
        place: [last.data.city, last.data.region, last.data.country].map(str).filter(Boolean).join(', '),
        ...(e ? { enquiry: { id: e.id, name: e.name } } : {}),
        ...(c ? { contact: { id: c.id, name: c.name } } : {}),
        ...(chat ? { chat: { id: chat.id, status: str(chat.data.status), waiting: pendingOf(chat).length } } : {}),
      };
    })
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

async function chatFor(cu: CU, vid: string) {
  const [open] = await rawRecords(cu.org.id, 'ChatConversation', sql`${records.data}->>'visitorId' = ${vid} and ${records.data}->>'channel' = 'Website Chat' and ${records.data}->>'status' <> 'Closed'`, 1);
  if (open) return open;
  const [last] = (await rawRecords(cu.org.id, 'WebVisit', sql`${records.data}->>'visitorId' = ${vid}`, 200)).sort((a, b) => str(b.data.visitedAt).localeCompare(str(a.data.visitedAt)));
  const where = str(last?.data.city) || str(last?.data.country);
  const { id } = await saveRecord(
    cu,
    'ChatConversation',
    null,
    { channel: 'Website Chat', status: 'Active', visitorName: `Visitor${where ? ` from ${where}` : ''}`, startedAt: new Date().toISOString(), pageUrl: str(last?.data.pageUrl).slice(0, 255) || undefined, visitorId: vid, enquiry: last?.data.enquiry, contact: last?.data.contact },
    { quiet: true, skipDuplicateCheck: true },
  );
  return (await rawRecord(cu.org.id, 'ChatConversation', id))!;
}

/** A message to one or several visitors; each sees it at their next action on the website. */
export async function messageVisitors(cu: CU, vids: string[], text: string): Promise<Result> {
  const msg = str(text).slice(0, 2000);
  const list = [...new Set(vids.filter((v) => VID.test(v)))].slice(0, 100);
  if (!msg) return { ok: false, error: 'Write the message' };
  if (!list.length) return { ok: false, error: 'Choose the visitors' };
  for (const vid of list) {
    const c = await chatFor(cu, vid);
    await queue(cu, c, msg);
  }
  return { ok: true, message: `Message waiting for ${list.length} visitor${list.length > 1 ? 's' : ''}: they see it at their next click on the website` };
}

async function queue(cu: CU, c: RawRecord, msg: string) {
  const by = cu.user.name ?? 'Us';
  await patchData(cu.org.id, c.id, {
    pendingMessages: [...pendingOf(c), { text: msg, by, at: new Date().toISOString() }].slice(-20),
    transcript: `${str(c.data.transcript)}\n[${stamp()}] ${by}: ${msg}`.trim().slice(-120_000),
    status: 'Active',
    ...(c.ownerId ? {} : { ownerId: cu.user.id }),
  });
}

/** A reply from Vinnora in a website chat. */
export async function replyToVisitor(cu: CU, convoId: string, text: string): Promise<Result> {
  const c = await rawRecord(cu.org.id, 'ChatConversation', convoId);
  if (!c || str(c.data.channel) !== 'Website Chat') return { ok: false, error: 'Not a website chat' };
  const msg = str(text).slice(0, 2000);
  if (!msg) return { ok: false, error: 'Write the message' };
  if (!str(c.data.visitorId)) return { ok: false, error: 'This chat is from before visitor tracking: the visitor can’t be reached here' };
  await queue(cu, c, msg);
  return { ok: true, message: 'Sent: the visitor sees it at their next click' };
}

/** Messages waiting for a visitor: handed over (and cleared) when the visitor's browser checks in. */
export async function takePending(orgId: string, vid: string): Promise<{ id: string; messages: Pending[]; title: string } | null> {
  if (!VID.test(vid)) return null;
  const [c] = await rawRecords(orgId, 'ChatConversation', sql`${records.data}->>'visitorId' = ${vid} and ${records.data}->>'channel' = 'Website Chat' and jsonb_array_length(coalesce(${records.data}->'pendingMessages', '[]'::jsonb)) > 0`, 1);
  if (!c) return null;
  const messages = pendingOf(c);
  await patchData(orgId, c.id, { pendingMessages: null });
  return { id: c.id, messages, title: messages[messages.length - 1]?.by ?? '' };
}
