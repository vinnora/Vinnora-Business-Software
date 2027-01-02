/**
 * WhatsApp Business on the Meta Cloud API: accounts (as many numbers as you like, each with its own
 * team), templates (synced from Meta or submitted for approval, with headers, variables, footers and
 * buttons), sending from campaigns and from any record, and the webhook that brings in replies and
 * delivery / read receipts. Conversations are live chats: replies are free for 24 hours after the
 * person's last message; after that only an approved template can start the conversation again.
 * Server-only.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { saveRecord } from '@/lib/data/records';
import { isId, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { normalizeMobile } from '@/lib/automation/senders';
import { eqData } from '@/lib/inventory/stock';
import { mobileKey } from './audience';
import { fill, personOf, recordSecret, seal, type Person, type Result } from './common';
import { graph, sendWa, type Sent } from './senders';

export const WINDOW_MS = 24 * 3600_000;

export interface WaMessage {
  dir: 'in' | 'out';
  at: string;
  text: string;
  kind?: string;
  media?: string;
  id?: string;
  status?: string;
  by?: string;
}

export async function accounts(orgId: string) {
  return (await rawRecords(orgId, 'WhatsappAccount', undefined, 100)).sort((a, b) => Number(b.data.isDefault === true) - Number(a.data.isDefault === true) || a.name.localeCompare(b.name));
}
export async function defaultAccount(orgId: string): Promise<RawRecord | null> {
  return (await accounts(orgId)).find((a) => recordSecret(a)) ?? null;
}

/** Connects an account: saves the access token (and app secret for the webhook), then checks it with Meta. */
export async function connectAccount(cu: CU, id: string, input: { token: string; appSecret?: string }): Promise<Result> {
  const a = await rawRecord(cu.org.id, 'WhatsappAccount', id);
  if (!a) return { ok: false, error: 'Account not found' };
  const token = str(input.token);
  if (token.length < 20) return { ok: false, error: 'Paste the permanent access token from Meta' };
  const r = await graph(token, encodeURIComponent(str(a.data.phoneNumberId)), { query: { fields: 'display_phone_number,verified_name,quality_rating' } });
  const patch: Record<string, unknown> = { _secret: seal(token), status: r.ok ? 'Connected' : 'Error', lastError: r.ok ? null : r.error.slice(0, 250) };
  if (input.appSecret) patch._appSecret = seal(str(input.appSecret));
  if (!str(a.data.verifyToken)) patch.verifyToken = randomBytes(12).toString('base64url');
  if (r.ok && r.json.display_phone_number) patch.displayNumber = str(r.json.display_phone_number);
  await patchData(cu.org.id, id, patch);
  return r.ok ? { ok: true, message: `Connected: ${str(r.json.verified_name) || a.name}` } : { ok: false, error: `Meta said: ${r.error}` };
}

/* ------------------------------------------------------------------ */
/* Templates                                                           */
/* ------------------------------------------------------------------ */

export const parseButtons = (raw: unknown) =>
  str(raw)
    .split('\n')
    .map((l) => l.split('|').map((x) => x.trim()))
    .filter((p) => p[0] && p[1])
    .slice(0, 10)
    .map(([kind, text, value]) => ({ kind: kind.toUpperCase(), text, value: value ?? '' }));

function variableValue(spec: string, p: Person | null) {
  if (spec.startsWith('text:')) return spec.slice(5);
  return fill(`{{${spec}}}`, p) || '-';
}

