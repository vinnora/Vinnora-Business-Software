/**
 * Live chat: channels (the button, colours and greeting of each chat window), chatbots run step by
 * step, canned responses (:shortcut), operator commands (/lead, /ticket, /history, /tickets, /help,
 * /leave), joining and closing a chat, ratings, and the session and operator figures. The website
 * script and the visitor side are in src/app/api/track and src/lib/sales/tracking.ts. Server-only.
 */
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { saveRecord } from '@/lib/data/records';
import { isId, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import { bump } from '@/lib/marketing/common';
import { pendingOf } from '@/lib/marketing/visitors';
import { appOrigin, rateToken, type Result, type Values } from './common';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[A-Za-z]{2,}$/;
const stamp = () => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const addLine = (c: RawRecord, who: string, text: string) => `${str(c.data.transcript)}\n[${stamp()}] ${who}: ${text}`.trim().slice(-120_000);

/* ------------------------------------------------------------------ */
/* Channels                                                            */
/* ------------------------------------------------------------------ */

export interface ChannelConfig {
  id: string;
  title: string;
  button: string;
  colour: string;
  greeting: string;
  pages: string[];
  bot: boolean;
}

export async function channelConfig(orgId: string, id: string, orgName: string): Promise<ChannelConfig | null> {
  const c = isId(id) ? await rawRecord(orgId, 'LiveChatChannel', id) : null;
  if (!c || c.data.isActive === false) return null;
  const colour = /^#[0-9a-f]{3,8}$/i.test(str(c.data.colour)) ? str(c.data.colour) : '#c2410c';
  return {
    id: c.id,
    title: str(c.data.headerText) || orgName,
    button: str(c.data.buttonText) || 'Chat with us',
    colour,
    greeting: str(c.data.greeting),
    pages: str(c.data.pages).split(',').map((p) => p.trim()).filter(Boolean),
    bot: isId(c.data.chatbot),
  };
}

/* ------------------------------------------------------------------ */
/* Chatbots                                                            */
/* ------------------------------------------------------------------ */

interface BotState {
  bot: string;
  at?: string; // the step waiting for an answer
  answers: Record<string, string>;
  email?: string;
  mobile?: string;
}
export interface BotOut {
  messages: { text: string; by: string }[];
  options?: string[];
}

const stepsOf = async (orgId: string, botId: string) => (await rawRecords(orgId, 'ChatbotStep', sql`${records.data}->>'chatbot' = ${botId}`, 200)).sort((a, b) => num(a.data.sequence) - num(b.data.sequence));
const answersOf = (s: RawRecord) => str(s.data.answers).split('\n').map((x) => x.trim()).filter(Boolean);
const NEEDS_INPUT = ['Question', 'Email', 'Phone', 'Free Input'];

/** The step after `from` (by order) whose "only if" is met. */
function nextStep(steps: RawRecord[], fromIndex: number, st: BotState): RawRecord | undefined {
  for (let i = fromIndex + 1; i < steps.length; i++) {
    const s = steps[i];
    if (!isId(s.data.onlyIfStep)) return s;
    if (str(st.answers[str(s.data.onlyIfStep)]).toLowerCase() === str(s.data.onlyIfAnswer).toLowerCase()) return s;
  }
  return undefined;
}

/** Starts a channel's chatbot on a new conversation: its first messages, up to the first question. */
export async function startBot(admin: CU, convo: RawRecord, botId: string): Promise<BotOut> {
  const st: BotState = { bot: botId, answers: {} };
  return runFrom(admin, convo, st, -1);
}

/** The visitor's message as the answer to the waiting step, then on to the next ones. */
export async function botTurn(admin: CU, convo: RawRecord, message: string): Promise<BotOut | null> {
  const st = convo.data._bot as BotState | undefined;
  if (!st?.bot || !st.at) return null;
  const steps = await stepsOf(admin.org.id, st.bot);
  const i = steps.findIndex((s) => s.id === st.at);
  const step = steps[i];
  if (!step) return null;
  const kind = str(step.data.stepType);
  const m = message.trim();
  if (kind === 'Question') {
    const opts = answersOf(step);
    const pick = opts.find((o) => o.toLowerCase() === m.toLowerCase()) ?? (/^\d+$/.test(m) ? opts[Number(m) - 1] : undefined);
    if (opts.length && !pick) return { messages: [{ text: `Please choose one of: ${opts.join(' · ')}`, by: 'Bot' }], options: opts };
    st.answers[step.id] = pick ?? m;
  } else if (kind === 'Email') {
    const e = /[^\s@<>,;]+@[^\s@<>,;]+\.[A-Za-z]{2,}/.exec(m)?.[0]?.toLowerCase();
    if (!e || !EMAIL.test(e)) return { messages: [{ text: 'That doesn’t look like an email address. Could you type it again?', by: 'Bot' }] };
    st.email = e;
    st.answers[step.id] = e;
    await patchData(admin.org.id, convo.id, { email: e });
  } else if (kind === 'Phone') {
    const d = m.replace(/\D/g, '');
    if (d.length < 10 || d.length > 13) return { messages: [{ text: 'Please type a mobile number (10 digits).', by: 'Bot' }] };
    st.mobile = d.slice(-10);
    st.answers[step.id] = st.mobile;
    await patchData(admin.org.id, convo.id, { mobile: st.mobile });
  } else st.answers[step.id] = m.slice(0, 1000);
  return runFrom(admin, convo, st, i);
}

async function runFrom(admin: CU, convo: RawRecord, st: BotState, fromIndex: number): Promise<BotOut> {
  const orgId = admin.org.id;
  const steps = await stepsOf(orgId, st.bot);
  const out: BotOut = { messages: [] };
  let at = fromIndex;
  let transcript = str(convo.data.transcript);
  const say = (text: string) => {
    out.messages.push({ text, by: 'Bot' });
    transcript = `${transcript}\n[${stamp()}] Bot: ${text}`.trim();
  };
  let status = 'With Chatbot';
  const patch: Values = {};
  for (let guard = 0; guard < 40; guard++) {
    const s = nextStep(steps, at, st);
    if (!s) {
      // The script ran out: a person takes over.
      status = 'Waiting';
      st.at = undefined;
      break;
    }
    at = steps.indexOf(s);
    const kind = str(s.data.stepType);
    const text = str(s.data.message);
    if (NEEDS_INPUT.includes(kind)) {
      say(text);
      st.at = s.id;
      if (kind === 'Question') out.options = answersOf(s);
      break;
    }
    if (text) say(text);
    if (kind === 'Forward to Operator') {
      status = 'Waiting';
      st.at = undefined;
      break;
    }
    if (kind === 'End') {
      status = 'Closed';
      st.at = undefined;
      patch.endedAt = new Date().toISOString();
      break;
    }
    if (kind === 'Create Enquiry' && !isId(convo.data.enquiry)) {
      const { receiveLead } = await import('@/lib/sales/inbound');
      const r = await receiveLead(admin, { lastName: str(convo.data.visitorName) || st.email?.split('@')[0] || 'Chat visitor', email: st.email, mobile: st.mobile, source: 'Live Chat', message: transcript.slice(-4000), visitorId: str(convo.data.visitorId) || undefined });
      if (r.object === 'Enquiry') patch.enquiry = r.id;
    }
    if (kind === 'Create Ticket' && !isId(convo.data.ticket)) {
      const t = await chatTicket(admin, { ...convo, data: { ...convo.data, email: st.email ?? convo.data.email, mobile: st.mobile ?? convo.data.mobile, transcript } }, Object.values(st.answers)[0] || 'Chat request');
      patch.ticket = t.id;
      say(`Your ticket number is ${t.name}. We’ll keep you posted by email.`);
    }
  }
  patch._bot = st;
  patch.status = status;
  patch.transcript = transcript.slice(-120_000);
  await patchData(orgId, convo.id, patch);
  if (status === 'Waiting' && !out.messages.some((m) => /moment|connect/i.test(m.text))) {
    out.messages.push({ text: 'Connecting you to someone from our team…', by: 'Bot' });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Tickets and enquiries from a chat                                   */
/* ------------------------------------------------------------------ */

export async function chatTicket(cu: CU, c: RawRecord, subject: string): Promise<{ id: string; name: string }> {
  if (isId(c.data.ticket)) {
    const t = await rawRecord(cu.org.id, 'Ticket', c.data.ticket);
    if (t) return { id: t.id, name: t.name };
  }
  const { findPerson } = await import('@/lib/sales/inbound');
  const match = await findPerson(cu.org.id, str(c.data.email), str(c.data.mobile));
  const contact = match?.object === 'Contact' ? match.record.id : isId(c.data.contact) ? str(c.data.contact) : undefined;
  const customer = match?.object === 'Customer' ? match.record.id : match?.object === 'Contact' ? str(match.record.data.customer) || undefined : isId(c.data.customer) ? str(c.data.customer) : undefined;
  const channel = isId(c.data.liveChannel) ? await rawRecord(cu.org.id, 'LiveChatChannel', c.data.liveChannel) : null;
  const { id } = await saveRecord(cu, 'Ticket', null, {
    subject: str(subject).slice(0, 255) || 'Chat request',
    description: str(c.data.transcript).slice(-30000),
    channel: 'Chat',
    contact,
    customer,
    team: isId(channel?.data.team) ? channel!.data.team : isId(c.data.team) ? c.data.team : undefined,
    priority: 'Medium',
    ticketType: 'Query',
  });
  await patchData(cu.org.id, c.id, { ticket: id });
  const t = await rawRecord(cu.org.id, 'Ticket', id);
  return { id, name: t?.name ?? 'ticket' };
}

/* ------------------------------------------------------------------ */
/* Operators                                                           */
/* ------------------------------------------------------------------ */

const HELP = [
  ':shortcut — a canned response (type its shortcut after a colon)',
  '/lead [what they want] — make an enquiry from this chat',
  '/ticket [subject] — make a support ticket from this chat',
  '/tickets [words] — find tickets of this visitor (or with these words)',
  '/history — the pages the visitor saw last',
  '/leave — leave the chat (it stays open for others)',
  '/help — this list',
].join('\n');

/** :shortcuts replaced by their canned responses. */
export async function expandCanned(orgId: string, text: string, where: 'Live Chat' | 'Tickets'): Promise<string> {
  if (!/(^|\s):[\w-]+/.test(text)) return text;
  const list = (await rawRecords(orgId, 'CannedResponse', undefined, 500)).filter((c) => ['Everywhere', where, ''].includes(str(c.data.usedIn)));
  const map = new Map(list.map((c) => [c.name.replace(/^:/, '').toLowerCase(), str(c.data.body)]));
  return text.replace(/(^|\s):([\w-]+)/g, (all, sp: string, k: string) => (map.has(k.toLowerCase()) ? sp + map.get(k.toLowerCase()) : all));
}

/** An operator's message: a command (answered to the operator only), or a reply the visitor sees. */
export async function operatorSays(cu: CU, convoId: string, raw: string): Promise<Result & { note?: string }> {
  const orgId = cu.org.id;
  const c = await rawRecord(orgId, 'ChatConversation', convoId);
  if (!c) return { ok: false, error: 'Chat not found' };
  const text = str(raw).slice(0, 4000);
  if (!text) return { ok: false, error: 'Write a message' };
  const cmd = /^\/(\w+)\s*([\s\S]*)$/.exec(text);
  if (cmd) {
    const arg = cmd[2].trim();
    switch (cmd[1].toLowerCase()) {
      case 'help':
        return { ok: true, message: 'Commands', note: HELP };
      case 'leave':
        await patchData(orgId, c.id, { ...(c.ownerId === cu.user.id ? { status: 'Waiting' } : {}), transcript: addLine(c, 'System', `${cu.user.name} left the chat`) });
        return { ok: true, message: 'You left the chat; it is waiting for someone else' };
      case 'lead': {
        if (isId(c.data.enquiry)) return { ok: true, message: 'This chat already has an enquiry', href: `/app/crm/Enquiry/${c.data.enquiry}` };
        const { receiveLead } = await import('@/lib/sales/inbound');
        const r = await receiveLead(cu, { lastName: str(c.data.visitorName) || 'Chat visitor', email: str(c.data.email) || undefined, mobile: str(c.data.mobile) || undefined, source: 'Live Chat', requirement: arg.slice(0, 255) || undefined, message: str(c.data.transcript).slice(-4000), visitorId: str(c.data.visitorId) || undefined });
        if (r.object === 'Enquiry') await patchData(orgId, c.id, { enquiry: r.id });
        return { ok: true, message: `${r.action === 'created' ? 'Enquiry made' : 'Logged on'} ${r.name}`, note: `${r.object} ${r.name}: ${appOrigin()}/app/crm/${r.object}/${r.id}` };
      }
      case 'ticket': {
        const t = await chatTicket(cu, c, arg || `Chat with ${str(c.data.visitorName) || 'a visitor'}`);
        return { ok: true, message: `Ticket ${t.name} made`, note: `Ticket ${t.name}: ${appOrigin()}/app/crm/Ticket/${t.id}` };
      }
      case 'tickets': {
        const words = arg.toLowerCase();
        const email = str(c.data.email).toLowerCase();
        const all = await rawRecords(orgId, 'Ticket', words ? sql`lower(${records.data}->>'subject') like ${`%${words.replace(/[%_]/g, '')}%`}` : isId(c.data.contact) ? sql`${records.data}->>'contact' = ${str(c.data.contact)}` : isId(c.data.customer) ? sql`${records.data}->>'customer' = ${str(c.data.customer)}` : sql`lower(${records.data}->>'description') like ${`%${email || '@@none@@'}%`}`, 15);
        return { ok: true, message: `${all.length} ticket${all.length === 1 ? '' : 's'}`, note: all.length ? all.map((t) => `${t.name} · ${str(t.data.status)} · ${str(t.data.subject)}`).join('\n') : 'No tickets found' };
      }
      case 'history': {
        const vid = str(c.data.visitorId);
        if (!vid) return { ok: true, message: 'History', note: 'This visitor isn’t tracked (no tracking script, or an old chat)' };
        const visits = (await rawRecords(orgId, 'WebVisit', sql`${records.data}->>'visitorId' = ${vid}`, 500)).sort((a, b) => str(b.data.visitedAt).localeCompare(str(a.data.visitedAt)));
        const sessions = new Set(visits.map((v) => str(v.data.visitedAt).slice(0, 10))).size;
        // Without website visit tracking (Settings → Sales) only the chat's own page is known.
        if (!visits.length) return { ok: true, message: 'History', note: `Started the chat on ${str(c.data.pageUrl) || 'an unknown page'}. Turn on Website visits in Settings → Sales to see every page they saw.` };
        return { ok: true, message: 'History', note: `${visits.length} page views over ${sessions} day${sessions === 1 ? '' : 's'}:\n${visits.slice(0, 15).map((v) => `${new Date(str(v.data.visitedAt)).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${str(v.data.pageTitle) || str(v.data.pageUrl)}`).join('\n')}` };
      }
      default:
        return { ok: false, error: `Unknown command /${cmd[1]}: type /help` };
    }
  }
  const body = await expandCanned(orgId, text, 'Live Chat');
  // The operator joins: the chat is theirs and the bot stops.
  const first = !num(c.data.operatorMessages);
  const started = Date.parse(str(c.data.startedAt));
  const patch: Values = { status: 'Active', _bot: null };
  if (!c.ownerId || ['Waiting', 'With Chatbot'].includes(str(c.data.status))) patch.ownerId = cu.user.id;
  if (first && Number.isFinite(started) && !num(c.data.firstResponseSeconds)) patch.firstResponseSeconds = Math.round((Date.now() - started) / 1000);
  await patchData(orgId, c.id, patch);
  if (str(c.data.channel) === 'Website Chat') {
    const { replyToVisitor } = await import('@/lib/marketing/visitors');
    const r = await replyToVisitor(cu, c.id, body);
    if (!r.ok) return r;
  } else if (str(c.data.channel) === 'WhatsApp') {
    const { reply } = await import('@/lib/marketing/whatsapp');
    const r = await reply(cu, c.id, { text: body });
    if (!r.ok) return r;
  } else return { ok: false, error: `Reply to ${str(c.data.channel)} chats from their own app` };
  await bump(orgId, c.id, { operatorMessages: 1 });
  return { ok: true, message: 'Sent' };
}

/** Ends a chat: its length, and a rating request waiting for the visitor (when the channel asks). */
export async function closeChat(cu: CU, convoId: string): Promise<Result> {
  const c = await rawRecord(cu.org.id, 'ChatConversation', convoId);
  if (!c) return { ok: false, error: 'Chat not found' };
  if (str(c.data.status) === 'Closed') return { ok: true, message: 'Already closed' };
  const started = Date.parse(str(c.data.startedAt));
  const channel = isId(c.data.liveChannel) ? await rawRecord(cu.org.id, 'LiveChatChannel', c.data.liveChannel) : null;
  const patch: Values = { status: !num(c.data.operatorMessages) && !c.ownerId ? 'Missed' : 'Closed', endedAt: new Date().toISOString(), _bot: null, transcript: addLine(c, 'System', `${cu.user.name} closed the chat`) };
  if (Number.isFinite(started)) patch.durationMinutes = round2((Date.now() - started) / 60000);
  if (str(c.data.channel) === 'Website Chat' && str(c.data.visitorId) && (!channel || channel.data.askRating !== false) && !str(c.data.rating)) {
    patch.pendingMessages = [...pendingOf(c), { text: `Thanks for chatting with us! How did we do? ${appOrigin()}/rate/${rateToken('c', c.id)}`, by: cu.org.name, at: new Date().toISOString() }];
  }
  await patchData(cu.org.id, c.id, patch);
  return { ok: true, message: 'Chat closed' };
}

/* ------------------------------------------------------------------ */
/* Figures                                                             */
/* ------------------------------------------------------------------ */

const HAPPY = ['Excellent', 'Good'];

export async function chatStats(orgId: string, since: string) {
  const chats = await rawRecords(orgId, 'ChatConversation', sql`coalesce(${records.data}->>'startedAt', '') >= ${since}`, 50000);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const avg = (xs: number[]) => (xs.length ? round2(sum(xs) / xs.length) : 0);
  const rated = chats.filter((c) => str(c.data.rating));
  const anonymous = chats.filter((c) => !str(c.data.email) && !str(c.data.mobile) && !isId(c.data.enquiry) && !isId(c.data.contact));
  const byOp = new Map<string, RawRecord[]>();
  for (const c of chats) if (c.ownerId && num(c.data.operatorMessages)) byOp.set(c.ownerId, [...(byOp.get(c.ownerId) ?? []), c]);
  const channels = new Map<string, RawRecord[]>();
  for (const c of chats) channels.set(str(c.data.liveChannel) || str(c.data.channel), [...(channels.get(str(c.data.liveChannel) || str(c.data.channel)) ?? []), c]);
  return {
    total: chats.length,
    answered: chats.filter((c) => num(c.data.operatorMessages) > 0).length,
    missed: chats.filter((c) => str(c.data.status) === 'Missed').length,
    botOnly: chats.filter((c) => !num(c.data.operatorMessages) && c.data._bot).length,
    toEnquiry: chats.filter((c) => isId(c.data.enquiry)).length,
    toTicket: chats.filter((c) => isId(c.data.ticket)).length,
    anonymous: anonymous.length,
    notRated: chats.length - rated.length,
    happy: rated.filter((c) => HAPPY.includes(str(c.data.rating))).length,
    rated: rated.length,
    avgDuration: avg(chats.map((c) => num(c.data.durationMinutes)).filter((x) => x > 0)),
    avgFirstResponse: avg(chats.map((c) => num(c.data.firstResponseSeconds)).filter((x) => x > 0)),
    operators: [...byOp.entries()].map(([user, list]) => ({
      user,
      chats: list.length,
      avgFirstResponse: avg(list.map((c) => num(c.data.firstResponseSeconds)).filter((x) => x > 0)),
      avgDuration: avg(list.map((c) => num(c.data.durationMinutes)).filter((x) => x > 0)),
      messages: sum(list.map((c) => num(c.data.operatorMessages))),
      happy: list.filter((c) => HAPPY.includes(str(c.data.rating))).length,
      rated: list.filter((c) => str(c.data.rating)).length,
    })),
    channels: [...channels.entries()].map(([k, list]) => ({ key: k, chats: list.length })),
    recentRatings: rated.sort((a, b) => str(b.data.startedAt).localeCompare(str(a.data.startedAt))).slice(0, 20),
  };
}
