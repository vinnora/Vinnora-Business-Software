import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { sql } from 'drizzle-orm';
import { requireUser } from '@/lib/auth/current';
import { siteOrigin } from '@/lib/crm/share-link';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { isId, num, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { messageVisitorsAction } from '@/lib/marketing/actions';
import { onlineVisitors } from '@/lib/marketing/visitors';
import { inboundPath } from '@/lib/finance/capture/inbound';
import { addDays, usersById } from '@/lib/service/common';
import { chatStats } from '@/lib/service/livechat';
import { today, transcriptLines } from '@/lib/service/views';
import { VisitorMessenger } from '@/components/marketing/controls';
import { AutoRefresh, ChatConsole } from '@/components/service/service-ui';
import { Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Live Chat' };

const VIEWS = [
  ['console', 'Conversations'],
  ['visitors', 'Visitors'],
  ['history', 'History'],
  ['channels', 'Channels'],
  ['stats', 'Statistics'],
] as const;

export default function LiveChatPage(props: PageProps<'/app/[app]/livechat'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <LiveChat {...props} />
    </Suspense>
  );
}

type CUser = Awaited<ReturnType<typeof requireUser>>;
const OPEN = ['Waiting', 'Active', 'With Chatbot'];

async function LiveChat({ params, searchParams }: PageProps<'/app/[app]/livechat'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'ChatConversation').read) notFound();
  const appHref = `/app/${app}`;
  const base = `${appHref}/livechat`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'console';
  return (
    <div className="space-y-5">
      <Head
        title="Live Chat"
        text="Answer website visitors, WhatsApp and social chats; canned responses with :shortcut, commands with /help; chatbots for when nobody is free."
        action={
          <div className="flex gap-2">
            <Link href={`${appHref}/CannedResponse`} className="btn-secondary phone:hidden">
              Canned responses
            </Link>
            <Link href={`${appHref}/Chatbot`} className="btn-secondary phone:hidden">
              Chatbots
            </Link>
          </div>
        }
      />
      <Tabs base={base} views={VIEWS} current={view} label="Live chat views" />
      {view === 'console' && <Console cu={cu} appHref={appHref} base={base} selected={one(sp.c)} />}
      {view === 'visitors' && <Visitors cu={cu} />}
      {view === 'history' && <History cu={cu} base={base} appHref={appHref} q={one(sp.q)} />}
      {view === 'channels' && <Channels cu={cu} appHref={appHref} />}
      {view === 'stats' && <Stats cu={cu} days={Math.min(365, Math.max(1, num(one(sp.days)) || 30))} base={base} />}
    </div>
  );
}