/** The parameters of a template for a person. */
export function templatePayload(t: RawRecord, p: Person | null) {
  const vars = new Map(
    str(t.data.variables)
      .split('\n')
      .map((l) => l.split('=').map((x) => x.trim()))
      .filter((x) => /^\d+$/.test(x[0]) && x[1])
      .map(([n, spec]) => [n, spec]),
  );
  const count = (s: string) => new Set([...s.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1])).size;
  const components: Record<string, unknown>[] = [];
  const header = str(t.data.headerType);
  const media = str(t.data.headerMediaUrl);
  if (['Image', 'Video', 'Document'].includes(header) && media) {
    const k = header.toLowerCase();
    components.push({ type: 'header', parameters: [{ type: k, [k]: { link: media } }] });
  } else if (header === 'Text' && count(str(t.data.headerText))) components.push({ type: 'header', parameters: [{ type: 'text', text: variableValue(vars.get('h1') ?? 'first_name', p) }] });
  const n = count(str(t.data.body));
  if (n) components.push({ type: 'body', parameters: Array.from({ length: n }, (_, i) => ({ type: 'text', text: variableValue(vars.get(String(i + 1)) ?? 'first_name', p).slice(0, 1000) })) });
  return { type: 'template', template: { name: str(t.data.templateName), language: { code: str(t.data.language) || 'en' }, ...(components.length ? { components } : {}) } };
}

/** The template's text for a person, to keep in the conversation. */
export function templateText(t: RawRecord, p: Person | null) {
  const payload = templatePayload(t, p);
  const body = (payload.template.components?.find((c) => c.type === 'body')?.parameters as { text: string }[] | undefined) ?? [];
  return str(t.data.body).replace(/\{\{(\d+)\}\}/g, (_, i: string) => body[Number(i) - 1]?.text ?? '');
}

export async function campaignPayload(orgId: string, c: RawRecord, p: Person) {
  const account = (await rawRecord(orgId, 'WhatsappAccount', c.data.account)) ?? (await defaultAccount(orgId));
  const t = await rawRecord(orgId, 'WhatsappTemplate', c.data.template);
  if (t) return { account, payload: templatePayload(t, p) as Record<string, unknown> };
  const text = fill(str(c.data.message), p);
  const media = str(c.data.mediaUrl);
  const button = str(c.data.buttonUrl) ? `\n${str(c.data.buttonText) || 'Open'}: ${str(c.data.buttonUrl)}` : '';
  return { account, payload: media ? { type: /\.pdf($|\?)/i.test(media) ? 'document' : /\.(mp4|3gp)($|\?)/i.test(media) ? 'video' : 'image', [/\.pdf($|\?)/i.test(media) ? 'document' : /\.(mp4|3gp)($|\?)/i.test(media) ? 'video' : 'image']: { link: media, caption: `${text}${button}`.slice(0, 1024) } } : { type: 'text', text: { body: `${text}${button}`.slice(0, 4096), preview_url: true } } };
}

const CATEGORY: Record<string, string> = { Marketing: 'MARKETING', Utility: 'UTILITY', Authentication: 'AUTHENTICATION' };
const STATUS: Record<string, string> = { APPROVED: 'Approved', PENDING: 'Pending', REJECTED: 'Rejected', PAUSED: 'Paused', DISABLED: 'Disabled', IN_APPEAL: 'Pending' };

