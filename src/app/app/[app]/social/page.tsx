import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { and, eq, inArray } from 'drizzle-orm';
import { ExternalLink } from 'lucide-react';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { isId, num, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatDateTimeIN, formatNumberIN } from '@/lib/india';
import { canMarket, mkt } from '@/lib/marketing/common';
import { onlineVisitors, pendingOf } from '@/lib/marketing/visitors';
import { connectSocialAccount, messageVisitorsAction, refreshSocial, replySocial, replyVisitorAction, socialToEnquiry } from '@/lib/marketing/actions';
import { AutoRefresh, ReplyBox, VisitorMessenger } from '@/components/marketing/controls';
import { MiniForm } from '@/components/manufacturing/mfg-controls';
import { ActionButton } from '@/components/sales/sales-buttons';
import { Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Social' };

const VIEWS = [
  ['feed', 'Streams'],
  ['insights', 'Insights'],
  ['visitors', 'Website visitors'],
  ['accounts', 'Accounts'],
] as const;

export default function SocialPage(props: PageProps<'/app/[app]/social'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Social {...props} />
    </Suspense>
  );
}

async function Social({ params, searchParams }: PageProps<'/app/[app]/social'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'SocialAccount').read) notFound();
  const appHref = `/app/${app}`;
  const base = `${appHref}/social`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'feed';
  return (
    <div className="space-y-5">
      <Head
        title="Social"
        text="Facebook and Instagram streams to watch and answer, what your posts did, and the people on your website right now."
        action={
          <Link href={`${appHref}/SocialPost/new`} className="btn-primary">
            New post
          </Link>
        }
      />
      <Tabs base={base} views={VIEWS} current={view} label="Social views" />
      {view === 'feed' && <Feed orgId={cu.org.id} appHref={appHref} base={base} streamId={one(sp.stream)} canReply={canMarket(cu)} canLead={objectAccess(cu, 'Enquiry').create} />}
      {view === 'insights' && <Insights orgId={cu.org.id} appHref={appHref} />}
      {view === 'visitors' && <Visitors orgId={cu.org.id} appHref={appHref} canChat={objectAccess(cu, 'ChatConversation').create} />}
      {view === 'accounts' && <Accounts orgId={cu.org.id} appHref={appHref} canConnect={canMarket(cu)} hasApp={Boolean(mkt(cu.org.settings).metaApp?.appId)} />}
    </div>
  );
}

async function Feed({ orgId, appHref, base, streamId, canReply, canLead }: { orgId: string; appHref: string; base: string; streamId: string; canReply: boolean; canLead: boolean }) {
  const streams = (await rawRecords(orgId, 'SocialStream', undefined, 100)).filter((s) => s.data.isActive !== false);
  if (!streams.length)
    return (
      <Section title="No streams yet">
        <Empty text="Connect a Facebook Page or Instagram account (Accounts), then add a stream: the page's posts, the comments on them, or an Instagram hashtag." />
        <div className="px-5 pb-4">
          <Link href={`${appHref}/SocialStream/new`} className="btn-secondary">
            New stream
          </Link>
        </div>
      </Section>
    );
  const current = streams.find((s) => s.id === streamId) ?? streams[0];
  const items = (await rawRecords(orgId, 'SocialStreamPost', undefined, 5000)).filter((i) => i.data.stream === current.id).sort((a, b) => str(b.data.publishedAt).localeCompare(str(a.data.publishedAt))).slice(0, 100);
  return (
    <div className="grid gap-4 lg:grid-cols-[14rem_1fr]">
      <nav className="card h-fit p-2 text-sm" aria-label="Streams">
        {streams.map((s) => (
          <Link key={s.id} href={`${base}?view=feed&stream=${s.id}`} className={`block rounded px-2 py-1.5 ${s.id === current.id ? 'bg-el/10 font-medium text-el' : 'hover:bg-gray-50'}`}>
            {s.name}
            <span className="block text-xs text-muted">
              {str(s.data.streamType)} · {num(s.data.itemCount)} items
            </span>
          </Link>
        ))}
        <Link href={`${appHref}/SocialStream/new`} className="mt-2 block px-2 text-xs text-el underline">
          + New stream
        </Link>
      </nav>
      <Section title={current.name} hint={str(current.data.lastFetchedAt) ? `Fetched ${formatDateTimeIN(current.data.lastFetchedAt)} · refreshed every 15 minutes while the app is open` : 'Not fetched yet'} action={<ActionButton action={refreshSocial.bind(null, current.id)} label="Refresh now" busy="Fetching…" />}>
        {items.length ? (
          <ul className="divide-y divide-line">
            {items.map((i) => (
              <li key={i.id} className="space-y-2 px-5 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {str(i.data.author) || 'Someone'} <span className="text-xs font-normal text-muted">{str(i.data.kind)} · {formatDateTimeIN(i.data.publishedAt)}</span>
                    </p>
                    <p className="whitespace-pre-line text-sm text-gray-800">{str(i.data.message)}</p>
                    {/^https:\/\//.test(str(i.data.imageUrl)) && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={str(i.data.imageUrl)} alt="" className="mt-2 max-h-48 rounded border border-line" />
                    )}
                    <p className="mt-1 text-xs text-muted">
                      ♥ {num(i.data.likes)} · 💬 {num(i.data.commentCount)} · ↗ {num(i.data.shares)}
                    </p>
                    {str(i.data.replyText) && <p className="mt-1 rounded bg-gray-50 px-2 py-1 text-xs">You replied: {str(i.data.replyText)}</p>}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {/^https:\/\//.test(str(i.data.postUrl)) && (
                      <a href={str(i.data.postUrl)} target="_blank" rel="noreferrer" className="text-xs text-el">
                        Open <ExternalLink className="inline h-3 w-3" />
                      </a>
                    )}
                    {isId(i.data.enquiry) ? (
                      <Link href={`${appHref}/Enquiry/${str(i.data.enquiry)}`} className="text-xs text-el underline">
                        Enquiry
                      </Link>
                    ) : (
                      canLead && <ActionButton action={socialToEnquiry.bind(null, i.id)} label="Make enquiry" busy="Creating…" />
                    )}
                  </div>
                </div>
                {canReply && str(i.data.kind) === 'Comment' && <ReplyBox send={replySocial.bind(null, i.id)} placeholder="Reply publicly…" />}
                {canReply && str(i.data.kind) === 'Post' && <ReplyBox send={replySocial.bind(null, i.id)} placeholder="Comment on this post…" label="Comment" />}
              </li>
            ))}
          </ul>
        ) : (
          <Empty text="Nothing in this stream yet: press Refresh now." />
        )}
      </Section>
    </div>
  );
}

