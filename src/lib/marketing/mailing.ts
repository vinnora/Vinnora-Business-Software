/**
 * Sending email, SMS and WhatsApp campaigns. A campaign becomes one "message sent" row per person
 * (queued), and the queue is worked through in batches by the marketing runner, so big lists don't
 * hold up a page. Links are swapped for tracked links, an invisible picture counts opens, and every
 * email and SMS carries an unsubscribe link. A/B tests send each version to a share of the people,
 * then the winner to the rest. Server-only.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { records } from '@/lib/db/schema';
import { reportError } from '@/lib/ops/report';
import { isId, num, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { eqData } from '@/lib/inventory/stock';
import { audiencePeople, reachable, type Channel } from './audience';
import { bump, fill, insertRows, mkt, mToken, originFor, patchMarketing, shortCode, type Person, type Result, type Values } from './common';
import { isAudienceObject, publicData } from './privacy';
import { esc, parseBlocks, plainText, renderEmail, smsParts } from './email-design';
import { sendMail, sendSms, sendWa, smsReady, type Sent } from './senders';

export type CampaignObject = 'EmailCampaign' | 'SmsCampaign' | 'WhatsappCampaign';
export const CHANNEL_OF: Record<CampaignObject, Channel> = { EmailCampaign: 'Email', SmsCampaign: 'SMS', WhatsappCampaign: 'WhatsApp' };
const LINK_FIELD: Record<Channel, string> = { Email: 'emailCampaign', SMS: 'smsCampaign', WhatsApp: 'whatsappCampaign' };
const OBJECT_OF: Record<Channel, CampaignObject> = { Email: 'EmailCampaign', SMS: 'SmsCampaign', WhatsApp: 'WhatsappCampaign' };
export const OPEN_STATUSES = ['Draft', 'Scheduled'];
const BATCH = 200;

/* ------------------------------------------------------------------ */
/* Content                                                             */
/* ------------------------------------------------------------------ */

/** The campaign's email HTML with placeholders, before tracking. */
export async function emailHtml(orgId: string, c: RawRecord, links?: { unsubscribeUrl?: string; viewUrl?: string }) {
  const { adminContext } = await import('@/lib/finance/system');
  const admin = await adminContext(orgId);
  const m = mkt(admin?.org.settings);
  const blocks = parseBlocks(c.data.blocks);
  const body = str(c.data.body);
  if (!blocks.length && body) {
    // Written in the rich-text box instead of the designer.
    return renderEmail([{ type: 'text', text: '' }], c.data.theme, { subject: str(c.data.subject), preview: str(c.data.previewText), footer: m.footer, ...links }).replace('<div style="text-align:left"></div>', body);
  }
  return renderEmail(blocks, c.data.theme, { subject: str(c.data.subject), preview: str(c.data.previewText), footer: m.footer, ...links });
}

const HREF = /href="(https?:\/\/[^"]+)"/g;
const SMS_URL = /https?:\/\/[^\s]+/g;
const unescapeAttr = (s: string) => s.replace(/&amp;/g, '&');