/** Brings in the templates Meta has for the account (new ones added, statuses updated). */
export async function syncTemplates(cu: CU, accountId: string): Promise<Result> {
  const a = await rawRecord(cu.org.id, 'WhatsappAccount', accountId);
  const token = recordSecret(a);
  if (!a || !token || !str(a.data.businessAccountId)) return { ok: false, error: 'Connect the account and fill in its Business Account ID first' };
  const r = await graph(token, `${encodeURIComponent(str(a.data.businessAccountId))}/message_templates`, { query: { fields: 'id,name,status,category,language,components,rejected_reason', limit: '200' } });
  if (!r.ok) return { ok: false, error: `Meta said: ${r.error}` };
  const have = await rawRecords(cu.org.id, 'WhatsappTemplate', eqData('account', accountId), 1000);
  let added = 0;
  let updated = 0;
  for (const m of (r.json.data as Record<string, unknown>[] | undefined) ?? []) {
    const comps = (m.components as Record<string, unknown>[] | undefined) ?? [];
    const head = comps.find((c) => c.type === 'HEADER');
    const v: Record<string, unknown> = {
      templateName: str(m.name),
      language: str(m.language),
      category: Object.keys(CATEGORY).find((k) => CATEGORY[k] === m.category) ?? 'Marketing',
      body: str(comps.find((c) => c.type === 'BODY')?.text),
      footer: str(comps.find((c) => c.type === 'FOOTER')?.text) || undefined,
      headerType: head ? { TEXT: 'Text', IMAGE: 'Image', VIDEO: 'Video', DOCUMENT: 'Document', LOCATION: 'Location' }[str(head.format)] ?? 'None' : 'None',
      headerText: head?.format === 'TEXT' ? str(head.text) : undefined,
      buttons:
        ((comps.find((c) => c.type === 'BUTTONS')?.buttons as Record<string, unknown>[] | undefined) ?? [])
          .map((b) => (b.type === 'URL' ? `URL|${str(b.text)}|${str(b.url)}` : b.type === 'PHONE_NUMBER' ? `PHONE|${str(b.text)}|${str(b.phone_number)}` : `REPLY|${str(b.text)}`))
          .join('\n') || undefined,
      account: accountId,
    };
    const hit = have.find((t) => str(t.data.metaTemplateId) === str(m.id) || (str(t.data.templateName) === v.templateName && str(t.data.language) === v.language));
    const sys = { status: STATUS[str(m.status)] ?? 'Pending', metaTemplateId: str(m.id), rejectedReason: str(m.rejected_reason) && m.rejected_reason !== 'NONE' ? str(m.rejected_reason) : null };
    if (hit) {
      await patchData(cu.org.id, hit.id, sys);
      updated++;
    } else {
      const { id } = await saveRecord(cu, 'WhatsappTemplate', null, { ...v, name: str(m.name).replace(/_/g, ' ') }, { quiet: true, skipDuplicateCheck: true });
      await patchData(cu.org.id, id, sys);
      added++;
    }
  }
  return { ok: true, message: `${added} template${added === 1 ? '' : 's'} added, ${updated} updated` };
}

/** Sends a template to Meta for approval. */
export async function submitTemplate(cu: CU, id: string): Promise<Result> {
  const t = await rawRecord(cu.org.id, 'WhatsappTemplate', id);
  if (!t) return { ok: false, error: 'Template not found' };
  const a = (await rawRecord(cu.org.id, 'WhatsappAccount', t.data.account)) ?? (await defaultAccount(cu.org.id));
  const token = recordSecret(a);
  if (!a || !token || !str(a.data.businessAccountId)) return { ok: false, error: 'Connect a WhatsApp account with its Business Account ID first' };
  const name = str(t.data.templateName).toLowerCase();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) return { ok: false, error: 'The template name may only have lower-case letters, digits and underscores' };
  const body = str(t.data.body);
  const n = new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1])).size;
  const components: Record<string, unknown>[] = [];
  const header = str(t.data.headerType);
  if (header === 'Text' && str(t.data.headerText)) components.push({ type: 'HEADER', format: 'TEXT', text: str(t.data.headerText) });
  else if (['Image', 'Video', 'Document'].includes(header)) components.push({ type: 'HEADER', format: header.toUpperCase(), ...(str(t.data.headerMediaUrl) ? { example: { header_url: [str(t.data.headerMediaUrl)] } } : {}) });
  else if (header === 'Location') components.push({ type: 'HEADER', format: 'LOCATION' });
  components.push({ type: 'BODY', text: body, ...(n ? { example: { body_text: [Array.from({ length: n }, (_, i) => `sample${i + 1}`)] } } : {}) });
  if (str(t.data.footer)) components.push({ type: 'FOOTER', text: str(t.data.footer) });
  const buttons = parseButtons(t.data.buttons).map((b) => (b.kind === 'URL' ? { type: 'URL', text: b.text, url: b.value } : b.kind === 'PHONE' ? { type: 'PHONE_NUMBER', text: b.text, phone_number: b.value } : { type: 'QUICK_REPLY', text: b.text }));
  if (buttons.length) components.push({ type: 'BUTTONS', buttons });
  const r = await graph(token, `${encodeURIComponent(str(a.data.businessAccountId))}/message_templates`, { body: { name, language: str(t.data.language) || 'en', category: CATEGORY[str(t.data.category)] ?? 'MARKETING', components } });
  if (!r.ok) return { ok: false, error: `Meta said: ${r.error}` };
  await patchData(cu.org.id, t.id, { status: STATUS[str(r.json.status)] ?? 'Pending', metaTemplateId: str(r.json.id), account: a.id });
  return { ok: true, message: 'Sent to Meta for approval. Sync templates later to see the result.' };
}

