'use server';

/**
 * Marketing actions from the Marketing pages and record pages: sending, testing, scheduling and
 * cancelling campaigns, A/B versions and winners, the email designer, recipient filters, mailing
 * lists and opt-outs, social accounts and streams, website visitors, WhatsApp, SMS from a record,
 * SMS credits, surveys, journeys, and the Marketing settings.
 */
import { revalidatePath } from 'next/cache';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { notFor, recordFor } from '@/lib/data/record-guard';
import { RecordError, saveRecord } from '@/lib/data/records';
import { isId, num, patchData, rawRecords, str, type CU } from '@/lib/finance/system';
import { eqData } from '@/lib/inventory/stock';
import { AUDIENCE_OBJECTS } from '@/lib/metadata/marketing-objects';
import type { ActionResult } from '@/lib/sales/actions';
import { filterPathProblem, mergeProblem, readableData } from './privacy';
import { matchFilter, mobileKey, parseConditions, reachable } from './audience';
import { canMarket, EMAIL_RE, insertRows, mkt, originFor, patchMarketing, seal, type Result } from './common';
import { parseBlocks, smsParts, themeOf } from './email-design';
import type { CampaignObject } from './mailing';
import { istDay, istMinute } from '@/lib/india';

const CAMPAIGNS: CampaignObject[] = ['EmailCampaign', 'SmsCampaign', 'WhatsappCampaign'];
const isCampaign = (o: unknown): o is CampaignObject => CAMPAIGNS.includes(o as CampaignObject);

async function run(fn: () => Promise<Result>): Promise<ActionResult> {
  try {
    const r = await fn();
    if (r.ok) revalidatePath('/app', 'layout');
    return r.ok ? { ok: true, message: r.message, href: r.href } : r;
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors).join('; ') || e.message };
    throw e;
  }
}
const bad = (error = 'Invalid request'): ActionResult => ({ ok: false, error });

/** A marketing user who can change this kind of record. */
async function marketer(object = 'EmailCampaign') {
  const cu = await requireUser();
  return { cu, ok: canMarket(cu) && objectAccess(cu, object).edit };
}

/** Sending to an audience (now, later, the rest of an A/B test, or by a journey) needs its own permission. */
async function sender(object: string) {
  const { cu, ok } = await marketer(object);
  return { cu, ok: ok && hasSystemPermission(cu, 'sendBulkEmail') };
}

/* ------------------------------------------------------------------ */
/* Campaigns                                                           */
/* ------------------------------------------------------------------ */

export async function launchCampaign(object: string, id: string): Promise<ActionResult> {
  const { cu, ok } = await sender(String(object));
  if (!ok || !isCampaign(object) || !isId(id)) return bad('You can’t send campaigns');
  const no = await notFor(cu, 'edit', [object, id]);
  if (no) return no;
  const { launch } = await import('./mailing');
  return run(() => launch(cu, object, id));
}

export async function testCampaign(object: string, id: string, to: string): Promise<ActionResult> {
  const { cu, ok } = await marketer(String(object));
  if (!ok || !isCampaign(object) || !isId(id)) return bad('You can’t send campaigns');
  const no = await notFor(cu, 'edit', [object, id]);
  if (no) return no;
  const { sendTest } = await import('./mailing');
  return run(() => sendTest(cu, object, id, str(to).split(/[,;\s]+/)));
}

export async function scheduleCampaign(object: string, id: string, at: string): Promise<ActionResult> {
  const { cu, ok } = await sender(String(object));
  if (!ok || !isCampaign(object) || !isId(id)) return bad('You can’t send campaigns');
  const when = Date.parse(at);
  if (!Number.isFinite(when) || when < Date.now() - 60_000) return bad('Choose a time in the future');
  const c = await recordFor(cu, object, id, 'edit');
  if (!c || !['Draft', 'Scheduled'].includes(str(c.data.status))) return bad('Only draft campaigns can be scheduled');
  if (isId(c.data.abVariantOf)) return bad('Schedule the main version');
  return run(async () => {
    await patchData(cu.org.id, id, { status: 'Scheduled', scheduledAt: new Date(when).toISOString() });
    return { ok: true, message: `Scheduled for ${new Date(when + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')} IST` };
  });
}

export async function cancelCampaign(object: string, id: string): Promise<ActionResult> {
  const { cu, ok } = await marketer(String(object));
  if (!ok || !isCampaign(object) || !isId(id)) return bad();
  const c = await recordFor(cu, object, id, 'edit');
  if (!c) return bad('Not found');
  return run(async () => {
    if (str(c.data.status) === 'Scheduled') {
      await patchData(cu.org.id, id, { status: 'Draft', scheduledAt: null });
      return { ok: true, message: 'Back to draft: it won’t be sent' };
    }
    if (str(c.data.status) !== 'Sending') return { ok: false, error: 'Only scheduled or sending campaigns can be stopped' };
    const versions = [c, ...(await rawRecords(cu.org.id, object, eqData('abVariantOf', id), 10))];
    for (const v of versions) await patchData(cu.org.id, v.id, { status: 'Cancelled' });
    return { ok: true, message: 'Stopped: messages not yet sent are cancelled' };
  });
}

