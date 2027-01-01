import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { sql } from 'drizzle-orm';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { num, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { addDays, usersById } from '@/lib/service/common';
import { OPEN_TICKET } from '@/lib/service/helpdesk';
import { nowMs, today } from '@/lib/service/views';
import { Bar, Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Helpdesk' };

const VIEWS = [
  ['teams', 'Teams'],
  ['mine', 'My tickets'],
  ['sla', 'SLA'],
  ['agents', 'Agents'],
  ['ratings', 'Ratings'],
] as const;

export default function HelpdeskPage(props: PageProps<'/app/[app]/helpdesk'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Helpdesk {...props} />
    </Suspense>
  );
}

type CUser = Awaited<ReturnType<typeof requireUser>>;
const isOpen = (t: RawRecord) => OPEN_TICKET.includes(str(t.data.status));
const overdue = (t: RawRecord) => isOpen(t) && ((str(t.data.resolutionDue) && Date.parse(str(t.data.resolutionDue)) < nowMs()) || (!str(t.data.firstResponseAt) && str(t.data.firstResponseDue) && Date.parse(str(t.data.firstResponseDue)) < nowMs()));
const SCORE: Record<string, number> = { '5 - Excellent': 5, '4 - Good': 4, '3 - Average': 3, '2 - Poor': 2, '1 - Very Poor': 1 };
const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : 0);

async function Helpdesk({ params, searchParams }: PageProps<'/app/[app]/helpdesk'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Ticket').read) notFound();
  const appHref = `/app/${app}`;
  const base = `${appHref}/helpdesk`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'teams';
  const days = Math.min(365, Math.max(7, num(one(sp.days)) || 30));
  const since = new Date(nowMs() - days * 86400000).toISOString();
  const tickets = await rawRecords(cu.org.id, 'Ticket', sql`(${records.data}->>'status' not in ('Resolved', 'Closed') or coalesce(${records.data}->>'resolvedAt', '') >= ${since})`, 50000);
  const teams = await rawRecords(cu.org.id, 'HelpdeskTeam', undefined, 200);
  return (
    <div className="space-y-5">
      <Head
        title="Helpdesk"
        text="Tickets from email, the portal, chat, WhatsApp and phone; assigned by team, tracked against SLAs, rated by customers."
        action={
          <div className="flex flex-wrap gap-2">
            {objectAccess(cu, 'Ticket').create && (
              <Link href={`${appHref}/Ticket/new`} className="btn-primary">
                New ticket
              </Link>
            )}
            <Link href={`${appHref}/HelpdeskTeam`} className="btn-secondary phone:hidden">
              Teams
            </Link>
            <Link href={`${appHref}/SlaPolicy`} className="btn-secondary phone:hidden">
              SLA policies
            </Link>
            <Link href={`${appHref}/TicketStageMessage`} className="btn-secondary phone:hidden">
              Stage messages
            </Link>
          </div>
        }
      />
      <Tabs base={base} views={VIEWS} current={view} label="Helpdesk views" />
      {view !== 'teams' && view !== 'mine' && (
        <div className="flex gap-1 text-xs">
          {[7, 30, 90, 365].map((d) => (
            <Link key={d} href={`${base}?view=${view}&days=${d}`} className={`rounded-full border px-2 py-0.5 ${days === d ? 'border-el text-el' : 'border-line'}`}>
              Resolved in {d} days
            </Link>
          ))}
        </div>
      )}
      {view === 'teams' && <Teams appHref={appHref} tickets={tickets} teams={teams} />}
      {view === 'mine' && <Mine cu={cu} appHref={appHref} tickets={tickets.filter((t) => t.ownerId === cu.user.id && isOpen(t))} />}
      {view === 'sla' && <Sla cu={cu} appHref={appHref} tickets={tickets} teams={teams} />}
      {view === 'agents' && <Agents cu={cu} tickets={tickets} />}
      {view === 'ratings' && <Ratings cu={cu} appHref={appHref} tickets={tickets} />}
    </div>
  );
}