/** May this user send this template? */
export function mayUse(cu: CU, t: RawRecord) {
  const only = str(t.data.allowedUsers)
    .split(/[\s,;]+/)
    .map((x) => x.toLowerCase())
    .filter(Boolean);
  return !only.length || only.includes(str(cu.user.email).toLowerCase());
}

/* ------------------------------------------------------------------ */
/* Conversations                                                       */
/* ------------------------------------------------------------------ */

export const messagesOf = (c: RawRecord | null): WaMessage[] => (Array.isArray(c?.data._messages) ? (c!.data._messages as WaMessage[]) : []);
const stamp = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

async function addMessage(orgId: string, c: RawRecord, m: WaMessage, extra: Record<string, unknown> = {}) {
  const list = [...messagesOf(c), m].slice(-500);
  const who = m.dir === 'in' ? str(c.data.visitorName) || 'Customer' : m.by || 'Us';
  const line = `[${stamp(m.at)}] ${who}: ${m.kind && m.kind !== 'text' ? `[${m.kind}] ` : ''}${m.text}`;
  await patchData(orgId, c.id, { _messages: list, transcript: `${str(c.data.transcript)}\n${line}`.trim().slice(-120_000), ...extra });
}

/** Next team member of the account, in turn. */
async function nextMember(orgId: string, account: RawRecord): Promise<string | null> {
  const members = (await rawRecords(orgId, 'WhatsappAccountUser', eqData('account', account.id), 100)).filter((m) => m.data.isActive !== false && isId(m.data.user));
  if (!members.length) return account.ownerId;
  const i = Number(account.data._next ?? 0) % members.length;
  await patchData(orgId, account.id, { _next: i + 1 });
  return str(members[i].data.user);
}

/** The open conversation with a number on an account, or a new one. */
export async function conversationFor(admin: CU, account: RawRecord, mobile: string, name?: string) {
  const orgId = admin.org.id;
  const key = mobileKey(mobile);
  const open = (await rawRecords(orgId, 'ChatConversation', sql`${records.data}->>'channel' = 'WhatsApp' and ${records.data}->>'whatsappAccount' = ${account.id}`, 5000)).filter(
    (c) => mobileKey(str(c.data.mobile)) === key && str(c.data.status) !== 'Closed',
  );
  if (open[0]) return open[0];
  const { findPerson } = await import('@/lib/sales/inbound');
  const match = await findPerson(orgId, '', key);
  const link: Record<string, unknown> = {};
  if (match?.object === 'Enquiry') link.enquiry = match.record.id;
  if (match?.object === 'Contact') link.contact = match.record.id;
  if (match?.object === 'Customer') link.customer = match.record.id;
  const owner = await nextMember(orgId, account);
  const { id } = await saveRecord(
    admin,
    'ChatConversation',
    null,
    { channel: 'WhatsApp', status: 'Waiting', visitorName: str(name) || match?.record.name || `+${key}`, mobile: `+${key}`, startedAt: new Date().toISOString(), whatsappAccount: account.id, ...link, ...(owner ? { ownerId: owner } : {}) },
    { quiet: true, skipDuplicateCheck: true },
  );
  return (await rawRecord(orgId, 'ChatConversation', id))!;
}

/** Checks the X-Hub-Signature-256 header with the account's app secret. */
export function signatureOk(account: RawRecord, raw: string, header: string | null) {
  const secret = recordSecret(account, 'appSecret');
  if (!secret) return false;
  const want = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
  const got = Buffer.from(str(header));
  return want.length === got.length && timingSafeEqual(want, got);
}