export async function addCampaignVersion(object: string, id: string): Promise<ActionResult> {
  const { cu, ok } = await marketer(String(object));
  if (!ok || !isCampaign(object) || object === 'WhatsappCampaign' || !isId(id)) return bad('A/B tests are for email and SMS');
  const no = await notFor(cu, 'edit', [object, id]);
  if (no) return no;
  const { duplicateCampaign } = await import('./mailing');
  return run(async () => {
    const r = await duplicateCampaign(cu, object, id, true);
    return r.ok ? { ...r, href: `/app/marketing/${object}/${r.id}` } : r;
  });
}

export async function pickWinner(object: string, id: string, versionId?: string): Promise<ActionResult> {
  const { cu, ok } = await sender(String(object));
  if (!ok || !isCampaign(object) || !isId(id) || (versionId && !isId(versionId))) return bad('You can’t send campaigns');
  const no = await notFor(cu, 'edit', [object, id]);
  if (no) return no;
  const { decideWinner } = await import('./mailing');
  return run(() => decideWinner(cu, object, id, versionId || undefined));
}

export async function copyCampaign(object: string, id: string): Promise<ActionResult> {
  const { cu, ok } = await marketer(String(object));
  if (!ok || !isCampaign(object) || !isId(id)) return bad();
  const no = await notFor(cu, 'read', [object, id]);
  if (no) return no;
  const { duplicateCampaign } = await import('./mailing');
  return run(async () => {
    const r = await duplicateCampaign(cu, object, id, false);
    return r.ok ? { ...r, href: `/app/marketing/${object}/${r.id}` } : r;
  });
}

export async function setCampaignFlag(object: string, id: string, flag: 'isTemplate' | 'archived', on: boolean): Promise<ActionResult> {
  const { cu, ok } = await marketer(String(object));
  if (!ok || object !== 'EmailCampaign' || !isId(id) || !['isTemplate', 'archived'].includes(flag)) return bad();
  const no = await notFor(cu, 'edit', [object, id]);
  if (no) return no;
  return run(async () => {
    await patchData(cu.org.id, id, { [flag]: on === true });
    return { ok: true, message: flag === 'isTemplate' ? (on ? 'Saved as a template' : 'No longer a template') : on ? 'Archived' : 'Back from the archive' };
  });
}

/** A new email from a saved template (or another campaign's design). */
export async function emailFromTemplate(templateId: string): Promise<ActionResult> {
  const { cu, ok } = await marketer();
  if (!ok || !isId(templateId)) return bad();
  const t = await recordFor(cu, 'EmailCampaign', templateId);
  if (!t) return bad('Template not found');
  return run(async () => {
    const r = await saveRecord(
      cu,
      'EmailCampaign',
      null,
      { name: `${t.name.replace(/ \(template\)$/i, '')} – ${istDay()}`, subject: t.data.subject, previewText: t.data.previewText, fromName: t.data.fromName, fromEmail: t.data.fromEmail, replyTo: t.data.replyTo, theme: t.data.theme, blocks: t.data.blocks, body: t.data.body, audience: t.data.audience, mailingList: t.data.mailingList, recipientFilter: t.data.recipientFilter, campaign: t.data.campaign, status: 'Draft' },
      { quiet: true, skipDuplicateCheck: true },
    );
    return { ok: true, message: 'New email from the template', href: `/app/marketing/designer/${r.id}` };
  });
}

/** Saves the email designer: blocks, theme, subject and preview text. */
export async function saveEmailDesign(id: string, input: { blocks: unknown; theme: string; subject: string; previewText: string }): Promise<ActionResult> {
  const { cu, ok } = await marketer();
  if (!ok || !isId(id)) return bad();
  const c = await recordFor(cu, 'EmailCampaign', id, 'edit');
  if (!c) return bad('Not found');
  if (!['Draft', 'Scheduled'].includes(str(c.data.status)) && c.data.isTemplate !== true) return bad('This email has been sent: copy it to change the design');
  const blocks = parseBlocks(input?.blocks).slice(0, 80);
  const json = JSON.stringify(blocks);
  if (json.length > 120_000) return bad('The design is too big: use fewer or shorter blocks');
  const why = await mergeProblem(cu, [json]);
  if (why) return bad(why);
  return run(async () => {
    await saveRecord(cu, 'EmailCampaign', id, { subject: str(input.subject).slice(0, 255), previewText: str(input.previewText).slice(0, 255) || null, theme: themeOf(input.theme).name }, { quiet: true, skipDuplicateCheck: true });
    await patchData(cu.org.id, id, { blocks: json });
    return { ok: true, message: 'Design saved' };
  });
}

/** How many people a campaign would reach now. */
export async function previewAudience(object: string, id: string) {
  const cu = await requireUser();
  if (!isCampaign(object) || !isId(id) || !(await recordFor(cu, object, id))) return null;
  const { audiencePreview } = await import('./audience');
  return audiencePreview(cu, object, id);
}

/* ------------------------------------------------------------------ */
/* Recipient filters                                                   */
/* ------------------------------------------------------------------ */

interface FilterInput {
  name?: string;
  targetObject: string;
  matchMode: string;
  conditions: unknown;
  isFavorite?: boolean;
}