/** One tracked link per address per campaign: made the first time the campaign is sent. */
async function trackedLinks(cu: CU, channel: Channel, c: RawRecord, urls: string[], origin: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const field = LINK_FIELD[channel];
  const have = await rawRecords(cu.org.id, 'MarketingLink', eqData(field, c.id), 500);
  const campaign = isId(c.data.campaign) ? await rawRecord(cu.org.id, 'Campaign', c.data.campaign) : null;
  for (const u of [...new Set(urls)]) {
    if (u.startsWith(origin)) continue;
    const hit = have.find((l) => str(l.data.targetUrl) === u);
    if (hit) {
      out.set(u, str(hit.data.code));
      continue;
    }
    const { saveRecord } = await import('@/lib/data/records');
    const code = shortCode(7);
    await saveRecord(
      cu,
      'MarketingLink',
      null,
      {
        name: `${c.name}: ${u.replace(/^https?:\/\//, '').slice(0, 80)}`,
        targetUrl: u,
        code,
        utmSource: str(campaign?.data.utmSource) || (channel === 'Email' ? 'newsletter' : channel.toLowerCase()),
        utmMedium: str(campaign?.data.utmMedium) || channel.toLowerCase(),
        utmCampaign: str(campaign?.data.utmCampaign) || c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60),
        campaign: campaign?.id,
        [field]: c.id,
      },
      { quiet: true, skipDuplicateCheck: true },
    );
    out.set(u, code);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Launch                                                              */
/* ------------------------------------------------------------------ */

function shuffle<T>(xs: T[]) {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const traceRow = (channel: Channel, c: RawRecord, p: Person, extra: Values = {}) => ({
  name: `${channel} to ${p.name || p.email || p.mobile}`.slice(0, 200),
  data: {
    channel,
    status: 'Queued',
    [LINK_FIELD[channel]]: c.id,
    recipient: p.name,
    email: p.email || undefined,
    mobile: p.mobile || undefined,
    personObject: p.object,
    personId: p.id,
    variant: c.id,
    code: shortCode(10),
    ...extra,
  } as Values,
});

/** Queues a campaign: every person it reaches gets a queued message; A/B versions get their share. */
export async function launch(cu: CU, object: CampaignObject, id: string): Promise<Result> {
  const orgId = cu.org.id;
  const c = await rawRecord(orgId, object, id);
  if (!c) return { ok: false, error: 'Campaign not found' };
  if (isId(c.data.abVariantOf)) return { ok: false, error: 'Send the main version: its A/B versions go with it' };
  if (!OPEN_STATUSES.includes(str(c.data.status))) return { ok: false, error: `This campaign is ${str(c.data.status)}` };
  const channel = CHANNEL_OF[object];
  const check = await ready(cu, object, c);
  if (check) return { ok: false, error: check };
  const all = await audiencePeople(orgId, c);
  const reach = await reachable(orgId, all, channel, { optedInOnly: object === 'WhatsappCampaign' && c.data.optedInOnly !== false });
  if (!reach.people.length) return { ok: false, error: `Nobody to send to (${all.length} found, ${reach.optedOut} opted out, ${reach.missing} without ${channel === 'Email' ? 'an email' : 'a mobile'})` };

  const versions = c.data.abTest === true ? [c, ...(await rawRecords(orgId, object, eqData('abVariantOf', c.id), 10)).filter((v) => OPEN_STATUSES.includes(str(v.data.status)))] : [c];
  const people = shuffle(reach.people);
  const rows: { name: string; data: Values }[] = [];
  if (versions.length > 1) {
    const share = Math.max(1, Math.floor((people.length * Math.min(50, Math.max(1, num(c.data.abPercent) || 10))) / 100));
    let i = 0;
    for (const v of versions) for (const p of people.slice(i, (i += share))) rows.push(traceRow(channel, v, p, { [LINK_FIELD[channel]]: v.id }));
    for (const p of people.slice(i)) rows.push(traceRow(channel, c, p, { hold: true, variant: '' }));
  } else for (const p of people) rows.push(traceRow(channel, c, p));
  await insertRows(orgId, 'MailingTrace', rows, cu.user.id);

  const decideAt = c.data.abDecideAt && Date.parse(str(c.data.abDecideAt)) > Date.now() ? str(c.data.abDecideAt) : new Date(Date.now() + 24 * 3600_000).toISOString();
  for (const v of versions) {
    await patchData(orgId, v.id, { status: 'Sending', ...(v.id === c.id && versions.length > 1 ? { abDecideAt: decideAt } : {}) });
  }
  const notes = [reach.optedOut && `${reach.optedOut} opted out`, reach.duplicates && `${reach.duplicates} duplicate${reach.duplicates > 1 ? 's' : ''} skipped`, reach.missing && `${reach.missing} without ${channel === 'Email' ? 'an email' : 'a mobile'}`].filter(Boolean);
  if (object === 'SmsCampaign' && reach.duplicates) await patchData(orgId, c.id, { duplicateCount: reach.duplicates });
  const origin = await originFor(orgId);
  await processQueue(orgId, origin, { campaignIds: versions.map((v) => v.id), max: BATCH });
  return {
    ok: true,
    message: `${rows.length} ${channel === 'Email' ? 'email' : channel === 'SMS' ? 'SMS' : 'WhatsApp message'}${rows.length > 1 ? 's' : ''} queued${versions.length > 1 ? `: ${versions.length} versions tested first, the winner goes to the other ${rows.filter((r) => r.data.hold).length} on ${decideAt.slice(0, 16).replace('T', ' ')} UTC` : ''}${notes.length ? ` (${notes.join(', ')})` : ''}. Sending in batches.`,
  };
}

/** Why a campaign can't go yet, or null. */
async function ready(cu: CU, object: CampaignObject, c: RawRecord): Promise<string | null> {
  if (object === 'EmailCampaign') {
    if (!str(c.data.subject)) return 'Add a subject line';
    if (!parseBlocks(c.data.blocks).length && !str(c.data.body)) return 'Design the email first';
  }
  if (object === 'SmsCampaign') {
    if (!str(c.data.message)) return 'Write the message';
    const m = mkt(cu.org.settings);
    if (smsReady(m)) {
      const need = smsParts(str(c.data.message)).parts;
      if ((m.smsCredits ?? 0) < need) return 'Not enough SMS credits: buy more in Settings → Marketing';
    }
  }
  if (object === 'WhatsappCampaign') {
    const t = await rawRecord(cu.org.id, 'WhatsappTemplate', c.data.template);
    if (!t && !str(c.data.message)) return 'Choose an approved template';
    if (t && !['Approved', 'Draft'].includes(str(t.data.status))) return `The template is ${str(t.data.status)}: Meta must approve it first`;
  }
  return null;
}

/** Test messages to the given addresses, before sending for real. */
export async function sendTest(cu: CU, object: CampaignObject, id: string, to: string[]): Promise<Result> {
  const orgId = cu.org.id;
  const c = await rawRecord(orgId, object, id);
  if (!c) return { ok: false, error: 'Campaign not found' };
  const channel = CHANNEL_OF[object];
  const list = to.map((x) => x.trim()).filter(Boolean).slice(0, 10);
  if (!list.length) return { ok: false, error: channel === 'Email' ? 'Enter the emails to send the test to' : 'Enter the numbers to send the test to' };
  const check = await ready(cu, object, c);
  if (check) return { ok: false, error: check };
  const me = { object: 'User', id: cu.user.id, name: cu.user.name ?? 'Test', firstName: str(cu.user.name).split(' ')[0] || 'there', email: '', mobile: '', data: {} };
  const rows = list.map((a) => traceRow(channel, c, { ...me, ...(channel === 'Email' ? { email: a.toLowerCase() } : { mobile: a.replace(/\D/g, '').replace(/^(?=[6-9]\d{9}$)/, '91') }) }, { isTest: true }));
  const ids = await insertRows(orgId, 'MailingTrace', rows, cu.user.id);
  const origin = await originFor(orgId);
  const results: string[] = [];
  for (const tid of ids) {
    const t = await rawRecord(orgId, 'MailingTrace', tid);
    if (t) results.push((await sendTrace(orgId, origin, t, c)).message);
  }
  return { ok: true, message: results.join(' · ') };
}

/* ------------------------------------------------------------------ */
/* The queue                                                           */
/* ------------------------------------------------------------------ */

/** A try that never reported back is taken over after this long. */
const TAKEN_MINUTES = 10;
/** Minutes until the next try, after each that failed for a passing reason. */
const RETRY_MINUTES = [1, 10, 60];

const fromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
/** Not put off, and nobody is sending it. */
const due = () => sql`coalesce(${records.data}->>'_nextTry', '') <= ${new Date().toISOString()}`;

const istHour = () => new Date(Date.now() + 5.5 * 3600_000).getUTCHours();

/** Sends up to `max` queued messages. Promotional SMS waits for 10 am – 9 pm India time (TRAI). */
export async function processQueue(orgId: string, origin: string, o: { campaignIds?: string[]; max?: number } = {}) {
  const max = o.max ?? BATCH;
  const where = sql`${records.data}->>'status' = 'Queued' and not (${records.data} ? 'hold') and ${due()}`;
  let queued = await rawRecords(orgId, 'MailingTrace', where, o.campaignIds ? 20000 : max * 3);
  if (o.campaignIds) queued = queued.filter((t) => o.campaignIds!.includes(str(t.data.variant)));
  const camps = new Map<string, RawRecord | null>();
  let sent = 0;
  const touched = new Set<string>();
  const waiting = new Set<Channel>();
  for (const t of queued) {
    if (sent >= max) break;
    const channel = str(t.data.channel) as Channel;
    const cid = str(t.data.variant) || str(t.data[LINK_FIELD[channel]]);
    if (!camps.has(cid)) camps.set(cid, await rawRecord(orgId, OBJECT_OF[channel], cid));
    const c = camps.get(cid);
    if (!c || str(c.data.status) === 'Cancelled') {
      await patchData(orgId, t.id, { status: 'Cancelled', error: 'The campaign was cancelled' });
      continue;
    }
    if (channel === 'SMS' && str(c.data.category) === 'Promotional' && !t.data.isTest && (istHour() < 10 || istHour() >= 21)) continue;
    if (waiting.has(channel)) continue;
    const r = await sendTrace(orgId, origin, t, c);
    touched.add(c.id);
    sent++;
    // Today's limit is reached: the rest need not ask one by one.
    if (r.later) {
      waiting.add(channel);
      await postpone(orgId, channel, r.later, r.message);
    }
  }
  for (const cid of touched) await finishIfDone(orgId, cid);
  return sent;
}

async function finishIfDone(orgId: string, cid: string) {
  for (const object of ['EmailCampaign', 'SmsCampaign', 'WhatsappCampaign'] as CampaignObject[]) {
    const c = await rawRecord(orgId, object, cid);
    if (!c) continue;
    const field = LINK_FIELD[CHANNEL_OF[object]];
    const left = await rawRecords(orgId, 'MailingTrace', sql`${records.data}->>${field} = ${cid} and ${records.data}->>'status' = 'Queued'`, 1);
    if (!left.length && str(c.data.status) === 'Sending') await patchData(orgId, cid, { status: 'Sent', sentAt: new Date().toISOString() });
    return;
  }
}

/** Every queued message of a channel waits until then. */
async function postpone(orgId: string, channel: Channel, until: Date, why: string) {
  const list = await rawRecords(orgId, 'MailingTrace', sql`${records.data}->>'status' = 'Queued' and ${records.data}->>'channel' = ${channel} and ${due()}`, 200_000);
  if (!list.length) return;
  const db = await getDb();
  for (let i = 0; i < list.length; i += 1000) {
    const ids = list.slice(i, i + 1000).map((t) => t.id);
    await db
      .update(records)
      .set({ data: sql`${records.data} || ${JSON.stringify({ _nextTry: until.toISOString(), error: why.slice(0, 250) })}::jsonb` })
      .where(and(eq(records.orgId, orgId), inArray(records.id, ids)));
  }
}

/** Takes a queued message, so that no other server or page sends it too. Null when somebody else has it. */
async function claim(orgId: string, id: string) {
  const db = await getDb();
  const d = records.data;
  const [row] = await db
    .update(records)
    .set({ data: sql`${d} || ${JSON.stringify({ _nextTry: fromNow(TAKEN_MINUTES), _claimed: true })}::jsonb || jsonb_build_object('_tries', coalesce((${d}->>'_tries')::int, 0) + 1, '_lost', ${d} ? '_claimed')` })
    .where(and(eq(records.id, id), eq(records.orgId, orgId), sql`${d}->>'status' = 'Queued'`, due()))
    .returning({ data: records.data });
  return row ? { tries: num(row.data._tries), lost: row.data._lost === true } : null;
}

/**
 * Sends one queued message, if nobody else is sending it, and records what happened. One that failed for a
 * passing reason stays queued and is tried again (`retry` or `later` in the answer).
 */
export async function sendTrace(orgId: string, origin: string, t: RawRecord, c: RawRecord): Promise<Sent> {
  const mine = await claim(orgId, t.id);
  if (!mine) return { status: 'skipped', message: 'Already being sent' };
  const email = str(t.data.channel) === 'Email';
  let r: Sent;
  if (mine.lost && !email) r = { status: 'failed', message: 'The server stopped while sending this; it may have gone out, so it is not sent again' };
  else if (mine.tries > RETRY_MINUTES.length + 1) r = { status: 'failed', message: 'Given up after several tries' };
  else {
    r = await compose(orgId, origin, t, c).catch((e): Sent => {
      reportError('campaign', e, t.id, { org: orgId });
      return { status: 'failed', message: 'Something went wrong while sending', retry: email };
    });
  }
  const wait = RETRY_MINUTES[mine.tries - 1];
  const again = r.status === 'failed' && (r.later || (r.retry && wait !== undefined));
  if (again) {
    await patchData(orgId, t.id, { _claimed: null, _lost: null, _tries: r.later ? mine.tries - 1 : mine.tries, _nextTry: r.later ? r.later.toISOString() : fromNow(wait), error: r.message.slice(0, 250) });
    return { ...r, retry: !r.later };
  }
  const ok = r.status === 'done';
  await patchData(orgId, t.id, { status: ok ? 'Sent' : 'Failed', sentAt: ok ? new Date().toISOString() : undefined, providerId: r.providerId, error: ok ? null : r.message.slice(0, 250), _claimed: null, _lost: null, _tries: null, _nextTry: null });
  if (!t.data.isTest && !isId(t.data.journey)) await bump(orgId, c.id, ok ? { sentCount: 1, deliveredCount: 1 } : { failedCount: 1 });
  return { ...r, retry: false };
}

async function compose(orgId: string, origin: string, t: RawRecord, c: RawRecord): Promise<Sent> {
  const { adminContext } = await import('@/lib/finance/system');
  const admin = await adminContext(orgId);
  if (!admin) return { status: 'failed', message: 'No administrator' };
  const m = mkt(admin.org.settings);
  const channel = str(t.data.channel) as Channel;
  const person = await personFor(orgId, t);
  const token = mToken('m', t.id);
  let r: Sent;
  if (channel === 'Email') {
    const unsubscribeUrl = `${origin}/m/unsubscribe/${token}`;
    let html = await emailHtml(orgId, c, { unsubscribeUrl, viewUrl: `${origin}/m/view/${token}` });
    const links = await trackedLinks(admin, 'Email', c, [...html.matchAll(HREF)].map((x) => unescapeAttr(x[1])), origin);
    html = html.replace(HREF, (all, u: string) => {
      const code = links.get(unescapeAttr(u));
      return code ? `href="${origin}/r/${code}?m=${token}"` : all;
    });
    html = fillHtml(html, person).replace('</body>', `<img src="${origin}/api/m/open/${token}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0"></body>`);
    const blocks = parseBlocks(c.data.blocks);
    const text = `${fill(blocks.length ? plainText(blocks) : str(c.data.body).replace(/<[^>]+>/g, ' '), person)}\n\nUnsubscribe: ${unsubscribeUrl}`;
    r = await sendMail(orgId, m, { key: t.id, fromName: str(c.data.fromName) || admin.org.name, fromEmail: str(c.data.fromEmail), replyTo: str(c.data.replyTo), to: str(t.data.email), subject: fill(str(c.data.subject), person), html, text, unsubscribeUrl });
  } else if (channel === 'SMS') {
    let text = fill(str(c.data.message), person);
    const links = await trackedLinks(admin, 'SMS', c, text.match(SMS_URL) ?? [], origin);
    const code = str(t.data.code);
    text = text.replace(SMS_URL, (u) => (links.get(u) ? `${origin}/r/${links.get(u)}?s=${code}` : u));
    if (c.data.optOutLink !== false) text += `\nStop: ${origin}/m/s/${code}`;
    const parts = smsParts(text).parts;
    if (smsReady(m) && !(await takeCredits(orgId, parts, `SMS: ${c.name}`))) r = { status: 'failed', message: 'Out of SMS credits' };
    else {
      r = await sendSms(orgId, m, str(t.data.mobile), text, { senderId: str(c.data.senderId), dltTemplateId: str(c.data.dltTemplateId), category: str(c.data.category), statusUrl: `${origin}/api/m/sms-status/${token}` });
      if (r.status !== 'done' && smsReady(m)) await takeCredits(orgId, -parts, `Refund: ${c.name}`);
      else if (r.status === 'done') await bump(orgId, c.id, { creditsUsed: parts });
    }
  } else {
    const { campaignPayload } = await import('./whatsapp');
    const p = await campaignPayload(orgId, c, person);
    r = p.account ? await sendWa(orgId, p.account, str(t.data.mobile), p.payload) : { status: 'skipped', message: 'No WhatsApp account connected: add one on the WhatsApp page' };
  }
  return r;
}

/** Placeholders in HTML: the person's values are escaped. */
export function fillHtml(html: string, p: Person | null) {
  const safe = p ? { ...p, name: esc(p.name), firstName: esc(p.firstName), email: esc(p.email), mobile: esc(p.mobile), data: Object.fromEntries(Object.entries(p.data).map(([k, v]) => [k, typeof v === 'string' ? esc(v) : v])) } : null;
  return fill(html, safe);
}

async function personFor(orgId: string, t: RawRecord): Promise<Person> {
  const api = str(t.data.personObject);
  const rec = isAudienceObject(api) ? await rawRecord(orgId, api, t.data.personId) : null;
  const name = str(t.data.recipient) || rec?.name || '';
  return { object: api, id: str(t.data.personId), name, firstName: str(rec?.data.firstName) || name.split(' ')[0] || '', email: str(t.data.email), mobile: str(t.data.mobile), data: rec ? publicData(api, rec.data) : {} };
}

/** Takes (or with a negative number, gives back) SMS credits. False when there aren't enough. */
export async function takeCredits(orgId: string, n: number, note: string, by?: string) {
  let ok = true;
  await patchMarketing(orgId, (s) => {
    const have = s.smsCredits ?? 0;
    if (n > 0 && have < n) {
      ok = false;
      return s;
    }
    const log = [{ at: new Date().toISOString(), change: -n, note, by }, ...(s.creditLog ?? [])].slice(0, 300);
    // Purchases and adjustments by a person are logged; each message is not.
    return { ...s, smsCredits: have - n, creditLog: by ? log : s.creditLog };
  });
  return ok;
}

/* ------------------------------------------------------------------ */
/* A/B winner, scheduled campaigns                                     */
/* ------------------------------------------------------------------ */

export async function versionStats(orgId: string, object: CampaignObject, main: RawRecord) {
  const versions = [main, ...(await rawRecords(orgId, object, eqData('abVariantOf', main.id), 10))];
  const field = LINK_FIELD[CHANNEL_OF[object]];
  const out = [];
  for (const v of versions) {
    const ts = (await rawRecords(orgId, 'MailingTrace', eqData(field, v.id), 200000)).filter((t) => !t.data.hold && !t.data.isTest && str(t.data.variant) === v.id);
    const sent = ts.filter((t) => !['Queued', 'Failed', 'Cancelled'].includes(str(t.data.status))).length;
    const opened = ts.filter((t) => t.data.openedAt).length;
    const clicked = ts.filter((t) => t.data.clickedAt).length;
    const replied = ts.filter((t) => t.data.repliedAt).length;
    out.push({ v, sent, opened, clicked, replied });
  }
  return out;
}

/** Picks the best version (or the one chosen) and sends it to everyone held back. */
export async function decideWinner(cu: CU, object: CampaignObject, mainId: string, chosen?: string): Promise<Result> {
  const orgId = cu.org.id;
  const main = await rawRecord(orgId, object, mainId);
  if (!main || main.data.abTest !== true) return { ok: false, error: 'Not an A/B test' };
  const stats = await versionStats(orgId, object, main);
  const by = str(main.data.abWinnerBy) || 'Opens';
  const score = (s: (typeof stats)[number]) => (s.sent ? (by === 'Clicks' ? s.clicked : by === 'Replies' ? s.replied : s.opened) / s.sent : 0);
  const winner = chosen ? stats.find((s) => s.v.id === chosen) : [...stats].sort((a, b) => score(b) - score(a))[0];
  if (!winner) return { ok: false, error: 'Choose the winning version' };
  const field = LINK_FIELD[CHANNEL_OF[object]];
  const held = await rawRecords(orgId, 'MailingTrace', sql`${records.data}->>${field} = ${main.id} and ${records.data} ? 'hold'`, 200000);
  for (const t of held) await patchData(orgId, t.id, { hold: null, variant: winner.v.id, [field]: winner.v.id });
  await patchData(orgId, winner.v.id, { abWinner: true, status: 'Sending' });
  await patchData(orgId, main.id, { abDecideAt: null });
  return { ok: true, message: `“${winner.v.name}” won${by !== 'By Hand' && !chosen ? ` on ${by.toLowerCase()} (${Math.round(score(winner) * 100)}%)` : ''}: sending it to the other ${held.length}` };
}

/** Scheduled campaigns that are due, and A/B tests whose time to decide has come. */
export async function dueCampaigns(orgId: string) {
  const { adminContext } = await import('@/lib/finance/system');
  const admin = await adminContext(orgId);
  if (!admin) return [];
  const done: string[] = [];
  const now = new Date().toISOString();
  for (const object of ['EmailCampaign', 'SmsCampaign', 'WhatsappCampaign'] as CampaignObject[]) {
    for (const c of await rawRecords(orgId, object, eqData('status', 'Scheduled'), 500)) {
      if (isId(c.data.abVariantOf) || !str(c.data.scheduledAt) || str(c.data.scheduledAt) > now) continue;
      const owner = c.ownerId ? await (await import('@/lib/auth/current')).userContext(c.ownerId, orgId) : null;
      const r = await launch(owner ?? admin, object, c.id);
      if (!r.ok) await patchData(orgId, c.id, { status: 'Draft' });
      done.push(`${c.name}: ${r.ok ? r.message : r.error}`);
    }
    for (const c of await rawRecords(orgId, object, eqData('status', 'Sending'), 500)) {
      if (c.data.abTest !== true || !str(c.data.abDecideAt) || str(c.data.abDecideAt) > now || c.data.abWinnerBy === 'By Hand') continue;
      const r = await decideWinner(admin, object, c.id);
      done.push(`${c.name}: ${r.ok ? r.message : r.error}`);
    }
  }
  return done;
}

/** Copies a campaign (a new A/B version, or to reuse it). */
export async function duplicateCampaign(cu: CU, object: CampaignObject, id: string, asVersion: boolean): Promise<Result> {
  const c = await rawRecord(cu.org.id, object, id);
  if (!c) return { ok: false, error: 'Not found' };
  const keep = Object.fromEntries(
    Object.entries(c.data).filter(([k]) => !['status', 'sentAt', 'abWinner', 'abVariantOf', 'abDecideAt', 'sentCount', 'deliveredCount', 'openedCount', 'clickedCount', 'unsubscribedCount', 'bouncedCount', 'failedCount', 'repliedCount', 'readCount', 'creditsUsed', 'duplicateCount', 'html', 'isTemplate', 'archived', 'scheduledAt'].includes(k) && !k.startsWith('_')),
  );
  const main = asVersion ? (isId(c.data.abVariantOf) ? str(c.data.abVariantOf) : c.id) : undefined;
  if (main) await patchData(cu.org.id, main, { abTest: true });
  const { saveRecord } = await import('@/lib/data/records');
  const n = asVersion ? (await rawRecords(cu.org.id, object, eqData('abVariantOf', main!), 10)).length + 2 : 0;
  const r = await saveRecord(cu, object, null, { ...keep, name: asVersion ? `${c.name.replace(/ \(version [A-Z]\)$/, '')} (version ${String.fromCharCode(64 + n)})` : `${c.name} (copy)`, status: 'Draft', ...(main ? { abVariantOf: main, abTest: false } : {}) }, { quiet: true, skipDuplicateCheck: true });
  return { ok: true, id: r.id, message: asVersion ? 'Version added: change its subject or design, then send the main campaign' : 'Copied' };
}