/** A webhook call from Meta for an account: incoming messages and status updates. */
export async function receiveWebhook(admin: CU, account: RawRecord, body: Record<string, unknown>) {
  const { providerEvent, addOptOut } = await import('./tracking');
  let n = 0;
  for (const entry of (body.entry as Record<string, unknown>[] | undefined) ?? []) {
    for (const change of (entry.changes as Record<string, unknown>[] | undefined) ?? []) {
      const v = (change.value ?? {}) as Record<string, unknown>;
      if (str((v.metadata as Record<string, unknown> | undefined)?.phone_number_id) !== str(account.data.phoneNumberId)) continue;
      for (const s of (v.statuses as Record<string, unknown>[] | undefined) ?? []) {
        const id = str(s.id);
        const kind = str(s.status);
        const why = str(((s.errors as Record<string, unknown>[] | undefined) ?? [])[0]?.title);
        const known = kind === 'delivered' || kind === 'read' || kind === 'failed' ? await providerEvent({ providerId: id }, kind as 'delivered' | 'read' | 'failed', why) : false;
        if (!known) await receipt(admin.org.id, id, kind);
        n++;
      }
      const contacts = (v.contacts as Record<string, unknown>[] | undefined) ?? [];
      for (const m of (v.messages as Record<string, unknown>[] | undefined) ?? []) {
        const from = str(m.from);
        const name = str((contacts.find((c) => str(c.wa_id) === from)?.profile as Record<string, unknown> | undefined)?.name);
        const type = str(m.type);
        const part = (m[type] ?? {}) as Record<string, unknown>;
        const text =
          type === 'text'
            ? str(part.body)
            : type === 'button'
              ? str(part.text)
              : type === 'interactive'
                ? str((part.button_reply as Record<string, unknown> | undefined)?.title ?? (part.list_reply as Record<string, unknown> | undefined)?.title)
                : type === 'location'
                  ? `Location ${str(part.latitude)}, ${str(part.longitude)}${part.name ? ` (${str(part.name)})` : ''}`
                  : str(part.caption) || str(part.filename) || type;
        const convo = await conversationFor(admin, account, from, name);
        const at = new Date(Number(m.timestamp) * 1000 || Date.now()).toISOString();
        await addMessage(admin.org.id, convo, { dir: 'in', at, text: text.slice(0, 4000), kind: type, id: str(m.id) }, { lastInboundAt: at, status: str(convo.data.status) === 'Closed' ? 'Waiting' : convo.data.status });
        if (/^\s*(stop|unsubscribe)\s*$/i.test(text)) await addOptOut(admin.org.id, from, 'WhatsApp', 'Reply STOP', 'Replied STOP', null);
        // Their reply to a broadcast counts on the campaign.
        const since = new Date(Date.now() - 7 * 86400_000).toISOString();
        const [t] = (await rawRecords(admin.org.id, 'MailingTrace', sql`${records.data}->>'channel' = 'WhatsApp' and ${records.data}->>'mobile' = ${mobileKey(from)}`, 50)).filter((x) => str(x.data.sentAt) >= since && !x.data.repliedAt);
        if (t) {
          await patchData(admin.org.id, t.id, { repliedAt: at, status: 'Replied' });
          if (isId(t.data.whatsappCampaign) && !t.data.isTest) await (await import('./common')).bump(admin.org.id, str(t.data.whatsappCampaign), { repliedCount: 1 });
        }
        n++;
      }
    }
  }
  return n;
}

/** Delivery and read ticks of a message sent from a conversation. */
async function receipt(orgId: string, messageId: string, status: string) {
  if (!messageId) return;
  const [c] = await rawRecords(orgId, 'ChatConversation', sql`${records.data}->'_messages' @> ${JSON.stringify([{ id: messageId }])}::jsonb`, 1);
  if (!c) return;
  const order = ['sent', 'delivered', 'read'];
  const list = messagesOf(c).map((m) => (m.id === messageId && (status === 'failed' || order.indexOf(status) > order.indexOf(str(m.status))) ? { ...m, status } : m));
  await patchData(orgId, c.id, { _messages: list });
}

/** Can we still reply freely? (Within 24 hours of their last message.) */
export const windowOpen = (c: RawRecord) => Boolean(c.data.lastInboundAt) && Date.now() - Date.parse(str(c.data.lastInboundAt)) < WINDOW_MS;