async function countFor(cu: CU, input: FilterInput) {
  const api = (AUDIENCE_OBJECTS as readonly string[]).includes(input.targetObject) ? input.targetObject : 'Contact';
  if (!objectAccess(cu, api).read) return { error: 'You can’t see these records' };
  const conds = parseConditions(input.conditions);
  for (const c of conds) {
    const why = await filterPathProblem(cu.org.id, api, c.field, cu);
    if (why) return { error: why };
  }
  const rows = await matchFilter(cu.org.id, api, conds, input.matchMode === 'Any condition' ? 'any' : 'all', 50000);
  const { personOf } = await import('./common');
  const people = rows.map((r) => personOf(api, r));
  const [email, mobile] = await Promise.all([reachable(cu.org.id, people, 'Email'), reachable(cu.org.id, people, 'SMS')]);
  return { api, conds, total: rows.length, email: email.people.length, mobile: mobile.people.length, sample: rows.slice(0, 8).map((r) => r.name) };
}

export async function countFilter(input: FilterInput) {
  const cu = await requireUser();
  if (!canMarket(cu)) return { error: 'You can’t build recipient filters' };
  const r = await countFor(cu, input);
  return 'error' in r ? r : { total: r.total, email: r.email, mobile: r.mobile, sample: r.sample };
}

export async function saveFilter(id: string | null, input: FilterInput): Promise<ActionResult> {
  const { cu, ok } = await marketer('MarketingFilter');
  if (!ok || (id && !isId(id))) return bad('You can’t save recipient filters');
  if (!str(input?.name)) return bad('Name the filter');
  const r = await countFor(cu, input);
  if ('error' in r) return bad(r.error);
  return run(async () => {
    const saved = await saveRecord(
      cu,
      'MarketingFilter',
      id,
      { name: str(input.name).slice(0, 255), targetObject: r.api, matchMode: input.matchMode === 'Any condition' ? 'Any condition' : 'All conditions', conditions: JSON.stringify(r.conds), isFavorite: input.isFavorite === true, lastCount: r.total },
      { quiet: true, skipDuplicateCheck: true },
    );
    return { ok: true, message: `Saved: ${r.total} match now`, href: `/app/marketing/audience?view=filters&filter=${saved.id}` };
  });
}

export async function toggleFavoriteFilter(id: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('MarketingFilter');
  const f = ok && isId(id) ? await recordFor(cu, 'MarketingFilter', id, 'edit') : null;
  if (!f) return bad();
  return run(async () => {
    await patchData(cu.org.id, id, { isFavorite: f.data.isFavorite !== true });
    return { ok: true, message: f.data.isFavorite === true ? 'Removed from favourites' : 'Added to favourites' };
  });
}

/** Everyone a filter matches (with an email or mobile) joins a mailing list. */
export async function filterToList(filterId: string, target: string | { listId?: string }): Promise<ActionResult> {
  const listId = typeof target === 'string' ? target : str(target?.listId);
  const { cu, ok } = await marketer('MailingContact');
  if (!ok || !isId(filterId) || !isId(listId)) return bad();
  const f = await recordFor(cu, 'MarketingFilter', filterId);
  if (!f || !(await recordFor(cu, 'MailingList', listId, 'edit'))) return bad('Not found');
  const { filterPeople } = await import('./audience');
  const people = await filterPeople(cu.org.id, f);
  return run(() => addPeopleToList(cu, listId, people.map((p) => ({ name: p.name, email: p.email, mobile: p.mobile, company: str(p.data.company) || str(p.data.companyName), city: str(p.data.city), contact: p.object === 'Contact' ? p.id : undefined, enquiry: p.object === 'Enquiry' ? p.id : undefined })), 'Manual'));
}

/* ------------------------------------------------------------------ */
/* Mailing lists                                                       */
/* ------------------------------------------------------------------ */

interface Row {
  name?: string;
  email?: string;
  mobile?: string;
  company?: string;
  city?: string;
  contact?: string;
  enquiry?: string;
}

async function addPeopleToList(cu: CU, listId: string, rows: Row[], source: string): Promise<Result> {
  const have = await rawRecords(cu.org.id, 'MailingContact', eqData('mailingList', listId), 200000);
  const seen = new Set(have.flatMap((m) => [str(m.data.email).toLowerCase(), mobileKey(str(m.data.mobile))]).filter(Boolean));
  let dup = 0;
  let invalid = 0;
  const out: { name: string; data: Record<string, unknown> }[] = [];
  for (const r of rows) {
    const email = str(r.email).toLowerCase();
    const mobile = mobileKey(str(r.mobile));
    if ((email && !EMAIL_RE.test(email)) || (!email && !mobile)) {
      invalid++;
      continue;
    }
    if ((email && seen.has(email)) || (mobile && seen.has(mobile))) {
      dup++;
      continue;
    }
    if (email) seen.add(email);
    if (mobile) seen.add(mobile);
    out.push({ name: (str(r.name) || email || mobile).slice(0, 200), data: { mailingList: listId, email: email || undefined, mobile: mobile || undefined, company: str(r.company) || undefined, city: str(r.city) || undefined, contact: isId(r.contact) ? r.contact : undefined, enquiry: isId(r.enquiry) ? r.enquiry : undefined, source } });
  }
  await insertRows(cu.org.id, 'MailingContact', out.slice(0, 50000), cu.user.id);
  return { ok: true, message: `${out.length} added${dup ? `, ${dup} already on the list` : ''}${invalid ? `, ${invalid} without a valid email or mobile` : ''}` };
}