async function Console({ cu, appHref, base, selected }: { cu: CUser; appHref: string; base: string; selected: string }) {
  const orgId = cu.org.id;
  const open = (await rawRecords(orgId, 'ChatConversation', sql`${records.data}->>'status' in ('Waiting', 'Active', 'With Chatbot')`, 500)).sort((a, b) => str(a.data.startedAt).localeCompare(str(b.data.startedAt)));
  const pick = isId(selected) ? ((open.find((c) => c.id === selected) ?? (await rawRecord(orgId, 'ChatConversation', selected))) ?? null) : (open.find((c) => str(c.data.status) === 'Waiting') ?? open.find((c) => c.ownerId === cu.user.id) ?? null);
  const canned = (await rawRecords(orgId, 'CannedResponse', undefined, 500)).filter((c) => str(c.data.usedIn) !== 'Tickets').map((c) => ({ name: c.name, body: str(c.data.body) }));
  const owners = await usersById(orgId, open.map((c) => c.ownerId));
  const label = (c: (typeof open)[number]) => str(c.data.visitorName) || str(c.data.email) || str(c.data.mobile) || c.name;
  const groups: [string, typeof open][] = [
    ['Waiting for someone', open.filter((c) => str(c.data.status) === 'Waiting')],
    ['Mine', open.filter((c) => str(c.data.status) === 'Active' && c.ownerId === cu.user.id)],
    ['With colleagues', open.filter((c) => str(c.data.status) === 'Active' && c.ownerId !== cu.user.id)],
    ['With a chatbot', open.filter((c) => str(c.data.status) === 'With Chatbot')],
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <AutoRefresh seconds={8} />
      <aside className="card overflow-hidden">
        {groups.map(([title, list]) => (
          <div key={title}>
            <h2 className="border-b border-line bg-gray-50 px-3 py-1.5 text-xs font-medium text-muted">
              {title} ({list.length})
            </h2>
            <ul>
              {list.map((c) => (
                <li key={c.id}>
                  <Link href={`${base}?c=${c.id}`} className={`block border-b border-line px-3 py-2 text-sm hover:bg-gray-50 ${pick?.id === c.id ? 'bg-el-tint' : ''}`}>
                    <div className="flex justify-between gap-2">
                      <b className="truncate">{label(c)}</b>
                      <span className="text-xs text-muted">{str(c.data.channel)}</span>
                    </div>
                    <div className="truncate text-xs text-muted">
                      {transcriptLines(str(c.data.transcript)).slice(-1)[0]?.text ?? ''}
                      {c.ownerId && str(c.data.status) === 'Active' ? ` · ${owners.get(c.ownerId)?.name ?? ''}` : ''}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {!open.length && <Empty text="No open chats. They appear here as visitors write." />}
      </aside>
      <section className="card overflow-hidden">
        {pick ? (
          <>
            <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-2 text-sm">
              <Link href={`${appHref}/ChatConversation/${pick.id}`} className="font-semibold text-el hover:underline">
                {label(pick)} · {pick.name}
              </Link>
              <span className="text-xs text-muted">
                {[str(pick.data.channel), str(pick.data.status), str(pick.data.pageUrl).slice(0, 80)].filter(Boolean).join(' · ')}
              </span>
              {isId(pick.data.enquiry) && (
                <Link href={`${appHref}/Enquiry/${str(pick.data.enquiry)}`} className="text-xs text-el hover:underline">
                  Enquiry
                </Link>
              )}
              {isId(pick.data.ticket) && (
                <Link href={`${appHref}/Ticket/${str(pick.data.ticket)}`} className="text-xs text-el hover:underline">
                  Ticket
                </Link>
              )}
            </header>
            <ChatConsole key={pick.id} convoId={pick.id} lines={transcriptLines(str(pick.data.transcript)).slice(-200)} canned={canned} open={OPEN.includes(str(pick.data.status))} canReply={objectAccess(cu, 'ChatConversation').edit} />
          </>
        ) : (
          <Empty text="Choose a conversation." />
        )}
      </section>
    </div>
  );
}

async function Visitors({ cu }: { cu: CUser }) {
  const online = await onlineVisitors(cu.org.id, 30);
  const label = (v: (typeof online)[number]) => v.contact?.name ?? v.enquiry?.name ?? `Visitor from ${v.place || 'somewhere'}`;
  return (
    <Section title={`${online.length} on your website (last 30 minutes)`} hint="Pages seen and visits so far. Tick visitors to start a chat with them: the message pops up on their screen.">
      <AutoRefresh seconds={20} />
      {online.length ? (
        <>
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Visitor</th>
                <th className={TH}>Now on</th>
                <th className={THR}>Pages</th>
                <th className={TH}>Came from</th>
                <th className={TH}>Since</th>
              </tr>
            </thead>
            <tbody>
              {online.map((v) => (
                <tr key={v.vid} className="border-t border-line">
                  <td className={TD}>{label(v)}</td>
                  <td className={`${TD} max-w-64 truncate`}>{v.lastTitle || v.lastPage}</td>
                  <td className={TDR}>{v.pages}</td>
                  <td className={TD}>{v.source || v.referrer || 'Direct'}</td>
                  <td className={TD}>{new Date(v.firstAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {objectAccess(cu, 'ChatConversation').edit && (
            <div className="border-t border-line p-4">
              <VisitorMessenger visitors={online.map((v) => ({ vid: v.vid, label: label(v), detail: `${v.lastTitle || v.lastPage} · ${v.pages} pages${v.chat?.waiting ? ` · ${v.chat.waiting} waiting` : ''}` }))} send={messageVisitorsAction} />
            </div>
          )}
        </>
      ) : (
        <Empty text="Nobody on the website right now (the website script must be installed, with Website visits on in Settings → Sales)." />
      )}
    </Section>
  );
}

async function History({ cu, base, appHref, q }: { cu: CUser; base: string; appHref: string; q: string }) {
  let list = (await rawRecords(cu.org.id, 'ChatConversation', sql`${records.data}->>'status' in ('Closed', 'Missed')`, 2000)).sort((a, b) => str(b.data.startedAt).localeCompare(str(a.data.startedAt)));
  if (q) list = list.filter((c) => `${c.name} ${str(c.data.visitorName)} ${str(c.data.email)} ${str(c.data.mobile)} ${str(c.data.transcript)}`.toLowerCase().includes(q.toLowerCase()));
  const owners = await usersById(cu.org.id, list.map((c) => c.ownerId));
  return (
    <Section
      title={`${list.length} past conversations`}
      action={
        <form action={base} className="flex gap-1">
          <input type="hidden" name="view" value="history" />
          <input name="q" defaultValue={q} placeholder="Search name, email, words…" className="field-input !py-1 text-sm" aria-label="Search" />
          <button className="btn-secondary !py-1">Search</button>
        </form>
      }
    >
      {list.length ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Chat</th>
              <th className={TH}>Visitor</th>
              <th className={TH}>Channel</th>
              <th className={TH}>Operator</th>
              <th className={TH}>Started</th>
              <th className={THR}>Minutes</th>
              <th className={TH}>Status</th>
              <th className={TH}>Rating</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, 300).map((c) => (
              <tr key={c.id} className="border-t border-line">
                <td className={TD}>
                  <Link href={`${base}?c=${c.id}`} className="text-el hover:underline">
                    {c.name}
                  </Link>
                </td>
                <td className={TD}>{str(c.data.visitorName) || str(c.data.email) || '—'}</td>
                <td className={TD}>{str(c.data.channel)}</td>
                <td className={TD}>{owners.get(str(c.ownerId))?.name ?? ''}</td>
                <td className={TD}>{str(c.data.startedAt).slice(0, 16).replace('T', ' ')}</td>
                <td className={TDR}>{num(c.data.durationMinutes) || ''}</td>
                <td className={TD}>{str(c.data.status)}</td>
                <td className={TD} title={str(c.data.ratingComment)}>
                  {str(c.data.rating)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty text="No past conversations." />
      )}
      <p className="px-5 py-2 text-xs text-muted">
        <Link href={`${appHref}/ChatConversation`} className="text-el hover:underline">
          All chats as a list (filters, export)
        </Link>
      </p>
    </Section>
  );
}

async function Channels({ cu, appHref }: { cu: CUser; appHref: string }) {
  const [channels, chats] = await Promise.all([rawRecords(cu.org.id, 'LiveChatChannel', undefined, 200), rawRecords(cu.org.id, 'ChatConversation', sql`${records.data}->>'startedAt' >= ${addDays(today(), -30)}`, 50000)]);
  const origin = await siteOrigin();
  const script = `${origin}${inboundPath(cu.org.id, 'track').replace('/api/inbound/track/', '/api/track/')}`;
  return (
    <Section
      title="Channels"
      hint="Each channel has its own button, colours, greeting, chatbot and team. Put its line on the website pages it is for."
      action={
        objectAccess(cu, 'LiveChatChannel').create ? (
          <Link href={`${appHref}/LiveChatChannel/new`} className="btn-primary">
            New channel
          </Link>
        ) : undefined
      }
    >
      <ul className="divide-y divide-line">
        <li className="space-y-1 px-5 py-3 text-sm">
          <b>Default chat</b> <span className="text-xs text-muted">(Settings → Sales → Live chat)</span>
          <input readOnly value={`<script src="${script}" async></script>`} className="field-input w-full font-mono text-xs" aria-label="Default chat script" />
        </li>
        {channels.map((c) => (
          <li key={c.id} className="space-y-1 px-5 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="h-3 w-3 rounded-full" style={{ background: /^#[0-9a-f]{3,8}$/i.test(str(c.data.colour)) ? str(c.data.colour) : '#c2410c' }} />
              <Link href={`${appHref}/LiveChatChannel/${c.id}`} className="font-semibold text-el hover:underline">
                {c.name}
              </Link>
              <span className="text-xs text-muted">
                {[c.data.isActive === false ? 'Off' : 'On', isId(c.data.chatbot) ? 'with chatbot' : '', `${chats.filter((x) => x.data.liveChannel === c.id).length} chats in 30 days`].filter(Boolean).join(' · ')}
              </span>
            </div>
            <input readOnly value={`<script src="${script}?channel=${c.id}" async></script>`} className="field-input w-full font-mono text-xs" aria-label={`${c.name} script`} />
          </li>
        ))}
      </ul>
    </Section>
  );
}

async function Stats({ cu, days, base }: { cu: CUser; days: number; base: string }) {
  const s = await chatStats(cu.org.id, addDays(today(), -days));
  const ops = await usersById(cu.org.id, s.operators.map((o) => o.user));
  const channels = new Map((await rawRecords(cu.org.id, 'LiveChatChannel', undefined, 200)).map((c) => [c.id, c.name]));
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  return (
    <div className="space-y-5">
      <div className="flex gap-1 text-xs">
        {[1, 7, 30, 90].map((d) => (
          <Link key={d} href={`${base}?view=stats&days=${d}`} className={`rounded-full border px-2 py-0.5 ${days === d ? 'border-el text-el' : 'border-line'}`}>
            {d === 1 ? 'Today' : `${d} days`}
          </Link>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <Tile label="Chats" value={s.total} />
        <Tile label="Answered" value={s.answered} hint={pct(s.answered, s.total)} />
        <Tile label="Missed" value={s.missed} warn={s.missed > 0} />
        <Tile label="Bot only" value={s.botOnly} />
        <Tile label="Became enquiries" value={s.toEnquiry} />
        <Tile label="Became tickets" value={s.toTicket} />
        <Tile label="First reply (avg)" value={s.avgFirstResponse ? `${Math.round(s.avgFirstResponse)} s` : '—'} />
        <Tile label="Happy" value={pct(s.happy, s.rated)} hint={`${s.rated} rated, ${s.notRated} not`} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Operators">
          {s.operators.length ? (
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className={TH}>Operator</th>
                  <th className={THR}>Chats</th>
                  <th className={THR}>Messages</th>
                  <th className={THR}>First reply</th>
                  <th className={THR}>Length</th>
                  <th className={THR}>Happy</th>
                </tr>
              </thead>
              <tbody>
                {s.operators.map((o) => (
                  <tr key={o.user} className="border-t border-line">
                    <td className={TD}>{ops.get(o.user)?.name ?? 'Someone'}</td>
                    <td className={TDR}>{o.chats}</td>
                    <td className={TDR}>{o.messages}</td>
                    <td className={TDR}>{o.avgFirstResponse ? `${Math.round(o.avgFirstResponse)} s` : ''}</td>
                    <td className={TDR}>{o.avgDuration ? `${o.avgDuration} min` : ''}</td>
                    <td className={TDR}>{pct(o.happy, o.rated)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No answered chats in this period." />
          )}
        </Section>
        <Section title="By channel">
          <table className="w-full text-sm">
            <tbody>
              {s.channels.map((c) => (
                <tr key={c.key || 'none'} className="border-t border-line">
                  <td className={TD}>{channels.get(c.key) ?? (c.key || 'Other')}</td>
                  <td className={TDR}>{c.chats}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>
      <Section title="Recent ratings">
        {s.recentRatings.length ? (
          <ul className="divide-y divide-line">
            {s.recentRatings.map((c) => (
              <li key={c.id} className="px-5 py-2 text-sm">
                <b>{str(c.data.rating)}</b> · {str(c.data.visitorName) || c.name}
                {str(c.data.ratingComment) && <span className="text-muted"> — “{str(c.data.ratingComment)}”</span>}
              </li>
            ))}
          </ul>
        ) : (
          <Empty text="No ratings yet. Visitors get a rating link when a chat is closed." />
        )}
      </Section>
    </div>
  );
}
