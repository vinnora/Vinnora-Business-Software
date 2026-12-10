/**
 * Social marketing on the Meta Graph API: Facebook pages and Instagram business accounts. Linking an
 * account (with the workspace's own Meta developer app when one is set, to get a long-lived token),
 * streams of posts, comments or a hashtag on the social dashboard, replying, turning a post or comment
 * into an enquiry, publishing planned posts at their time, and their likes, comments and reach.
 * LinkedIn, X and YouTube accounts can be recorded but not yet fetched or published to. Server-only.
 */
import { saveRecord } from '@/lib/data/records';
import { isId, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { eqData } from '@/lib/inventory/stock';
import { insertRows, mkt, recordSecret, seal, unseal, type Result } from './common';
import { graph } from './senders';

const META = ['Facebook Page', 'Instagram'];
const isMeta = (a: RawRecord | null) => META.includes(str(a?.data.platform));
const NOT_YET = 'Only Facebook pages and Instagram business accounts can be fetched and published to for now';

/** Links an account: checks the token with Meta and keeps it (exchanged for a long-lived one with your own app). */
export async function connectSocial(cu: CU, id: string, input: { token: string }): Promise<Result> {
  const a = await rawRecord(cu.org.id, 'SocialAccount', id);
  if (!a) return { ok: false, error: 'Account not found' };
  if (!isMeta(a)) return { ok: false, error: NOT_YET };
  const ext = str(a.data.externalId);
  if (!/^\d{5,30}$/.test(ext)) return { ok: false, error: 'Fill in the Page / Account ID first (numbers only)' };
  let token = str(input.token);
  if (token.length < 20) return { ok: false, error: 'Paste the access token from Meta' };
  const app = mkt(cu.org.settings).metaApp;
  if (app?.appId && app.appSecret) {
    // Your own developer app: a short-lived user token becomes a long-lived one, and the page's own token.
    const ex = await graph(token, 'oauth/access_token', { query: { grant_type: 'fb_exchange_token', client_id: app.appId, client_secret: unseal(app.appSecret), fb_exchange_token: token } });
    if (ex.ok && str(ex.json.access_token)) token = str(ex.json.access_token);
    if (a.data.platform === 'Facebook Page') {
      const page = await graph(token, ext, { query: { fields: 'access_token' } });
      if (page.ok && str(page.json.access_token)) token = str(page.json.access_token);
    }
  }
  const fields = a.data.platform === 'Instagram' ? 'username,name,followers_count' : 'name,link,followers_count,fan_count';
  const r = await graph(token, ext, { query: { fields } });
  await patchData(cu.org.id, id, {
    _secret: seal(token),
    status: r.ok ? 'Connected' : 'Error',
    lastError: r.ok ? null : r.error.slice(0, 250),
    ...(r.ok
      ? {
          followers: Number(r.json.followers_count ?? r.json.fan_count ?? 0) || 0,
          handle: str(r.json.username) || undefined,
          profileUrl: str(r.json.link) || (r.json.username ? `https://www.instagram.com/${str(r.json.username)}` : undefined),
          lastSyncAt: new Date().toISOString(),
        }
      : {}),
  });
  return r.ok ? { ok: true, message: `Connected: ${str(r.json.name) || str(r.json.username) || a.name}` } : { ok: false, error: `Meta said: ${r.error}` };
}

/* ------------------------------------------------------------------ */
/* Streams                                                             */
/* ------------------------------------------------------------------ */

interface Item {
  externalId: string;
  parentExternalId?: string;
  kind: 'Post' | 'Comment' | 'Mention';
  author: string;
  message: string;
  postUrl?: string;
  imageUrl?: string;
  publishedAt: string;
  likes?: number;
  commentCount?: number;
  shares?: number;
}

type J = Record<string, unknown>;
const list = (j: J) => ((j.data as J[] | undefined) ?? []) as J[];
const total = (x: unknown) => Number(((x as J | undefined)?.summary as J | undefined)?.total_count ?? 0) || 0;

async function fetchItems(a: RawRecord, s: RawRecord): Promise<{ items: Item[]; error?: string }> {
  const token = recordSecret(a);
  const ext = str(a.data.externalId);
  if (!token) return { items: [], error: 'Link the account first' };
  const fb = a.data.platform === 'Facebook Page';
  const type = str(s.data.streamType);
  if (type === 'Hashtag') {
    if (fb) return { items: [], error: 'Hashtag streams are for Instagram accounts' };
    const tag = str(s.data.keyword).replace(/^#/, '');
    if (!tag) return { items: [], error: 'Enter the hashtag' };
    const h = await graph(token, 'ig_hashtag_search', { query: { user_id: ext, q: tag } });
    const hid = str(list(h.json)[0]?.id);
    if (!h.ok || !hid) return { items: [], error: h.error || 'Hashtag not found' };
    const r = await graph(token, `${hid}/recent_media`, { query: { user_id: ext, fields: 'id,caption,permalink,timestamp,like_count,comments_count,media_url', limit: '30' } });
    if (!r.ok) return { items: [], error: r.error };
    return { items: list(r.json).map((m) => ({ externalId: str(m.id), kind: 'Mention', author: `#${tag}`, message: str(m.caption), postUrl: str(m.permalink), imageUrl: str(m.media_url), publishedAt: str(m.timestamp), likes: Number(m.like_count) || 0, commentCount: Number(m.comments_count) || 0 })) };
  }
  const posts = fb
    ? await graph(token, `${ext}/posts`, { query: { fields: 'id,message,created_time,permalink_url,full_picture,from,shares,comments.summary(true).limit(0),reactions.summary(true).limit(0)', limit: '25' } })
    : await graph(token, `${ext}/media`, { query: { fields: 'id,caption,timestamp,permalink,media_url,like_count,comments_count,username', limit: '25' } });
  if (!posts.ok) return { items: [], error: posts.error };
  const postItems: Item[] = list(posts.json).map((p) =>
    fb
      ? { externalId: str(p.id), kind: 'Post', author: str((p.from as J | undefined)?.name) || a.name, message: str(p.message), postUrl: str(p.permalink_url), imageUrl: str(p.full_picture), publishedAt: str(p.created_time), likes: total(p.reactions), commentCount: total(p.comments), shares: Number((p.shares as J | undefined)?.count) || 0 }
      : { externalId: str(p.id), kind: 'Post', author: str(p.username) || a.name, message: str(p.caption), postUrl: str(p.permalink), imageUrl: str(p.media_url), publishedAt: str(p.timestamp), likes: Number(p.like_count) || 0, commentCount: Number(p.comments_count) || 0 },
  );
  if (type !== 'Comments') return { items: postItems };
  const items: Item[] = [];
  for (const p of postItems.slice(0, 10)) {
    const c = fb
      ? await graph(token, `${p.externalId}/comments`, { query: { fields: 'id,message,created_time,from,like_count,permalink_url', limit: '50' } })
      : await graph(token, `${p.externalId}/comments`, { query: { fields: 'id,text,timestamp,username,like_count', limit: '50' } });
    if (!c.ok) continue;
    for (const m of list(c.json))
      items.push({ externalId: str(m.id), parentExternalId: p.externalId, kind: 'Comment', author: fb ? str((m.from as J | undefined)?.name) || 'Someone' : str(m.username), message: str(m.message ?? m.text), postUrl: str(m.permalink_url) || p.postUrl, publishedAt: str(m.created_time ?? m.timestamp), likes: Number(m.like_count) || 0 });
  }
  return { items };
}

/** Fetches a stream: new items are added, counts on known ones updated. */
export async function refreshStream(admin: CU, streamId: string): Promise<Result> {
  const orgId = admin.org.id;
  const s = await rawRecord(orgId, 'SocialStream', streamId);
  const a = s ? await rawRecord(orgId, 'SocialAccount', s.data.account) : null;
  if (!s || !a) return { ok: false, error: 'Stream not found' };
  if (!isMeta(a)) return { ok: false, error: NOT_YET };
  const { items, error } = await fetchItems(a, s);
  if (error) {
    await patchData(orgId, a.id, { status: 'Error', lastError: error.slice(0, 250) });
    return { ok: false, error };
  }
  const have = new Map((await rawRecords(orgId, 'SocialStreamPost', eqData('stream', s.id), 5000)).map((x) => [str(x.data.externalId), x]));
  const fresh = items.filter((i) => i.externalId && !have.has(i.externalId));
  for (const i of items) {
    const h = have.get(i.externalId);
    if (h && (Number(h.data.likes) !== i.likes || Number(h.data.commentCount) !== i.commentCount)) await patchData(orgId, h.id, { likes: i.likes, commentCount: i.commentCount, shares: i.shares });
  }
  await insertRows(
    orgId,
    'SocialStreamPost',
    fresh.map((i) => ({ name: (i.message || i.kind).replace(/\s+/g, ' ').slice(0, 80), ownerId: s.ownerId, data: { ...i, stream: s.id, account: a.id } })),
    s.ownerId,
  );
  const now = new Date().toISOString();
  await patchData(orgId, s.id, { lastFetchedAt: now });
  await patchData(orgId, a.id, { status: 'Connected', lastError: null, lastSyncAt: now });
  return { ok: true, message: `${fresh.length} new item${fresh.length === 1 ? '' : 's'}` };
}

/** Replies to a post or comment on Facebook or Instagram. */
export async function replyToItem(cu: CU, itemId: string, text: string): Promise<Result> {
  const orgId = cu.org.id;
  const i = await rawRecord(orgId, 'SocialStreamPost', itemId);
  const a = i ? await rawRecord(orgId, 'SocialAccount', i.data.account) : null;
  if (!i || !a) return { ok: false, error: 'Not found' };
  const msg = str(text).slice(0, 2000);
  if (!msg) return { ok: false, error: 'Write the reply' };
  const token = recordSecret(a);
  if (!token) return { ok: false, error: 'Link the account first' };
  const ig = a.data.platform === 'Instagram';
  const path = ig && i.data.kind === 'Comment' ? `${str(i.data.externalId)}/replies` : `${str(i.data.externalId)}/comments`;
  const r = await graph(token, path, { body: { message: msg } });
  if (!r.ok) return { ok: false, error: `Meta said: ${r.error}` };
  await patchData(orgId, i.id, { replyText: msg, repliedAt: new Date().toISOString() });
  return { ok: true, message: 'Reply posted' };
}

/** A post or comment becomes an enquiry for the sales team. */
export async function itemToEnquiry(cu: CU, itemId: string): Promise<Result> {
  const orgId = cu.org.id;
  const i = await rawRecord(orgId, 'SocialStreamPost', itemId);
  if (!i) return { ok: false, error: 'Not found' };
  if (isId(i.data.enquiry)) return { ok: true, message: 'Already an enquiry', id: str(i.data.enquiry) };
  const a = await rawRecord(orgId, 'SocialAccount', i.data.account);
  const author = str(i.data.author).replace(/^#/, '') || 'Social media lead';
  const r = await saveRecord(
    cu,
    'Enquiry',
    null,
    { lastName: author.slice(0, 80), company: 'Not given', source: 'Social Media', status: 'New', description: `${str(a?.data.platform)} ${str(i.data.kind).toLowerCase()}: “${str(i.data.message).slice(0, 3000)}”\n${str(i.data.postUrl)}` },
    { quiet: true, allowDuplicates: true },
  );
  await patchData(orgId, i.id, { enquiry: r.id });
  return { ok: true, message: `Enquiry ${author} created`, id: r.id };
}

/* ------------------------------------------------------------------ */
/* Publishing                                                          */
/* ------------------------------------------------------------------ */

/** Publishes a planned post on its account now. */
export async function publishPost(cu: CU, postId: string, origin: string): Promise<Result> {
  const orgId = cu.org.id;
  const p = await rawRecord(orgId, 'SocialPost', postId);
  const a = p ? await rawRecord(orgId, 'SocialAccount', p.data.socialAccount) : null;
  if (!p) return { ok: false, error: 'Post not found' };
  if (!a) return { ok: false, error: 'Choose the account to publish on' };
  if (!isMeta(a)) return { ok: false, error: NOT_YET };
  const token = recordSecret(a);
  if (!token) return { ok: false, error: 'Link the account first' };
  const link = await rawRecord(orgId, 'MarketingLink', p.data.trackedLink);
  const short = link ? `${origin}/r/${str(link.data.code)}` : '';
  const text = [str(p.data.content), short, str(p.data.hashtags)].filter(Boolean).join('\n\n').slice(0, 2200);
  const media = str(p.data.mediaUrl);
  const ext = str(a.data.externalId);
  let id = '';
  let url = '';
  if (a.data.platform === 'Instagram') {
    if (!/^https:\/\//.test(media)) return fail(orgId, p.id, 'Instagram posts need a picture: put its public https:// link in Creative');
    const c = await graph(token, `${ext}/media`, { body: { image_url: media, caption: text } });
    if (!c.ok) return fail(orgId, p.id, c.error);
    const r = await graph(token, `${ext}/media_publish`, { body: { creation_id: str(c.json.id) } });
    if (!r.ok) return fail(orgId, p.id, r.error);
    id = str(r.json.id);
    const m = await graph(token, id, { query: { fields: 'permalink' } });
    url = str(m.json.permalink);
  } else {
    const r = /^https:\/\//.test(media) ? await graph(token, `${ext}/photos`, { body: { url: media, caption: text } }) : await graph(token, `${ext}/feed`, { body: { message: text, ...(short ? { link: short } : {}) } });
    if (!r.ok) return fail(orgId, p.id, r.error);
    id = str(r.json.post_id ?? r.json.id);
    url = `https://www.facebook.com/${id}`;
  }
  await patchData(orgId, p.id, { status: 'Published', externalId: id, postUrl: url || undefined, publishError: null, scheduledAt: p.data.scheduledAt ?? new Date().toISOString() });
  return { ok: true, message: `Published on ${a.name}` };
}

async function fail(orgId: string, id: string, error: string): Promise<Result> {
  await patchData(orgId, id, { publishError: error.slice(0, 250) });
  return { ok: false, error: `Not published: ${error}` };
}

/** Likes, comments, shares and reach of published posts. */
async function refreshMetrics(admin: CU) {
  const orgId = admin.org.id;
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  for (const p of (await rawRecords(orgId, 'SocialPost', eqData('status', 'Published'), 300)).filter((x) => str(x.data.externalId) && str(x.data.scheduledAt) >= since)) {
    const a = await rawRecord(orgId, 'SocialAccount', p.data.socialAccount);
    const token = recordSecret(a);
    if (!a || !token) continue;
    const id = str(p.data.externalId);
    if (a.data.platform === 'Instagram') {
      const r = await graph(token, id, { query: { fields: 'like_count,comments_count' } });
      const ins = await graph(token, `${id}/insights`, { query: { metric: 'reach,views' } });
      const metric = (n: string) => Number((list(ins.json).find((x) => x.name === n)?.values as J[] | undefined)?.[0]?.value) || undefined;
      if (r.ok) await patchData(orgId, p.id, { engagements: (Number(r.json.like_count) || 0) + (Number(r.json.comments_count) || 0), ...(ins.ok ? { reach: metric('reach'), impressions: metric('views') } : {}) });
    } else {
      const r = await graph(token, id, { query: { fields: 'shares,comments.summary(true).limit(0),reactions.summary(true).limit(0)' } });
      if (r.ok) await patchData(orgId, p.id, { engagements: total(r.json.reactions) + total(r.json.comments) + (Number((r.json.shares as J | undefined)?.count) || 0) });
    }
    const link = await rawRecord(orgId, 'MarketingLink', p.data.trackedLink);
    if (link) await patchData(orgId, p.id, { clicks: Number(link.data.clicks) || 0, leads: (await rawRecords(orgId, 'Enquiry', eqData('trackedLink', link.id), 5000)).length });
  }
}

/** The social part of the marketing runner: due posts, streams every 15 minutes, metrics hourly. */
export async function socialTick(admin: CU, origin: string) {
  const orgId = admin.org.id;
  const now = new Date().toISOString();
  for (const p of await rawRecords(orgId, 'SocialPost', eqData('status', 'Scheduled'), 200)) {
    if (!isId(p.data.socialAccount) || !str(p.data.scheduledAt) || str(p.data.scheduledAt) > now || p.data.publishError) continue;
    const owner = p.ownerId ? await (await import('@/lib/auth/current')).userContext(p.ownerId, orgId) : null;
    await publishPost(owner ?? admin, p.id, origin);
  }
  const quarter = new Date(Date.now() - 15 * 60_000).toISOString();
  for (const s of (await rawRecords(orgId, 'SocialStream', undefined, 100)).filter((x) => x.data.isActive !== false && str(x.data.lastFetchedAt) < quarter)) await refreshStream(admin, s.id).catch(() => null);
  const m = mkt(admin.org.settings);
  if (!m.lastMetricsAt || Date.parse(m.lastMetricsAt) < Date.now() - 3600_000) {
    const { patchMarketing } = await import('./common');
    await patchMarketing(orgId, (x) => ({ ...x, lastMetricsAt: now }));
    await refreshMetrics(admin).catch(() => null);
  }
}