/** Pasted lines: "Name, email, mobile, company, city" (any order of email and mobile; a header line is skipped). */
export async function pasteSubscribers(listId: string, text: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('MailingContact');
  if (!ok || !hasSystemPermission(cu, 'importData') || !isId(listId) || !(await recordFor(cu, 'MailingList', listId, 'edit'))) return bad('You can’t add subscribers');
  const lines = str(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 20000);
  if (!lines.length) return bad('Paste one person per line');
  const rows: Row[] = [];
  for (const l of lines) {
    const cells = l
      .split(/\t|,|;/)
      .map((c) => c.trim().replace(/^"|"$/g, ''))
      .flatMap((c) => {
        const named = c.match(/^(.*?)\s*<([^<>\s]+@[^<>\s]+)>$/);
        return named ? [named[1].replace(/^"|"$/g, '').trim(), named[2]] : [c];
      });
    if (/^(name|email|e-mail)$/i.test(cells[0] ?? '')) continue;
    const email = cells.find((c) => EMAIL_RE.test(c));
    const mobile = cells.find((c) => c !== email && c.replace(/\D/g, '').length >= 10 && /^[+\d\s()-]+$/.test(c));
    const rest = cells.filter((c) => c && c !== email && c !== mobile);
    rows.push({ name: rest[0], email, mobile, company: rest[1], city: rest[2] });
  }
  return run(() => addPeopleToList(cu, listId, rows, 'Pasted'));
}

export async function setSubscribed(memberId: string, subscribed: boolean): Promise<ActionResult> {
  const { cu, ok } = await marketer('MailingContact');
  if (!ok || !isId(memberId) || !(await recordFor(cu, 'MailingContact', memberId, 'edit'))) return bad();
  return run(async () => {
    await patchData(cu.org.id, memberId, subscribed ? { optedOut: false, optedOutAt: null } : { optedOut: true, optedOutAt: new Date().toISOString() });
    return { ok: true, message: subscribed ? 'Subscribed again' : 'Opted out of this list' };
  });
}

/* ------------------------------------------------------------------ */
/* Opt-out list                                                        */
/* ------------------------------------------------------------------ */

export async function blockAddress(address: string, channel: string, reason?: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('MarketingOptOut');
  const a = str(address);
  if (!ok) return bad('You can’t change the opt-out list');
  if (!EMAIL_RE.test(a) && mobileKey(a).length < 10) return bad('Enter an email or a mobile number');
  const ch = (['Email', 'SMS', 'WhatsApp', 'All'].includes(channel) ? channel : 'All') as 'Email' | 'SMS' | 'WhatsApp' | 'All';
  const { addOptOut } = await import('./tracking');
  return run(async () => ((await addOptOut(cu.org.id, a, ch, 'Added by Hand', reason, cu.user.id)) ? { ok: true, message: `${a} won’t get ${ch === 'All' ? 'any marketing' : ch} messages` } : { ok: false, error: 'Already on the opt-out list' }));
}

export async function unblockAddress(id: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('MarketingOptOut');
  if (!ok || !isId(id) || !(await recordFor(cu, 'MarketingOptOut', id, 'edit'))) return bad();
  const { deleteRecord } = await import('@/lib/data/records');
  return run(async () => {
    await deleteRecord(cu, 'MarketingOptOut', id);
    return { ok: true, message: 'Removed from the opt-out list: only do this if they asked to hear from you again' };
  });
}

/* ------------------------------------------------------------------ */
/* Social                                                              */
/* ------------------------------------------------------------------ */

export async function connectSocialAccount(id: string, input: string | { token?: string }): Promise<ActionResult> {
  const { cu, ok } = await marketer('SocialAccount');
  if (!ok || !isId(id)) return bad('You can’t connect accounts');
  const no = await notFor(cu, 'edit', ['SocialAccount', id]);
  if (no) return no;
  const token = typeof input === 'string' ? input : str(input?.token);
  const { connectSocial } = await import('./social');
  return run(() => connectSocial(cu, id, { token }));
}

export async function refreshSocial(streamId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!isId(streamId) || !objectAccess(cu, 'SocialStream').read) return bad();
  const no = await notFor(cu, 'read', ['SocialStream', streamId]);
  if (no) return no;
  const { refreshStream } = await import('./social');
  return run(() => refreshStream(cu, streamId));
}

export async function replySocial(itemId: string, text: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('SocialStreamPost');
  if (!ok || !isId(itemId)) return bad('You can’t reply from here');
  const no = await notFor(cu, 'read', ['SocialStreamPost', itemId]);
  if (no) return no;
  const { replyToItem } = await import('./social');
  return run(() => replyToItem(cu, itemId, str(text)));
}

