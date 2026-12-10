import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { isId, num, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { formatDateIN } from '@/lib/india';
import { addDays } from '@/lib/inventory/stock';
import { addMonthsTo, eachDay, employeeOfUser, employees, holidayDays, isCurrent, isHr, monthEnd, monthLabel, teamBelow, weekday } from '@/lib/hr/common';
import { balances, leaveCalendar } from '@/lib/hr/leave';
import { todayIn } from '@/lib/hr/attendance';
import { Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Time Off' };

const VIEWS = [
  ['overview', 'Overview'],
  ['team', 'Calendar'],
  ['year', 'My year'],
  ['holidays', 'Holidays & blocked days'],
] as const;

export default function TimeOffPage(props: PageProps<'/app/[app]/timeoff'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <TimeOff {...props} />
    </Suspense>
  );
}

async function TimeOff({ params, searchParams }: PageProps<'/app/[app]/timeoff'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'LeaveRequest').read) notFound();
  const orgId = cu.org.id;
  const appHref = `/app/${app}`;
  const base = `${appHref}/timeoff`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'overview';
  const today = todayIn(cu);
  const hr = isHr(cu);
  const all = (await employees(orgId)).filter((e) => isCurrent(e, today));
  const me = await employeeOfUser(orgId, cu.user.id);
  const types = new Map((await rawRecords(orgId, 'LeaveType', undefined, 200)).map((t) => [t.id, t]));
  const deps = await rawRecords(orgId, 'Department', undefined, 500);
  const dep = isId(one(sp.department)) ? one(sp.department) : '';
  // Managers see their team; HR and everyone else with access see everyone (filtered by department).
  const team = me && !hr ? teamBelow(all, me.id) : [];
  const people = (hr || !team.length ? all : [me!, ...team]).filter((e) => !dep || e.data.department === dep);
  const nameOf = (id: unknown) => all.find((e) => e.id === id)?.name ?? '';
  const colour = (t: RawRecord | undefined) => str(t?.data.colour) || '#2563eb';

  const depFilter = (
    <form className="flex items-center gap-2" action={base}>
      <input type="hidden" name="view" value={view} />
      {view === 'team' && <input type="hidden" name="month" value={one(sp.month)} />}
      <select name="department" defaultValue={dep} className="field-input w-auto" aria-label="Department">
        <option value="">All departments</option>
        {deps.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </select>
      <button className="btn-secondary">Show</button>
    </form>
  );

  let body: React.ReactNode = null;
  if (view === 'overview') {
    const weekEnd = addDays(today, 6);
    const cal = await leaveCalendar(orgId, today, weekEnd);
    const ids = new Set(people.map((e) => e.id));
    const offToday = cal.filter((c) => ids.has(c.employee) && c.request.data.status === 'Approved' && c.days.includes(today));
    const thisWeek = cal.filter((c) => ids.has(c.employee) && c.request.data.status === 'Approved' && !c.days.includes(today));
    const pending = (await rawRecords(orgId, 'LeaveRequest', undefined, 5000)).filter((r) => r.data.status === 'Submitted' && ids.has(str(r.data.employee)));
    const allocs = hr ? (await rawRecords(orgId, 'LeaveAllocation', undefined, 5000)).filter((a) => a.data.status === 'Requested') : [];
    const hol = await holidayDays(orgId, today, addDays(today, 60));
    const next = [...hol.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(0, 6);
    body = (
      <>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label="Off today" value={offToday.length} hint={`of ${people.length}`} />
          <Tile label="Off later this week" value={thisWeek.length} />
          <Tile label="Waiting for approval" value={pending.length} href={`${appHref}/LeaveRequest`} warn={pending.length > 0} />
          {hr && <Tile label="Allocation requests" value={allocs.length} href={`${appHref}/LeaveAllocation`} warn={allocs.length > 0} />}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Section title="Who’s off">
            {offToday.length + thisWeek.length ? (
              <table className="w-full text-sm">
                <tbody className="divide-y divide-line">
                  {[...offToday, ...thisWeek].map((c) => (
                    <tr key={c.request.id}>
                      <td className={TD}>
                        <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: colour(c.type ?? undefined) }} />
                        {nameOf(c.employee)}
                      </td>
                      <td className={`${TD} text-xs text-muted`}>
                        {str(c.type?.data.badge)} {c.type?.name}
                      </td>
                      <td className={TD}>
                        {formatDateIN(c.request.data.fromDate)}
                        {str(c.request.data.toDate) !== str(c.request.data.fromDate) ? ` – ${formatDateIN(c.request.data.toDate)}` : ''}
                      </td>
                      <td className={`${TD} text-xs`}>{c.days.includes(today) ? 'today' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty text="Everyone is in this week." />
            )}
          </Section>
          <Section title="Waiting for approval">
            {pending.length ? (
              <table className="w-full text-sm">
                <tbody className="divide-y divide-line">
                  {pending.map((r) => (
                    <tr key={r.id}>
                      <td className={TD}>
                        <Link className="text-el hover:underline" href={`${appHref}/LeaveRequest/${r.id}`}>
                          {nameOf(r.data.employee) || r.name}
                        </Link>
                      </td>
                      <td className={`${TD} text-xs text-muted`}>{types.get(str(r.data.leaveType))?.name}</td>
                      <td className={TD}>{formatDateIN(r.data.fromDate)}</td>
                      <td className={TDR}>{num(r.data.durationDays) || ''} d</td>
                      <td className={`${TD} text-xs text-muted`}>{str(r.data.approvalStage) === 'HR' ? 'HR' : 'Manager'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty text="Nothing pending." />
            )}
          </Section>
        </div>
        <Section title="Coming up" hint="Public holidays and days no time off can be taken, next 60 days">
          {next.length ? (
            <ul className="divide-y divide-line text-sm">
              {next.map(([d, hs]) => (
                <li key={d} className="px-5 py-2">
                  {formatDateIN(d)} · {hs.map((h) => `${h.name}${h.type === 'No Time Off Day' ? ' (no time off)' : h.type === 'Restricted Holiday' ? ' (optional)' : ''}`).join(', ')}
                </li>
              ))}
            </ul>
          ) : (
            <Empty text="None in the next 60 days." />
          )}
        </Section>
      </>
    );
  } else if (view === 'team') {
    const month = /^\d{4}-\d{2}$/.test(one(sp.month)) ? one(sp.month) : today.slice(0, 7);
    const from = `${month}-01`;
    const to = monthEnd(from);
    const days = [...eachDay(from, to)];
    const cal = await leaveCalendar(orgId, from, to);
    const hol = await holidayDays(orgId, from, to);
    const nav = (n: number) => `${base}?view=team&month=${addMonthsTo(month, n)}${dep ? `&department=${dep}` : ''}`;
    body = (
      <Section
        title={monthLabel(month)}
        hint="Approved time off in colour, pending striped; public holidays and blocked days in the header"
        action={
          <span className="flex gap-2 text-sm">
            <Link className="btn-secondary" href={nav(-1)} aria-label="Previous month" title="Previous month">
              ‹
            </Link>
            <Link className="btn-secondary" href={nav(1)} aria-label="Next month" title="Next month">
              ›
            </Link>
          </span>
        }
      >
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th className="sticky left-0 bg-white px-2 py-1 text-left font-medium text-muted">Employee</th>
              {days.map((d) => {
                const h = hol.get(d) ?? [];
                const blocked = h.some((x) => x.type === 'No Time Off Day');
                return (
                  <th key={d} title={h.map((x) => x.name).join(', ')} className={`min-w-6 px-0.5 py-1 text-center font-normal ${weekday(d) >= 5 ? 'bg-gray-50 text-muted' : ''} ${h.length ? (blocked ? 'bg-red-100' : 'bg-violet-100') : ''} ${d === today ? 'ring-1 ring-el' : ''}`}>
                    {Number(d.slice(8))}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {people.map((e) => {
              const mine = cal.filter((c) => c.employee === e.id);
              return (
                <tr key={e.id} className="border-t border-line">
                  <td className="sticky left-0 whitespace-nowrap bg-white px-2 py-1">{e.name}</td>
                  {days.map((d) => {
                    const c = mine.find((x) => x.days.includes(d));
                    const approved = c?.request.data.status === 'Approved';
                    return (
                      <td key={d} className={`h-6 ${weekday(d) >= 5 ? 'bg-gray-50' : ''}`} title={c ? `${c.type?.name ?? 'Time off'} (${str(c.request.data.status)})` : undefined}>
                        {c && (
                          <Link href={`${appHref}/LeaveRequest/${c.request.id}`} className="block h-4 rounded-sm" style={approved ? { background: colour(c.type ?? undefined) } : { background: `repeating-linear-gradient(45deg, ${colour(c.type ?? undefined)}, ${colour(c.type ?? undefined)} 3px, transparent 3px, transparent 6px)` }} />
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!people.length && <Empty text="No one to show." />}
        <p className="flex flex-wrap gap-3 border-t border-line px-5 py-2 text-xs text-muted">
          {[...types.values()]
            .filter((t) => t.data.isActive !== false)
            .map((t) => (
              <span key={t.id} className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: colour(t) }} /> {t.name}
              </span>
            ))}
        </p>
      </Section>
    );
  } else if (view === 'year') {
    if (!me) body = <Empty text="Your user isn’t linked to an employee yet." />;
    else {
      const year = /^\d{4}$/.test(one(sp.year)) ? one(sp.year) : today.slice(0, 4);
      const cal = (await leaveCalendar(orgId, `${year}-01-01`, `${year}-12-31`)).filter((c) => c.employee === me.id);
      const hol = await holidayDays(orgId, `${year}-01-01`, `${year}-12-31`);
      const bal = await balances(orgId, me.id, today);
      body = (
        <>
          <div className="flex flex-wrap gap-3">
            {bal.map((b) => (
              <div key={b.type.id} className="card min-w-44 border-l-4 px-3 py-2 text-sm" style={{ borderLeftColor: colour(b.type) }}>
                <div className="font-medium">
                  {str(b.type.data.badge)} {b.type.name}
                </div>
                <div className="text-xs text-muted">
                  {b.limited ? `${b.allocated} allocated · ${b.taken} taken · ${b.planned} planned · ${b.left} left` : `${b.taken} taken · ${b.planned} planned`}
                  {b.expires ? ` · expires ${formatDateIN(b.expires)}` : ''}
                </div>
              </div>
            ))}
          </div>
          <Section title={`${year}`} action={<span className="flex gap-2"><Link className="btn-secondary" href={`${base}?view=year&year=${Number(year) - 1}`} aria-label="Previous year" title="Previous year">‹</Link><Link className="btn-secondary" href={`${base}?view=year&year=${Number(year) + 1}`} aria-label="Next year" title="Next year">›</Link></span>}>
            <div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).map((m) => {
                const first = `${m}-01`;
                const days = [...eachDay(first, monthEnd(first))];
                return (
                  <div key={m}>
                    <div className="mb-1 text-sm font-medium">{monthLabel(m)}</div>
                    <div className="grid grid-cols-7 gap-0.5 text-center text-[10px]">
                      {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
                        <span key={i} className="text-muted">
                          {d}
                        </span>
                      ))}
                      {Array.from({ length: weekday(first) }, (_, i) => (
                        <span key={`b${i}`} />
                      ))}
                      {days.map((d) => {
                        const c = cal.find((x) => x.days.includes(d));
                        const h = hol.get(d);
                        return (
                          <span key={d} title={c ? `${c.type?.name} (${str(c.request.data.status)})` : h?.map((x) => x.name).join(', ')} className={`rounded py-0.5 ${d === today ? 'ring-1 ring-el' : ''} ${weekday(d) >= 5 ? 'text-muted' : ''} ${h ? 'bg-violet-100' : ''}`} style={c ? { background: colour(c.type ?? undefined), color: '#fff', opacity: c.request.data.status === 'Approved' ? 1 : 0.5 } : undefined}>
                            {Number(d.slice(8))}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </Section>
        </>
      );
    }
  } else {
    const year = today.slice(0, 4);
    const list = (await rawRecords(orgId, 'PublicHoliday', undefined, 1000)).filter((h) => str(h.data.holidayDate) >= `${year}-01-01`).sort((a, b) => str(a.data.holidayDate).localeCompare(str(b.data.holidayDate)));
    body = (
      <Section title="Public holidays and blocked days" hint="Holidays aren’t counted as time off; on blocked days no time off can be requested" action={objectAccess(cu, 'PublicHoliday').create ? <Link className="btn-secondary" href={`${appHref}/PublicHoliday/new`}>Add</Link> : undefined}>
        {list.length ? (
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH}>Date</th>
                <th className={TH}>Name</th>
                <th className={TH}>Type</th>
                <th className={TH}>Department</th>
                <th className={THR}>Days</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.map((h) => (
                <tr key={h.id}>
                  <td className={TD}>{formatDateIN(h.data.holidayDate)}</td>
                  <td className={TD}>
                    <Link className="text-el hover:underline" href={`${appHref}/PublicHoliday/${h.id}`}>
                      {h.name}
                    </Link>
                  </td>
                  <td className={`${TD} text-xs`}>{str(h.data.dayType)}</td>
                  <td className={`${TD} text-xs text-muted`}>{isId(h.data.department) ? (deps.find((d) => d.id === h.data.department)?.name ?? '') : 'Everyone'}</td>
                  <td className={TDR}>{[...eachDay(str(h.data.holidayDate), str(h.data.toDate) || str(h.data.holidayDate))].length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty text="No holidays entered for this year." />
        )}
      </Section>
    );
  }

  return (
    <div className="space-y-4">
      <Head title="Time Off" text="Who’s off, what is waiting for approval, the team calendar and your own year." action={view === 'overview' || view === 'team' ? depFilter : undefined} />
      <Tabs base={base} views={VIEWS} current={view} label="Time off views" />
      {body}
    </div>
  );
}