/** A reply from the inbox: text (with emojis), a picture, video, document or location, or a template. */
export async function reply(cu: CU, convoId: string, input: { text?: string; mediaUrl?: string; mediaKind?: string; templateId?: string; lat?: number; lng?: number }): Promise<Result> {
  const orgId = cu.org.id;
  const c = await rawRecord(orgId, 'ChatConversation', convoId);
  if (!c || str(c.data.channel) !== 'WhatsApp') return { ok: false, error: 'Not a WhatsApp conversation' };
  const account = (await rawRecord(orgId, 'WhatsappAccount', c.data.whatsappAccount)) ?? (await defaultAccount(orgId));
  const to = mobileKey(str(c.data.mobile));
  let payload: Record<string, unknown>;
  let text = str(input.text).slice(0, 4096);
  let kind = 'text';
  if (isId(input.templateId)) {
    const t = await rawRecord(orgId, 'WhatsappTemplate', input.templateId);
    if (!t) return { ok: false, error: 'Template not found' };
    if (!mayUse(cu, t)) return { ok: false, error: 'You may not use this template' };
    const person = await linkedPerson(orgId, c);
    payload = templatePayload(t, person);
    text = templateText(t, person);
    kind = 'template';
  } else {
    if (!windowOpen(c)) return { ok: false, error: 'More than 24 hours since their last message: send an approved template to start again' };
    const media = str(input.mediaUrl);
    if (media) {
      if (!/^https:\/\//.test(media)) return { ok: false, error: 'The file must be a public https:// link' };
      kind = ['image', 'video', 'document', 'audio'].includes(str(input.mediaKind)) ? str(input.mediaKind) : 'document';
      payload = { type: kind, [kind]: { link: media, ...(kind !== 'audio' && text ? { caption: text.slice(0, 1024) } : {}) } };
      text = text || media;
    } else if (Number.isFinite(input.lat) && Number.isFinite(input.lng) && input.lat !== undefined) {
      kind = 'location';
      payload = { type: 'location', location: { latitude: input.lat, longitude: input.lng, name: text || undefined } };
      text = `Location ${input.lat}, ${input.lng}`;
    } else {
      if (!text) return { ok: false, error: 'Write a message' };
      payload = { type: 'text', text: { body: text, preview_url: true } };
    }
  }
  const r: Sent = await sendWa(orgId, account, to, payload);
  if (r.status === 'failed') return { ok: false, error: r.message };
  const now = new Date().toISOString();
  const first = !messagesOf(c).some((m) => m.dir === 'out');
  await addMessage(orgId, c, { dir: 'out', at: now, text, kind, id: r.providerId, status: r.status === 'done' ? 'sent' : 'not sent', by: cu.user.name ?? 'Us' }, {
    status: 'Active',
    ...(first && c.data.lastInboundAt ? { firstResponseSeconds: Math.max(0, Math.round((Date.now() - Date.parse(str(c.data.lastInboundAt))) / 1000)) } : {}),
    ...(c.ownerId ? {} : { ownerId: cu.user.id }),
  });
  return { ok: true, message: r.status === 'done' ? 'Sent' : r.message };
}

/**
 * A message the system writes by itself (an automation, a payment reminder, a ticket update), from the
 * workspace's own number. Within 24 hours of the person's last message it goes as written; otherwise Meta
 * only takes an approved template, so the text goes into the one marked "Use for Automatic Messages".
 */
export async function sendMessage(orgId: string, mobile: string, text: string): Promise<Sent> {
  const to = normalizeMobile(mobile);
  if (!to) return { status: 'failed', message: `${mobile} is not a mobile number` };
  const account = await defaultAccount(orgId);
  if (!account) return { status: 'skipped', message: `WhatsApp is not connected: connect your number on the WhatsApp page. Would have messaged +${to}.` };
  const { isOptedOut } = await import('./audience');
  if (await isOptedOut(orgId, 'WhatsApp', to)) return { status: 'skipped', message: `+${to} opted out of WhatsApp messages` };

  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const recent = await rawRecords(orgId, 'ChatConversation', sql`${records.data}->>'channel' = 'WhatsApp' and ${records.data}->>'whatsappAccount' = ${account.id} and ${records.data}->>'lastInboundAt' > ${since}`, 5000);
  const chat = recent.find((c) => mobileKey(str(c.data.mobile)) === mobileKey(to) && windowOpen(c));
  if (chat) {
    const r = await sendWa(orgId, account, to, { type: 'text', text: { body: text.slice(0, 4096), preview_url: true } });
    if (r.status === 'done') await addMessage(orgId, chat, { dir: 'out', at: new Date().toISOString(), text, kind: 'text', id: r.providerId, status: 'sent', by: 'Automatic' });
    return r;
  }

  const marked = await rawRecords(orgId, 'WhatsappTemplate', sql`${records.data}->>'account' = ${account.id} and ${records.data}->>'forAutomations' = 'true' and ${records.data}->>'status' = 'Approved'`, 20);
  const t = marked.find((x) => (str(x.data.body).match(/\{\{\d+\}\}/g) ?? []).join() === '{{1}}');
  if (!t) return { status: 'skipped', message: `Not sent to +${to}: more than 24 hours since their last message, and no approved template with one {{1}} is marked “Use for Automatic Messages”` };
  const payload = templatePayload(t, null);
  // Meta takes no line breaks, tabs or long gaps in a template's values.
  const body = payload.template.components?.find((c) => c.type === 'body');
  if (body) body.parameters = [{ type: 'text', text: text.replace(/\s+/g, ' ').trim().slice(0, 1000) }];
  return sendWa(orgId, account, to, payload);
}

async function linkedPerson(orgId: string, c: RawRecord): Promise<Person> {
  for (const [field, api] of [['contact', 'Contact'], ['enquiry', 'Enquiry'], ['customer', 'Customer']] as const) {
    const r = await rawRecord(orgId, api, c.data[field]);
    if (r) return personOf(api, r);
  }
  const name = str(c.data.visitorName);
  return { object: '', id: '', name, firstName: name.split(' ')[0], email: str(c.data.email), mobile: str(c.data.mobile), data: {} };
}

/** WhatsApp from any record (contact, enquiry, customer, invoice…): opens or starts the conversation. */
export async function messageRecord(cu: CU, object: string, id: string, input: { templateId?: string; text?: string }): Promise<Result> {
  const orgId = cu.org.id;
  const r = await rawRecord(orgId, object, id);
  if (!r) return { ok: false, error: 'Record not found' };
  let person = personOf(object, r);
  // Documents: the customer's contact or the customer.
  if (!person.mobile && isId(r.data.customer)) {
    const cust = await rawRecord(orgId, 'Customer', r.data.customer);
    const contact = isId(r.data.contact) ? await rawRecord(orgId, 'Contact', r.data.contact) : null;
    if (contact) person = personOf('Contact', contact);
    else if (cust) person = personOf('Customer', cust);
  }
  const to = mobileKey(person.mobile);
  if (!to) return { ok: false, error: 'No mobile number on this record' };
  const account = await defaultAccount(orgId);
  if (!account) return { ok: false, error: 'Connect a WhatsApp account on the WhatsApp page first' };
  const { isOptedOut } = await import('./audience');
  if (await isOptedOut(orgId, 'WhatsApp', to)) return { ok: false, error: 'This number opted out of WhatsApp messages' };
  const { adminContext } = await import('@/lib/finance/system');
  const admin = (await adminContext(orgId)) ?? cu;
  const convo = await conversationFor(admin, account, to, person.name);
  const link: Record<string, unknown> = {};
  if (object === 'Contact') link.contact = r.id;
  if (object === 'Enquiry') link.enquiry = r.id;
  if (object === 'Customer') link.customer = r.id;
  if (Object.keys(link).length) await patchData(orgId, convo.id, link);
  const res = await reply(cu, convo.id, input);
  return res.ok ? { ...res, id: convo.id } : res;
}