export async function socialToEnquiry(itemId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!isId(itemId) || !objectAccess(cu, 'Enquiry').create) return bad('You can’t create enquiries');
  const no = await notFor(cu, 'read', ['SocialStreamPost', itemId]);
  if (no) return no;
  const { itemToEnquiry } = await import('./social');
  return run(() => itemToEnquiry(cu, itemId));
}

export async function publishSocialPost(postId: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('SocialPost');
  if (!ok || !isId(postId)) return bad('You can’t publish posts');
  const no = await notFor(cu, 'edit', ['SocialPost', postId]);
  if (no) return no;
  const { publishPost } = await import('./social');
  return run(async () => publishPost(cu, postId, await originFor(cu.org.id)));
}

/* ------------------------------------------------------------------ */
/* Website visitors                                                    */
/* ------------------------------------------------------------------ */

export async function messageVisitorsAction(vids: string[], text: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!objectAccess(cu, 'ChatConversation').create || !Array.isArray(vids)) return bad('You can’t chat with visitors');
  const { messageVisitors } = await import('./visitors');
  return run(() => messageVisitors(cu, vids.map(String), str(text)));
}

export async function replyVisitorAction(convoId: string, text: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!isId(convoId) || !objectAccess(cu, 'ChatConversation').edit) return bad();
  const no = await notFor(cu, 'edit', ['ChatConversation', convoId]);
  if (no) return no;
  const { replyToVisitor } = await import('./visitors');
  return run(() => replyToVisitor(cu, convoId, str(text)));
}

/* ------------------------------------------------------------------ */
/* WhatsApp                                                            */
/* ------------------------------------------------------------------ */

export async function connectWhatsapp(id: string, input: { token?: string; appSecret?: string }): Promise<ActionResult> {
  const token = str(input?.token);
  const appSecret = str(input?.appSecret);
  const cu = await requireUser();
  if (!isId(id) || !hasSystemPermission(cu, 'customizeApplication')) return bad('Only administrators can connect WhatsApp');
  const { connectAccount } = await import('./whatsapp');
  return run(() => connectAccount(cu, id, { token: str(token), appSecret: str(appSecret) || undefined }));
}

export async function syncWhatsappTemplates(accountId: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('WhatsappTemplate');
  if (!ok || !isId(accountId)) return bad();
  const no = await notFor(cu, 'read', ['WhatsappAccount', accountId]);
  if (no) return no;
  const { syncTemplates } = await import('./whatsapp');
  return run(() => syncTemplates(cu, accountId));
}

export async function submitWhatsappTemplate(id: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('WhatsappTemplate');
  if (!ok || !isId(id)) return bad();
  const no = await notFor(cu, 'edit', ['WhatsappTemplate', id]);
  if (no) return no;
  const { submitTemplate } = await import('./whatsapp');
  return run(() => submitTemplate(cu, id));
}

export async function whatsappReply(convoId: string, input: { text?: string; mediaUrl?: string; mediaKind?: string; templateId?: string; lat?: number; lng?: number }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!isId(convoId) || !objectAccess(cu, 'ChatConversation').edit) return bad();
  const no = await notFor(cu, 'edit', ['ChatConversation', convoId]);
  if (no) return no;
  const { reply } = await import('./whatsapp');
  return run(() =>
    reply(cu, convoId, {
      text: str(input?.text),
      mediaUrl: str(input?.mediaUrl) || undefined,
      mediaKind: str(input?.mediaKind) || undefined,
      templateId: isId(input?.templateId) ? input.templateId : undefined,
      lat: input?.lat === undefined ? undefined : Number(input.lat),
      lng: input?.lng === undefined ? undefined : Number(input.lng),
    }),
  );
}

/** WhatsApp from a record page: a template, a message, or a link to the record's document (quotation, invoice…). */
export async function whatsappFromRecord(object: string, id: string, input: { templateId?: string; text?: string; document?: boolean }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(String(object)) || !isId(id) || !objectAccess(cu, String(object)).read || !objectAccess(cu, 'ChatConversation').create) return bad('You can’t message from here');
  const no = await notFor(cu, 'read', [object, id]);
  if (no) return no;
  let text = str(input?.text);
  if (input?.document) {
    const { sharePath } = await import('@/lib/crm/share-link');
    const r = await recordFor(cu, object, id);
    if (!r) return bad('Not found');
    text = `${text ? `${text}\n\n` : ''}${r.name}: ${await originFor(cu.org.id)}${sharePath(object, id)}`;
  }
  const { messageRecord } = await import('./whatsapp');
  return run(async () => {
    const r = await messageRecord(cu, object, id, { templateId: isId(input?.templateId) ? input.templateId : undefined, text });
    return r.ok ? { ...r, href: `/app/marketing/whatsapp?c=${r.id}` } : r;
  });
}