function TicketTable({ appHref, list, owners }: { appHref: string; list: RawRecord[]; owners?: Map<string, { name: string }> }) {
  return (
    <table className="w-full text-sm">
      <thead className="bg-gray-50">
        <tr>
          <th className={TH}>Ticket</th>
          <th className={TH}>Subject</th>
          <th className={TH}>Priority</th>
          <th className={TH}>Status</th>
          {owners && <th className={TH}>Agent</th>}
          <th className={TH}>Due</th>
        </tr>
      </thead>
      <tbody>
        {list.map((t) => (
          <tr key={t.id} className="border-t border-line">
            <td className={TD}>
              <Link href={`${appHref}/Ticket/${t.id}`} className="text-el hover:underline">
                {t.name}
              </Link>
            </td>
            <td className={`${TD} max-w-80 truncate`}>{str(t.data.subject)}</td>
            <td className={`${TD} ${['High', 'Critical'].includes(str(t.data.priority)) ? 'font-medium text-red-700' : ''}`}>{str(t.data.priority)}</td>
            <td className={TD}>{str(t.data.status)}</td>
            {owners && <td className={TD}>{owners.get(str(t.ownerId))?.name ?? ''}</td>}
            <td className={`${TD} ${overdue(t) ? 'font-medium text-red-700' : ''}`}>{str(t.data.resolutionDue).slice(0, 16).replace('T', ' ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Teams({ appHref, tickets, teams }: { appHref: string; tickets: RawRecord[]; teams: RawRecord[] }) {
  const open = tickets.filter(isOpen);
  const all = [...teams.filter((t) => t.data.isActive !== false), { id: '', name: 'No team', ownerId: null, data: {} } as RawRecord];
  const now = today();
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-5">
        <Tile label="Open tickets" value={open.length} />
        <Tile label="Not assigned" value={open.filter((t) => str(t.data.status) === 'New').length} warn={open.some((t) => str(t.data.status) === 'New')} />
        <Tile label="Urgent" value={open.filter((t) => ['High', 'Critical'].includes(str(t.data.priority))).length} />
        <Tile label="Past SLA" value={open.filter(overdue).length} warn={open.some(overdue)} href="?view=sla" />
        <Tile label="Resolved today" value={tickets.filter((t) => str(t.data.resolvedAt).slice(0, 10) === now).length} />
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {all.map((team) => {
          const mine = open.filter((t) => str(t.data.team) === team.id);
          if (!team.id && !mine.length) return null;
          const statuses = OPEN_TICKET.map((s) => [s, mine.filter((t) => str(t.data.status) === s).length] as const).filter(([, n]) => n);
          return (
            <section key={team.id || 'none'} className="card p-4 text-sm">
              <div className="flex items-baseline justify-between">
                {team.id ? (
                  <Link href={`${appHref}/HelpdeskTeam/${team.id}`} className="font-semibold text-el hover:underline">
                    {team.name}
                  </Link>
                ) : (
                  <b>{team.name}</b>
                )}
                <span className="text-xs text-muted">{str(team.data.inboxEmail)}</span>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div>
                  <div className="text-xl font-semibold">{mine.length}</div>
                  <div className="text-xs text-muted">open</div>
                </div>
                <div>
                  <div className={`text-xl font-semibold ${mine.some(overdue) ? 'text-red-700' : ''}`}>{mine.filter(overdue).length}</div>
                  <div className="text-xs text-muted">past SLA</div>
                </div>
                <div>
                  <div className="text-xl font-semibold">{mine.filter((t) => ['High', 'Critical'].includes(str(t.data.priority))).length}</div>
                  <div className="text-xs text-muted">urgent</div>
                </div>
              </div>
              <ul className="mt-3 space-y-0.5 text-xs">
                {statuses.map(([s, n]) => (
                  <li key={s} className="flex justify-between">
                    <span>{s}</span>
                    <span className="tabular-nums">{n}</span>
                  </li>
                ))}
              </ul>
              <Link href={`${appHref}/Ticket`} className="mt-3 inline-block text-xs text-el hover:underline">
                All tickets
              </Link>
            </section>
          );
        })}
      </div>
    </div>
  );
}

async function Mine({ cu, appHref, tickets }: { cu: CUser; appHref: string; tickets: RawRecord[] }) {
  const list = tickets.sort((a, b) => str(a.data.resolutionDue || '9').localeCompare(str(b.data.resolutionDue || '9')));
  return (
    <Section title={`${list.length} open tickets assigned to you`} hint="Soonest due first. Red: past its SLA.">
      {list.length ? <TicketTable appHref={appHref} list={list} /> : <Empty text={`Nothing open for you, ${cu.user.name.split(' ')[0]}.`} />}
    </Section>
  );
}

async function Sla({ cu, appHref, tickets, teams }: { cu: CUser; appHref: string; tickets: RawRecord[]; teams: RawRecord[] }) {
  const policies = await rawRecords(cu.org.id, 'SlaPolicy', undefined, 200);
  const withSla = tickets.filter((t) => str(t.data.resolutionDue));
  const done = withSla.filter((t) => !isOpen(t));
  const met = done.filter((t) => !t.data.slaBreached);
  const late = tickets.filter(overdue);
  const owners = await usersById(cu.org.id, late.map((t) => t.ownerId));
  const firstMet = tickets.filter((t) => str(t.data.firstResponseDue) && str(t.data.firstResponseAt));
  const rate = (l: RawRecord[]) => {
    const d = l.filter((t) => str(t.data.resolutionDue) && !isOpen(t));
    return d.length ? Math.round((d.filter((t) => !t.data.slaBreached).length / d.length) * 100) : null;
  };
  const rows: [string, RawRecord[]][] = [
    ...teams.map((t) => [t.name, tickets.filter((x) => x.data.team === t.id)] as [string, RawRecord[]]),
    ...['Critical', 'High', 'Medium', 'Low'].map((p) => [`Priority: ${p}`, tickets.filter((x) => str(x.data.priority) === p)] as [string, RawRecord[]]),
    ...[...new Set(tickets.map((t) => str(t.data.ticketType)).filter(Boolean))].map((k) => [`Type: ${k}`, tickets.filter((x) => str(x.data.ticketType) === k)] as [string, RawRecord[]]),
  ];
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-4">
        <Tile label="Resolved within SLA" value={done.length ? `${Math.round((met.length / done.length) * 100)}%` : '—'} hint={`${done.length} resolved with an SLA`} />
        <Tile label="First reply in time" value={firstMet.length ? `${Math.round((firstMet.filter((t) => str(t.data.firstResponseAt) <= str(t.data.firstResponseDue)).length / firstMet.length) * 100)}%` : '—'} />
        <Tile label="Open past SLA" value={late.length} warn={late.length > 0} />
        <Tile label="SLA policies" value={policies.filter((p) => p.data.isActive !== false).length} />
      </div>
      <Section title="SLA success" hint="Share of resolved tickets resolved before their deadline, by team, priority and type.">
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Group</th>
              <th className={THR}>Tickets</th>
              <th className={THR}>Open</th>
              <th className={TH}>Within SLA</th>
            </tr>
          </thead>
          <tbody>
            {rows
              .filter(([, l]) => l.length)
              .map(([k, l]) => {
                const r = rate(l);
                return (
                  <tr key={k} className="border-t border-line">
                    <td className={TD}>{k}</td>
                    <td className={TDR}>{l.length}</td>
                    <td className={TDR}>{l.filter(isOpen).length}</td>
                    <td className={`${TD} w-64`}>
                      {r === null ? (
                        <span className="text-xs text-muted">—</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="flex-1">
                            <Bar pct={r} colour={r >= 90 ? '#059669' : r >= 70 ? '#d97706' : '#dc2626'} />
                          </div>
                          <span className="w-10 text-right tabular-nums">{r}%</span>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </Section>
      <Section title="Open tickets past their SLA">{late.length ? <TicketTable appHref={appHref} list={late} owners={owners} /> : <Empty text="None. Well done." />}</Section>
    </div>
  );
}

async function Agents({ cu, tickets }: { cu: CUser; tickets: RawRecord[] }) {
  const [agents, sheets] = await Promise.all([rawRecords(cu.org.id, 'HelpdeskAgent', undefined, 1000), rawRecords(cu.org.id, 'Timesheet', sql`coalesce(${records.data}->>'ticket', '') <> '' and ${records.data}->>'workDate' >= ${addDays(today(), -30)}`, 50000)]);
  const ids = [...new Set([...tickets.map((t) => t.ownerId), ...agents.map((a) => a.data.user)].filter(Boolean) as string[])];
  const users = await usersById(cu.org.id, ids);
  return (
    <Section title="Agents" hint="Open load against each agent's limit (Support Team → agents), tickets resolved, ratings and hours logged on tickets (30 days).">
      {ids.length ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Agent</th>
              <th className={THR}>Open</th>
              <th className={THR}>Limit</th>
              <th className={THR}>Resolved</th>
              <th className={THR}>Past SLA</th>
              <th className={THR}>Avg rating</th>
              <th className={THR}>Hours on tickets</th>
            </tr>
          </thead>
          <tbody>
            {ids.map((u) => {
              const mine = tickets.filter((t) => t.ownerId === u);
              const limits = agents.filter((a) => a.data.user === u).map((a) => num(a.data.maxOpen)).filter(Boolean);
              const open = mine.filter(isOpen).length;
              const limit = limits.length ? Math.min(...limits) : 0;
              const ratings = mine.map((t) => SCORE[str(t.data.satisfaction)]).filter(Boolean);
              const hours = sheets.filter((s) => s.data.user === u).reduce((a, s) => a + num(s.data.hours), 0);
              return (
                <tr key={u} className="border-t border-line">
                  <td className={TD}>{users.get(u)?.name ?? 'Someone'}</td>
                  <td className={`${TDR} ${limit && open >= limit ? 'font-semibold text-red-700' : ''}`}>{open}</td>
                  <td className={TDR}>{limit || ''}</td>
                  <td className={TDR}>{mine.filter((t) => !isOpen(t)).length}</td>
                  <td className={TDR}>{mine.filter(overdue).length || ''}</td>
                  <td className={TDR}>{ratings.length ? `${avg(ratings)} / 5` : ''}</td>
                  <td className={TDR}>{Math.round(hours * 10) / 10 || ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <Empty text="No agents or assigned tickets yet." />
      )}
    </Section>
  );
}

async function Ratings({ cu, appHref, tickets }: { cu: CUser; appHref: string; tickets: RawRecord[] }) {
  const rated = tickets.filter((t) => SCORE[str(t.data.satisfaction)]).sort((a, b) => str(b.data.resolvedAt).localeCompare(str(a.data.resolvedAt)));
  const owners = await usersById(cu.org.id, rated.map((t) => t.ownerId));
  const counts = [5, 4, 3, 2, 1].map((n) => [n, rated.filter((t) => SCORE[str(t.data.satisfaction)] === n).length] as const);
  const resolved = tickets.filter((t) => !isOpen(t)).length;
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <Tile label="Average rating" value={rated.length ? `${avg(rated.map((t) => SCORE[str(t.data.satisfaction)]))} / 5` : '—'} />
        <Tile label="Rated" value={rated.length} hint={resolved ? `${Math.round((rated.length / resolved) * 100)}% of resolved` : undefined} />
        <Tile label="Happy (4–5)" value={rated.length ? `${Math.round((rated.filter((t) => SCORE[str(t.data.satisfaction)] >= 4).length / rated.length) * 100)}%` : '—'} />
      </div>
      <Section title="Spread">
        <div className="space-y-1 p-5 text-sm">
          {counts.map(([n, c]) => (
            <div key={n} className="flex items-center gap-3">
              <span className="w-16">{'★'.repeat(n)}</span>
              <div className="flex-1">
                <Bar pct={rated.length ? (c / rated.length) * 100 : 0} colour={n >= 4 ? '#059669' : n === 3 ? '#d97706' : '#dc2626'} />
              </div>
              <span className="w-8 text-right tabular-nums">{c}</span>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Latest ratings">
        {rated.length ? (
          <ul className="divide-y divide-line">
            {rated.slice(0, 50).map((t) => (
              <li key={t.id} className="px-5 py-2 text-sm">
                <Link href={`${appHref}/Ticket/${t.id}`} className="text-el hover:underline">
                  {t.name}
                </Link>{' '}
                <b>{str(t.data.satisfaction)}</b> · {owners.get(str(t.ownerId))?.name ?? ''}
                {str(t.data.ratingComment) && <span className="text-muted"> — “{str(t.data.ratingComment)}”</span>}
              </li>
            ))}
          </ul>
        ) : (
          <Empty text="No ratings yet. Turn on “Ask for a rating” on a support team: customers get a link when their ticket is resolved." />
        )}
      </Section>
    </div>
  );
}