async function Insights({ orgId, appHref }: { orgId: string; appHref: string }) {
  const accounts = await rawRecords(orgId, 'SocialAccount', undefined, 100);
  const posts = (await rawRecords(orgId, 'SocialPost', undefined, 5000)).filter((p) => str(p.data.status) === 'Published');
  const sum = (k: string) => posts.reduce((a, p) => a + num(p.data[k]), 0);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-5">
        <Tile label="Followers" value={formatNumberIN(accounts.reduce((a, x) => a + num(x.data.followers), 0))} />
        <Tile label="Posts published" value={posts.length} />
        <Tile label="Reach" value={formatNumberIN(sum('reach'))} />
        <Tile label="Likes, comments & shares" value={formatNumberIN(sum('engagements'))} />
        <Tile label="Enquiries from posts" value={sum('leads')} />
      </div>
      <Section title="Posts" hint="Numbers fetched from Facebook and Instagram every hour while the app is open.">
        {posts.length ? (
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Post</th>
                <th className={TH}>Published</th>
                <th className={THR}>Reach</th>
                <th className={THR}>Engagement</th>
                <th className={THR}>Link clicks</th>
                <th className={THR}>Enquiries</th>
              </tr>
            </thead>
            <tbody>
              {posts.slice(0, 200).map((p) => (
                <tr key={p.id} className="border-t border-line">
                  <td className={TD}>
                    <Link href={`${appHref}/SocialPost/${p.id}`} className="text-el hover:underline">
                      {p.name}
                    </Link>
                  </td>
                  <td className={TD}>{formatDateIN(p.data.scheduledAt)}</td>
                  <td className={TDR}>{num(p.data.reach)}</td>
                  <td className={TDR}>{num(p.data.engagements)}</td>
                  <td className={TDR}>{num(p.data.clicks)}</td>
                  <td className={TDR}>{num(p.data.leads)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty text="No published posts yet." />
        )}
      </Section>
    </div>
  );
}

async function Visitors({ orgId, appHref, canChat }: { orgId: string; appHref: string; canChat: boolean }) {
  const online = await onlineVisitors(orgId, 30);
  const chats = (await rawRecords(orgId, 'ChatConversation', undefined, 2000)).filter((c) => str(c.data.channel) === 'Website Chat' && str(c.data.visitorId) && ['Active', 'Waiting', 'Open'].includes(str(c.data.status)));
  const label = (v: (typeof online)[number]) => v.contact?.name ?? v.enquiry?.name ?? `Visitor ${v.vid.slice(0, 6)}${v.place ? ` from ${v.place}` : ''}`;
  return (
    <div className="space-y-4">
      <AutoRefresh seconds={20} />
      <Section title={`On your website now (${online.length})`} hint="Seen in the last 30 minutes, if website tracking is on (Settings → Sales). A message pops up in their chat box at their next click.">
        {online.length ? (
          canChat ? (
            <VisitorMessenger visitors={online.map((v) => ({ vid: v.vid, label: label(v), detail: `${v.lastTitle || v.lastPage} · ${v.pages} pages${v.source ? ` · from ${v.source}` : ''}${v.chat?.waiting ? ` · ${v.chat.waiting} message(s) waiting` : ''}` }))} send={messageVisitorsAction} />
          ) : (
            <ul className="px-5 py-3 text-sm">
              {online.map((v) => (
                <li key={v.vid}>{label(v)}</li>
              ))}
            </ul>
          )
        ) : (
          <Empty text="Nobody on the website right now." />
        )}
      </Section>
      <Section title="Website chats in progress">
        {chats.length ? (
          <ul className="divide-y divide-line">
            {chats.map((c) => (
              <li key={c.id} className="space-y-2 px-5 py-3">
                <div className="flex justify-between text-sm">
                  <Link href={`${appHref}/ChatConversation/${c.id}`} className="font-medium text-el hover:underline">
                    {c.name}
                  </Link>
                  <span className="text-xs text-muted">{pendingOf(c).length ? `${pendingOf(c).length} not yet seen` : str(c.data.status)}</span>
                </div>
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-2 text-xs">{str(c.data.transcript).split('\n').slice(-8).join('\n')}</pre>
                {canChat && <ReplyBox send={replyVisitorAction.bind(null, c.id)} placeholder="Reply…" />}
              </li>
            ))}
          </ul>
        ) : (
          <Empty text="No chats in progress." />
        )}
      </Section>
    </div>
  );
}

async function Accounts({ orgId, appHref, canConnect, hasApp }: { orgId: string; appHref: string; canConnect: boolean; hasApp: boolean }) {
  const accounts = await rawRecords(orgId, 'SocialAccount', undefined, 100);
  const streams = await rawRecords(orgId, 'SocialStream', undefined, 500);
  const ids = [...new Set([...accounts, ...streams].map((r) => r.ownerId).filter(isId))];
  const db = await getDb();
  const names = new Map(ids.length ? (await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.orgId, orgId), inArray(users.id, ids)))).map((u) => [u.id, u.name ?? '']) : []);
  return (
    <div className="space-y-4">
      {!hasApp && <p className="rounded border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">Using your own Meta developer app (Settings → Marketing) gives long-lived tokens and your own rate limits. Without it, page tokens expire and must be pasted again.</p>}
      <Section title="Accounts" hint="Who linked each account (its owner) and the streams on it." action={<Link href={`${appHref}/SocialAccount/new`} className="btn-secondary">Add account</Link>}>
        {accounts.length ? (
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Account</th>
                <th className={TH}>Platform</th>
                <th className={TH}>Status</th>
                <th className={THR}>Followers</th>
                <th className={TH}>Linked by</th>
                <th className={TH}>Streams (created by)</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className="border-t border-line align-top">
                  <td className={TD}>
                    <Link href={`${appHref}/SocialAccount/${a.id}`} className="text-el hover:underline">
                      {a.name}
                    </Link>
                    {str(a.data.lastError) && <span className="block text-xs text-red-700">{str(a.data.lastError)}</span>}
                  </td>
                  <td className={TD}>{str(a.data.platform)}</td>
                  <td className={TD}>{str(a.data.status) || 'Not Connected'}</td>
                  <td className={TDR}>{num(a.data.followers)}</td>
                  <td className={TD}>{names.get(a.ownerId ?? '') ?? '—'}</td>
                  <td className={`${TD} text-xs`}>
                    {streams
                      .filter((s) => s.data.account === a.id)
                      .map((s) => `${s.name} (${names.get(s.ownerId ?? '') ?? '—'})`)
                      .join(', ') || '—'}
                  </td>
                  <td className={TD}>
                    {canConnect && ['Facebook Page', 'Instagram'].includes(str(a.data.platform)) && (
                      <MiniForm
                        action={connectSocialAccount.bind(null, a.id) as never}
                        label={str(a.data.status) === 'Connected' ? 'Reconnect' : 'Connect'}
                        submit="Connect"
                        busy="Checking…"
                        fields={[{ name: 'token', label: 'Page access token', type: 'textarea', required: true, hint: 'From Meta Graph API Explorer or Business Suite, with pages_read_engagement, pages_manage_posts (and instagram_basic, instagram_content_publish for Instagram).' }]}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty text="No accounts yet." />
        )}
      </Section>
      <p className="text-xs text-muted">LinkedIn, X and YouTube accounts can be kept here for planning posts, but Vinnora doesn’t fetch or publish to them yet.</p>
    </div>
  );
}