/** A WhatsApp chat (or website chat) becomes an enquiry, with the conversation in its notes. */
export async function chatToEnquiry(convoId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!isId(convoId) || !objectAccess(cu, 'Enquiry').create) return bad('You can’t create enquiries');
  const c = await recordFor(cu, 'ChatConversation', convoId);
  if (!c) return bad('Not found');
  if (isId(c.data.enquiry)) return { ok: true, message: 'Already an enquiry', href: `/app/marketing/Enquiry/${c.data.enquiry}` };
  const { messagesOf } = await import('./whatsapp');
  const lines = messagesOf(c).map((m) => `${m.dir === 'in' ? 'Them' : m.by || 'Us'}: ${m.text}`);
  const { receiveLead } = await import('@/lib/sales/inbound');
  const name = str(c.data.visitorName) || c.name;
  const [first, ...rest] = name.split(' ');
  return run(async () => {
    const r = await receiveLead(cu, { firstName: rest.length ? first : undefined, lastName: rest.join(' ') || first, mobile: str(c.data.mobile) || undefined, email: str(c.data.email) || undefined, source: str(c.data.channel) === 'WhatsApp' ? 'WhatsApp' : 'Live Chat', message: (lines.join('\n') || str(c.data.transcript)).slice(-4000) });
    if (r.object === 'Enquiry') await patchData(cu.org.id, convoId, { enquiry: r.id });
    return { ok: true, message: r.action === 'created' ? 'Enquiry created' : `Logged on ${r.name}`, href: `/app/marketing/${r.object}/${r.id}` };
  });
}

/* ------------------------------------------------------------------ */
/* SMS from a record, credits                                          */
/* ------------------------------------------------------------------ */

export async function smsFromRecord(object: string, id: string, text: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(String(object)) || !isId(id) || !objectAccess(cu, String(object)).read || !objectAccess(cu, 'SmsCampaign').read) return bad('You can’t send SMS from here');
  const r = await recordFor(cu, object, id);
  if (!r) return bad('Not found');
  const { personOf, fill } = await import('./common');
  const p = personOf(object, r);
  p.data = readableData(cu, object, r.data);
  const to = mobileKey(p.mobile);
  const msg = fill(str(text), p).slice(0, 1000);
  if (!to) return bad('No mobile number on this record');
  if (!msg) return bad('Write the message');
  const { isOptedOut } = await import('./audience');
  if (await isOptedOut(cu.org.id, 'SMS', to)) return bad('This number opted out of SMS');
  const m = mkt(cu.org.settings);
  const { sendSms, smsReady } = await import('./senders');
  const { takeCredits } = await import('./mailing');
  const parts = smsParts(msg).parts;
  if (smsReady(m) && !(await takeCredits(cu.org.id, parts, `SMS to ${p.name}`))) return bad('Out of SMS credits');
  return run(async () => {
    const s = await sendSms(cu.org.id, m, to, msg);
    if (s.status !== 'done' && smsReady(m)) await takeCredits(cu.org.id, -parts, `Refund: SMS to ${p.name}`);
    const { logOn } = await import('@/lib/sales/inbound');
    if (s.status === 'done') await logOn(cu, { object, id }, { type: 'To-do', subject: `SMS sent: ${msg.slice(0, 80)}`, notes: msg }).catch(() => undefined);
    return s.status === 'failed' ? { ok: false, error: s.message } : { ok: true, message: s.message };
  });
}

/** Adds SMS credits (after buying them from the SMS provider) or corrects the balance. */
export async function addSmsCredits(amount: number, note: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication')) return bad('Only administrators can add credits');
  const n = Math.trunc(num(amount));
  if (!n || Math.abs(n) > 10_000_000) return bad('Enter the number of credits');
  const { takeCredits } = await import('./mailing');
  return run(async () => {
    await takeCredits(cu.org.id, -n, str(note).slice(0, 200) || (n > 0 ? 'Credits bought' : 'Correction'), cu.user.name ?? cu.user.id);
    return { ok: true, message: `${n > 0 ? 'Added' : 'Removed'} ${Math.abs(n)} credits` };
  });
}

/* ------------------------------------------------------------------ */
/* Surveys                                                             */
/* ------------------------------------------------------------------ */

export async function surveyFromTemplateAction(index: number): Promise<ActionResult> {
  const { cu, ok } = await marketer('Survey');
  if (!ok) return bad('You can’t create surveys');
  const { surveyFromTemplate } = await import('./surveys');
  return run(() => surveyFromTemplate(cu, Math.trunc(num(index))));
}

export async function copySurveyAction(id: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('Survey');
  if (!ok || !isId(id)) return bad();
  const no = await notFor(cu, 'read', ['Survey', id]);
  if (no) return no;
  const { copySurvey } = await import('./surveys');
  return run(() => copySurvey(cu, id));
}

export async function setSurveyStatus(id: string, status: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('Survey');
  if (!ok || !isId(id) || !['Draft', 'Open', 'Closed'].includes(status)) return bad();
  const no = await notFor(cu, 'edit', ['Survey', id]);
  if (no) return no;
  const { questionsOf } = await import('./surveys');
  if (status === 'Open' && !(await questionsOf(cu.org.id, id)).length) return bad('Add questions first');
  return run(async () => {
    await saveRecord(cu, 'Survey', id, {}, { quiet: true, skipDuplicateCheck: true });
    await patchData(cu.org.id, id, { status });
    return { ok: true, message: status === 'Open' ? 'Open: anyone with the link can answer' : status === 'Closed' ? 'Closed' : 'Back to draft' };
  });
}

export async function liveSurvey(id: string, step: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('Survey');
  if (!ok || !isId(id) || !['start', 'next', 'results', 'end'].includes(step)) return bad();
  const no = await notFor(cu, 'edit', ['Survey', id]);
  if (no) return no;
  const { liveControl } = await import('./surveys');
  return run(() => liveControl(cu, id, step as 'start' | 'next' | 'results' | 'end'));
}

/** Saves a question from the survey builder. */
export async function saveSurveyQuestion(surveyId: string, id: string | null, input: Record<string, unknown>): Promise<ActionResult> {
  const { cu, ok } = await marketer('SurveyQuestion');
  if (!ok || !isId(surveyId) || (id && !isId(id))) return bad();
  const no = await notFor(cu, 'edit', ['Survey', surveyId]);
  if (no) return no;
  if (!str(input?.name)) return bad('Write the question');
  const allowed = ['name', 'questionType', 'choices', 'required', 'description', 'imageUrl', 'showIfQuestion', 'showIfAnswer', 'mapTo', 'isScore', 'sequence'];
  const values = Object.fromEntries(Object.entries(input).filter(([k]) => allowed.includes(k)));
  if (values.showIfQuestion === '' || values.showIfQuestion === id) values.showIfQuestion = null;
  if (values.imageUrl && !/^https:\/\//.test(str(values.imageUrl))) return bad('The picture must be an https:// link');
  return run(async () => {
    if (!id && values.sequence === undefined) values.sequence = ((await rawRecords(cu.org.id, 'SurveyQuestion', eqData('survey', surveyId), 500)).reduce((m, q) => Math.max(m, num(q.data.sequence)), 0) || 0) + 10;
    await saveRecord(cu, 'SurveyQuestion', id, { ...values, survey: surveyId }, { quiet: true, skipDuplicateCheck: true });
    return { ok: true, message: 'Question saved' };
  });
}

export async function moveSurveyQuestion(id: string, dir: 'up' | 'down'): Promise<ActionResult> {
  const { cu, ok } = await marketer('SurveyQuestion');
  const q = ok && isId(id) ? await recordFor(cu, 'SurveyQuestion', id, 'edit') : null;
  if (!q) return bad();
  const all = (await rawRecords(cu.org.id, 'SurveyQuestion', eqData('survey', str(q.data.survey)), 500)).sort((a, b) => num(a.data.sequence) - num(b.data.sequence));
  const i = all.findIndex((x) => x.id === id);
  const j = dir === 'up' ? i - 1 : i + 1;
  if (j < 0 || j >= all.length) return { ok: true, message: 'Already there' };
  [all[i], all[j]] = [all[j], all[i]];
  return run(async () => {
    for (const [k, x] of all.entries()) if (num(x.data.sequence) !== (k + 1) * 10) await patchData(cu.org.id, x.id, { sequence: (k + 1) * 10 });
    return { ok: true, message: 'Moved' };
  });
}

export async function deleteSurveyQuestion(id: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('SurveyQuestion');
  if (!ok || !isId(id)) return bad();
  const no = await notFor(cu, 'edit', ['SurveyQuestion', id]);
  if (no) return no;
  const { deleteRecord } = await import('@/lib/data/records');
  return run(async () => {
    for (const d of await rawRecords(cu.org.id, 'SurveyQuestion', eqData('showIfQuestion', id), 100)) await patchData(cu.org.id, d.id, { showIfQuestion: null, showIfAnswer: null });
    await deleteRecord(cu, 'SurveyQuestion', id);
    return { ok: true, message: 'Question deleted' };
  });
}

export async function reviewResponse(id: string, input: { notes?: string; reply?: string; done?: boolean }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!isId(id) || !objectAccess(cu, 'SurveyResponse').edit) return bad();
  const no = await notFor(cu, 'edit', ['SurveyResponse', id]);
  if (no) return no;
  if (str(input?.reply)) {
    const { replyToRespondent } = await import('./surveys');
    return run(() => replyToRespondent(cu, id, str(input.reply)));
  }
  return run(async () => {
    const r = await recordFor(cu, 'SurveyResponse', id, 'edit');
    if (!r) return { ok: false, error: 'Not found' };
    const note = str(input?.notes) ? `${istMinute()} ${cu.user.name ?? ''}: ${str(input.notes)}` : '';
    await patchData(cu.org.id, id, { ...(note ? { reviewNotes: [str(r.data.reviewNotes), note].filter(Boolean).join('\n\n').slice(-4000) } : {}), ...(input?.done !== undefined ? { needsFollowUp: !input.done } : {}) });
    return { ok: true, message: note ? 'Note added' : 'Saved' };
  });
}

/* ------------------------------------------------------------------ */
/* Journeys                                                            */
/* ------------------------------------------------------------------ */

export async function journeyStatus(id: string, status: string): Promise<ActionResult> {
  const { cu, ok } = await (status === 'Active' ? sender : marketer)('MarketingJourney');
  if (!ok || !isId(id) || !['Active', 'Paused', 'Ended'].includes(status)) return bad('You can’t change journeys');
  const no = await notFor(cu, 'edit', ['MarketingJourney', id]);
  if (no) return no;
  const { setJourneyStatus } = await import('./journeys');
  return run(() => setJourneyStatus(cu, id, status as 'Active' | 'Paused' | 'Ended'));
}

export async function journeyTest(id: string, who: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('MarketingJourney');
  if (!ok || !isId(id)) return bad();
  const no = await notFor(cu, 'edit', ['MarketingJourney', id]);
  if (no) return no;
  const { testJourney } = await import('./journeys');
  return run(() => testJourney(cu, id, str(who)));
}

export async function journeyTestNext(participantId: string): Promise<ActionResult> {
  const { cu, ok } = await marketer('MarketingJourney');
  if (!ok || !isId(participantId)) return bad();
  const no = await notFor(cu, 'read', ['JourneyParticipant', participantId]);
  if (no) return no;
  const { advanceTest } = await import('./journeys');
  return run(() => advanceTest(cu, participantId));
}

/** Adds a step to a journey: after another step (a branch) or at the start. */
export async function addJourneyStep(journeyId: string, input: Record<string, unknown>): Promise<ActionResult> {
  const { cu, ok } = await marketer('JourneyStep');
  if (!ok || !isId(journeyId)) return bad();
  const no = await notFor(cu, 'edit', ['MarketingJourney', journeyId]);
  if (no) return no;
  const allowed = ['name', 'action', 'parentStep', 'trigger', 'waitDays', 'waitHours', 'emailCampaign', 'smsCampaign', 'whatsappTemplate', 'mailingList', 'updateField', 'updateValue', 'content', 'condition'];
  const values = Object.fromEntries(Object.entries(input ?? {}).filter(([k, v]) => allowed.includes(k) && v !== ''));
  if (!str(values.action)) return bad('Choose what the step does');
  const steps = await rawRecords(cu.org.id, 'JourneyStep', eqData('journey', journeyId), 200);
  return run(async () => {
    await saveRecord(cu, 'JourneyStep', null, { ...values, name: str(values.name) || str(values.action), journey: journeyId, stepNumber: steps.reduce((m, s) => Math.max(m, num(s.data.stepNumber)), 0) + 1 }, { quiet: true, skipDuplicateCheck: true });
    return { ok: true, message: 'Step added' };
  });
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export interface MarketingSettingsInput {
  aliases: { email: string; name: string; replyTo?: string }[];
  footer: string;
  mailServerKey?: string;
  mailServerFrom?: string;
  clearMailServer?: boolean;
  smsProvider: '' | 'twilio' | 'webhook';
  twilioSid?: string;
  twilioToken?: string;
  twilioFrom?: string;
  smsWebhookUrl?: string;
  smsWebhookToken?: string;
  metaAppId?: string;
  metaAppSecret?: string;
}

export async function saveMarketingSettings(input: MarketingSettingsInput): Promise<ActionResult> {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication')) return bad('Only administrators can change this');
  const aliases = (Array.isArray(input?.aliases) ? input.aliases : [])
    .map((a) => ({ email: str(a.email).toLowerCase(), name: str(a.name).slice(0, 80), replyTo: str(a.replyTo).toLowerCase() || undefined }))
    .filter((a) => a.email)
    .slice(0, 20);
  const wrong = aliases.find((a) => !EMAIL_RE.test(a.email) || (a.replyTo && !EMAIL_RE.test(a.replyTo)));
  if (wrong) return bad(`Check the address ${wrong.email}`);
  if (input.mailServerKey && !EMAIL_RE.test(str(input.mailServerFrom))) return bad('Enter the From address of the mail server');
  if (input.smsProvider === 'webhook' && !/^https:\/\//.test(str(input.smsWebhookUrl))) return bad('The SMS webhook must be an https:// address');
  if (input.smsProvider === 'twilio' && !/^AC[0-9a-f]{32}$/i.test(str(input.twilioSid))) return bad('The Twilio Account SID starts with AC');
  return run(async () => {
    await patchMarketing(cu.org.id, (m) => {
      const next = { ...m, aliases, footer: str(input.footer).slice(0, 2000) || undefined };
      if (input.clearMailServer) delete next.mailServer;
      else if (input.mailServerKey) next.mailServer = { apiKey: seal(str(input.mailServerKey)), from: str(input.mailServerFrom).toLowerCase() };
      if (!input.smsProvider) delete next.sms;
      else if (input.smsProvider === 'twilio') next.sms = { provider: 'twilio', accountSid: str(input.twilioSid), authToken: input.twilioToken ? seal(str(input.twilioToken)) : m.sms?.provider === 'twilio' ? m.sms.authToken : undefined, from: str(input.twilioFrom) };
      else next.sms = { provider: 'webhook', webhookUrl: str(input.smsWebhookUrl), webhookToken: input.smsWebhookToken ? seal(str(input.smsWebhookToken)) : m.sms?.provider === 'webhook' ? m.sms.webhookToken : undefined };
      if (str(input.metaAppId)) next.metaApp = { appId: str(input.metaAppId), appSecret: input.metaAppSecret ? seal(str(input.metaAppSecret)) : (m.metaApp?.appSecret ?? '') };
      else delete next.metaApp;
      return next;
    });
    return { ok: true, message: 'Marketing settings saved' };
  });
}
