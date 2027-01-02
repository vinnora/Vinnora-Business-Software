import Link from 'next/link';
import { Fragment, isValidElement, Suspense } from 'react';
import { AlertTriangle, ArrowRight, Box, CalendarClock, CheckCircle2, Clock, Download, FileSpreadsheet, Flame, PhoneCall, Send, SlidersHorizontal, TrendingUp, Users } from 'lucide-react';
import { HomeTrendCard } from '@/components/home/home-trend';
import { DesktopNote } from '@/components/mobile/desktop-only';
import { PeriodFilter } from '@/components/home/period-filter';
import { resolvePeriod } from '@/lib/fleet/period';
import { HealthCards, ToneMetric, TONES } from '@/components/home/home-colour';
import { HomeCustomizer } from '@/components/home/home-customizer';
import { ComponentCard } from '@/components/dashboard/component-card';
import { runComponent } from '@/lib/dashboard/engine';
import { STANDARD_COMPONENTS } from '@/lib/dashboard/standard';
import { isTileView } from '@/lib/dashboard/types';
import { objectInApp } from '@/lib/app-scope';
import type { HomeLayout } from '@/lib/db/schema';
import { subscribedApps } from '@/lib/pricing';
import { Pangolin } from '@/components/mascot/pangolin-mood';
import { appHome, crmExtras, salesTrend, type HomeList, type HomeTone } from '@/lib/home/app-home';
import { ObjectIcon } from '@/components/icons';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { homeData, type HomeItem } from '@/lib/crm/home';
import { objectAccess } from '@/lib/data/access';
import { listRecords } from '@/lib/data/records';
import { dueReminders, type Reminder } from '@/lib/crm/reminders';
import { dateFromToday, formatDateIN, formatDateTimeIN, formatINRShort } from '@/lib/india';
import { getApp, listObjects } from '@/lib/metadata/queries';
import { CRM_APP } from '@/lib/metadata/standard-objects';

export default function AppHome(props: PageProps<'/app/[app]'>) {
  return (
    <Suspense
      fallback={
        <div className="grid h-64 place-items-center text-center text-sm text-muted">
          <div>
            <Pangolin mood="eating" size={120} />
            <p className="mt-1">Crunching your numbers…</p>
          </div>
        </div>
      }
    >
      <Home {...props} />
    </Suspense>
  );
}

/** Objects whose numbers the sales & service dashboard shows (src/lib/crm/home.ts). */
const DASHBOARD_OBJECTS = ['Enquiry', 'Deal', 'Invoice', 'Ticket'];
const PAGE_TABS = new Set(['home', 'forecast', 'statements', 'scan', 'expenses', 'calls', 'analysis', 'inventory', 'barcode', 'manufacturing', 'shopfloor', 'myspace', 'hr', 'timeoff', 'payroll', 'mailings', 'audience', 'social', 'whatsapp']);

/** How many records of an object this user can see (for the app's record tiles). */
async function countOf(cu: Awaited<ReturnType<typeof requireUser>>, api: string): Promise<number | null> {
  try {
    return (await listRecords(cu, api, { pageSize: 1 })).total;
  } catch {
    return null;
  }
}

function greeting(timeZone: string) {
  const h = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function Metric({ href, label, value, sub, alert }: { href: string; label: string; value: string; sub?: string; alert?: boolean }) {
  // Coloured the same way on every home: red needs attention, green is money, blue is information.
  return <ToneMetric m={{ key: label, href, label, value, sub, alert, tone: alert ? 'red' : value.startsWith('₹') ? 'green' : 'blue' }} />;
}

/** One component of the dashboard, for arranging: "m:…" a number tile, "l:…" a list, "x:…" one the user added. */
interface Piece {
  key: string;
  label: string;
  node: React.ReactNode;
}
const labelOf = (el: React.ReactElement) => {
  const p = el.props as { label?: string; title?: string; m?: { label: string }; list?: { title: string } };
  return p.label ?? p.m?.label ?? p.list?.title ?? p.title ?? String(el.key);
};
const pieces = (prefix: string, nodes: React.ReactNode[]): Piece[] => nodes.flat().filter(isValidElement).map((el) => ({ key: `${prefix}:${el.key}`, label: labelOf(el), node: el }));
/** The user's order first, then anything new in its standard place. `all` keeps the hidden ones (for the customiser). */
function arrange(list: Piece[], layout: HomeLayout | undefined, all = false): Piece[] {
  if (!layout) return list;
  const at = (k: string) => (layout.order.indexOf(k) < 0 ? 1e6 : layout.order.indexOf(k));
  return list
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => all || !layout.hidden.includes(p.key))
    .sort((a, b) => at(a.p.key) - at(b.p.key) || a.i - b.i)
    .map(({ p }) => p);
}

function Panel({ title, icon: Icon, href, empty, children }: { title: string; icon: typeof Flame; href?: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section className="card flex flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <Icon className="h-4 w-4 text-el" />
        <h2 className="text-sm font-semibold">{title}</h2>
        {href && (
          <Link href={href} className="ml-auto text-xs text-el hover:underline">
            View all
          </Link>
        )}
      </div>
      {children.length ? <ul className="divide-y divide-line">{children}</ul> : <p className="px-4 py-6 text-center text-sm text-muted">{empty}</p>}
    </section>
  );
}

function Row({ href, item, right, tone }: { href: string; item: HomeItem; right?: string; tone?: HomeTone }) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50">
        {tone && <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${TONES[tone].solid}`} aria-hidden />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{item.name || '(no name)'}</span>
          {item.detail && <span className="block truncate text-xs text-muted">{item.detail}</span>}
        </span>
        {right && <span className={`shrink-0 text-xs tabular-nums ${tone ? `rounded-full px-2 py-0.5 font-medium ${TONES[tone].pill}` : item.tone === 'late' ? 'font-medium text-red-600' : 'text-muted'}`}>{right}</span>}
      </Link>
    </li>
  );
}

const LIST_ICONS = { alert: AlertTriangle, clock: Clock, calendar: CalendarClock, trend: TrendingUp, users: Users, box: Box, send: Send, check: CheckCircle2 } as const;

function ListPanel({ list }: { list: HomeList }) {
  const title = list.total !== undefined && list.total > list.rows.length ? `${list.title} (${list.total})` : list.title;
  return (
    <Panel title={title} icon={LIST_ICONS[list.icon]} href={list.href} empty={list.empty}>
      {list.rows.map((r) => (
        <Row key={r.id} href={r.href} item={{ id: r.id, object: '', name: r.name, detail: r.detail ?? '', ...(r.late ? { tone: 'late' as const } : {}) }} right={r.right} tone={r.tone ?? (r.late ? 'red' : undefined)} />
      ))}
    </Panel>
  );
}

/** Time of day for a reminder today in the company's time zone, e.g. "3:30 pm". */
const timeIN = (iso: string, tz: string | null | undefined) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: tz || 'Asia/Kolkata' });

function FollowUpRow({ base, r, tz }: { base: string; r: Reminder; tz: string | null | undefined }) {
  return (
    <Row
      href={r.related ? `${base}/${r.related.object}/${r.related.id}` : `${base}/FollowUp/${r.id}`}
      item={{ id: r.id, object: 'FollowUp', name: r.name, detail: r.type ?? '', ...(r.overdue ? { tone: 'late' as const } : {}) }}
      right={r.overdue ? `Due ${formatDateIN(r.dueDate)}` : r.remindAt ? timeIN(r.remindAt, tz) : 'Today'}
    />
  );
}

async function Home({ params, searchParams }: PageProps<'/app/[app]'>) {
  const { app: appName } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  const app = await getApp(cu.org.id, appName);
  if (!app) return null;
  const base = `/app/${app.apiName}`;
  const inApp = (k: string) => app.navItems.includes(k);
  const objs = new Map((await listObjects(cu.org.id)).map((o) => [o.apiName, o]));
  // The sales & service numbers only for apps that show those objects; every app gets its own record tiles.
  const own = await appHome(cu, app.apiName, base, { period: sp.period, from: sp.from, to: sp.to });
  // The dashboard's period (Today, This week, …): none chosen leaves every chart on its own period.
  const dash = typeof sp.period === 'string' && sp.period ? resolvePeriod({ period: sp.period, from: sp.from, to: sp.to }, dateFromToday(cu.org.timezone, 0)) : null;
  const span = dash ? { from: dash.from, to: dash.to } : undefined;
  const phrase = dash?.phrase ?? 'this month';
  const d = !own && DASHBOARD_OBJECTS.some(inApp) ? await homeData(cu, span) : null;
  const trend = own ? own.trend : app.apiName === CRM_APP && objectAccess(cu, 'Deal').read ? await salesTrend(cu) : null;
  const reminders = !d && objectAccess(cu, 'FollowUp').read ? await dueReminders(cu, 6) : null;
  // Win rate, pipeline by stage, top sellers, service levels and enquiry sources for the sales & service apps.
  const extras = d ? await crmExtras(cu, base, inApp) : null;
  // Record counts only for the admin's own apps, which have no dashboard of their own.
  const tileObjects = own || app.isStandard ? [] : app.navItems.filter((k) => !PAGE_TABS.has(k) && !DASHBOARD_OBJECTS.includes(k) && objs.has(k) && objectAccess(cu, k).read).slice(0, 12);
  const tiles = await Promise.all(tileObjects.map(async (k) => ({ key: k, obj: objs.get(k)!, count: await countOf(cu, k) })));
  const firstName = cu.user.name.split(' ')[0];

  const metrics = [
    d?.enquiries && inApp('Enquiry') && (
      <Metric key="enq" href={`${base}/Enquiry`} label={`New enquiries ${phrase}`} value={String(d.enquiries.newThisMonth)} sub={`${d.enquiries.hot} hot · ${d.enquiries.uncontacted} not yet contacted`} />
    ),
    d?.deals && inApp('Deal') && <Metric key="pipe" href={inApp('forecast') ? `${base}/forecast` : `${base}/Deal`} label="Open pipeline" value={formatINRShort(d.deals.pipeline)} sub={`${formatINRShort(d.deals.weighted)} weighted`} />,
    d?.deals && inApp('Deal') && (
      <Metric key="won" href={inApp('forecast') ? `${base}/forecast` : `${base}/Deal`} label={`Won ${phrase}`} value={formatINRShort(d.deals.wonThisMonth)} sub={`${d.deals.wonCount} deal${d.deals.wonCount === 1 ? '' : 's'}`} />
    ),
    d?.invoices && inApp('Invoice') && (
      <Metric key="inv" href={`${base}/Invoice`} label="Payments to collect" value={formatINRShort(d.invoices.due)} sub={d.invoices.overdueCount ? `${formatINRShort(d.invoices.overdue)} overdue on ${d.invoices.overdueCount} invoice${d.invoices.overdueCount > 1 ? 's' : ''}` : 'Nothing overdue'} alert={d.invoices.overdueCount > 0} />
    ),
    d?.tickets && inApp('Ticket') && (
      <Metric key="tix" href={`${base}/Ticket`} label="Open tickets" value={String(d.tickets.open)} sub={d.tickets.breached ? `${d.tickets.breached} past SLA` : `${d.tickets.urgent} high priority`} alert={d.tickets.breached > 0} />
    ),
    d?.followUps && (
      <Metric
        key="fu"
        href={`${base}/FollowUp`}
        label="Calls & tasks due today"
        value={String(d.followUps.today.total)}
        sub={d.followUps.overdue.total ? `${d.followUps.overdue.total} overdue follow-up${d.followUps.overdue.total > 1 ? 's' : ''}` : 'Nothing overdue'}
        alert={d.followUps.overdue.total > 0}
      />
    ),
  ].filter(Boolean);
  for (const m of [...(extras?.metrics ?? []), ...(own?.metrics ?? [])]) metrics.push(m.tone ? <ToneMetric key={m.key} m={m} /> : <Metric key={m.key} href={m.href} label={m.label} value={m.value} sub={m.sub} alert={m.alert} />);

  // The person's own arrangement of this dashboard (order, what is hidden, its charts and figures), else
  // the one an admin set for everyone, else the standard one.
  const layout = cu.user.preferences?.home?.[app.apiName] ?? cu.org.settings.homeDefaults?.[app.apiName];
  const plan = subscribedApps(cu.org.subscription);
  const usable = (api: string) => objs.has(api) && objectAccess(cu, api).read && objectInApp(app, objs.get(api)!, plan);
  const added = (layout?.extra ?? []).filter((x) => usable(x.object));
  const addedTiles = await Promise.all(added.filter((x) => x.kind === 'count').map(async (x) => ({ x, obj: objs.get(x.object)!, count: await countOf(cu, x.object) })));
  const addedLists = await Promise.all(
    added
      .filter((x) => x.kind === 'recent')
      .map(async (x) => ({ x, obj: objs.get(x.object)!, rows: await listRecords(cu, x.object, { pageSize: 6, sortField: 'updatedAt', sortDir: 'desc' }).then((r) => r.records, () => []) })),
  );
  // Charts and figures: worked out only for the ones on show.
  const components = (layout?.components ?? STANDARD_COMPONENTS[app.apiName] ?? []).filter((c) => usable(c.object));
  const results = new Map(
    await Promise.all(components.filter((c) => !layout?.hidden.includes(`c:${c.id}`)).map(async (c) => [c.id, await runComponent(cu, c, span)] as const)),
  );
  const componentPiece = (c: (typeof components)[number]): Piece => {
    const r = results.get(c.id);
    return { key: `c:${c.id}`, label: c.title, node: r ? <ComponentCard component={c} result={r} href={`${base}/${c.object}`} editHref={`${base}?customize=1&edit=${encodeURIComponent(c.id)}`} periodName={dash?.label} /> : null };
  };
  const chartPieces: Piece[] = components.filter((c) => !isTileView(c.view)).map(componentPiece);
  const tilePieces: Piece[] = [
    ...pieces('m', metrics),
    ...components.filter((c) => isTileView(c.view)).map(componentPiece),
    ...addedTiles.map(({ x, obj, count }) => ({
      key: `x:${x.id}`,
      label: `${obj.pluralLabel}: number of records`,
      node: <ToneMetric m={{ key: x.id, href: `${base}/${obj.apiName}`, label: obj.pluralLabel, value: count === null ? '—' : count.toLocaleString('en-IN'), sub: 'records', tone: 'blue' }} />,
    })),
  ];
  const listNodes: React.ReactNode[] = [
    own?.lists.map((l) => <ListPanel key={l.key} list={l} />),
    d?.followUps && (
      <Panel key="p1" title={`Calls & tasks due today${d.followUps.today.total > d.followUps.today.items.length ? ` (${d.followUps.today.total})` : ''}`} icon={PhoneCall} href={`${base}/FollowUp`} empty="Nothing due today.">
        {d.followUps.today.items.map((r) => (
          <FollowUpRow key={r.id} base={base} r={r} tz={cu.org.timezone} />
        ))}
      </Panel>
    ),
    d?.followUps && (
      <Panel key="p2" title={`Overdue follow-ups${d.followUps.overdue.total ? ` (${d.followUps.overdue.total})` : ''}`} icon={Clock} href={`${base}/FollowUp`} empty="Nothing overdue. Well done!">
        {d.followUps.overdue.items.map((r) => (
          <FollowUpRow key={r.id} base={base} r={r} tz={cu.org.timezone} />
        ))}
      </Panel>
    ),
    reminders && (
      <Panel key="p3" title={`My follow-ups due${reminders.total > reminders.items.length ? ` (${reminders.total})` : ''}`} icon={PhoneCall} href={inApp('FollowUp') ? `${base}/FollowUp` : undefined} empty="Nothing due. Well done!">
        {reminders.items.map((r) => (
          <FollowUpRow key={r.id} base={base} r={r} tz={cu.org.timezone} />
        ))}
      </Panel>
    ),
    inApp('Enquiry') && d?.enquiries && (
      <Panel key="p4" title="Hot enquiries" icon={Flame} href={`${base}/Enquiry`} empty="No hot enquiries waiting.">
        {d.hotEnquiries.map((e) => (
          <Row key={e.id} href={`${base}/Enquiry/${e.id}`} item={e} />
        ))}
      </Panel>
    ),
    inApp('Deal') && d?.deals && (
      <Panel key="p5" title="Deals closing this month" icon={ArrowRight} href={inApp('forecast') ? `${base}/forecast` : `${base}/Deal`} empty="No deals due to close this month.">
        {d.closingDeals.map((x) => (
          <Row key={x.id} href={`${base}/Deal/${x.id}`} item={x} right={`${formatINRShort(x.amount ?? 0)} · ${x.tone === 'late' ? 'was due ' : ''}${formatDateIN(x.when)}`} />
        ))}
      </Panel>
    ),
    inApp('Ticket') && d?.tickets && (
      <Panel key="p6" title="Tickets needing attention" icon={AlertTriangle} href={`${base}/Ticket`} empty="No urgent tickets.">
        {d.urgentTickets.map((t) => (
          <Row key={t.id} href={`${base}/Ticket/${t.id}`} item={t} />
        ))}
      </Panel>
    ),
    extras?.lists.map((l) => <ListPanel key={l.key} list={l} />),
    d && objectAccess(cu, 'Meeting').read && (
      <Panel key="p7" title="My meetings this week" icon={CalendarClock} href={objs.has('Meeting') && inApp('Meeting') ? `${base}/Meeting` : undefined} empty="No meetings in the next 7 days.">
        {d.meetings.map((m) => (
          <Row key={m.id} href={`${base}/Meeting/${m.id}`} item={m} right={formatDateTimeIN(m.when)} />
        ))}
      </Panel>
    ),
  ];
  const listPieces: Piece[] = [
    ...pieces('l', listNodes),
    ...addedLists.map(({ x, obj, rows }) => ({
      key: `x:${x.id}`,
      label: `${obj.pluralLabel}: latest records`,
      node: (
        <Panel title={`Latest ${obj.pluralLabel.toLowerCase()}`} icon={Box} href={`${base}/${obj.apiName}`} empty={`No ${obj.pluralLabel.toLowerCase()} yet.`}>
          {rows.map((r) => (
            <Row key={r.id} href={`${base}/${obj.apiName}/${r.id}`} item={{ id: r.id, object: obj.apiName, name: String(r.values.name ?? ''), detail: '' }} right={formatDateIN(String(r.values.updatedAt ?? '').slice(0, 10))} />
          ))}
        </Panel>
      ),
    })),
  ];
  const shown = (key: string) => !layout?.hidden.includes(key);
  const customizing = sp.customize !== undefined;
  const customItems = customizing
    ? [
        ...(own?.health ? [{ key: 'health', label: 'Status bars', group: 'Sections' as const, hidden: !shown('health') }] : []),
        ...(trend ? [{ key: 'trend', label: trend.title, group: 'Sections' as const, hidden: !shown('trend') }] : []),
        ...arrange(tilePieces, layout, true).map((p) => ({ key: p.key, label: p.label, group: 'Number tiles' as const, hidden: !shown(p.key), extra: p.key.startsWith('x:') })),
        ...arrange(chartPieces, layout, true).map((p) => ({ key: p.key, label: p.label, group: 'Charts' as const, hidden: !shown(p.key) })),
        ...arrange(listPieces, layout, true).map((p) => ({ key: p.key, label: p.label, group: 'Lists' as const, hidden: !shown(p.key), extra: p.key.startsWith('x:') })),
      ]
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-semibold phone:text-xl">
            {greeting(cu.org.timezone)}, {firstName}
          </h1>
          <p className="text-sm text-muted">{d ? `${formatDateIN(d.today)} · here is what needs you today.` : own ? own.summary : app.description}</p>
        </div>
        {(() => {
          const p = own?.period ?? dash;
          return <PeriodFilter key={`${p?.key}-${p?.from}-${p?.to}`} period={p?.key ?? ''} from={p?.from ?? ''} to={p?.to ?? ''} />;
        })()}
        {!customizing && (
          <Link href={`${base}?customize=1`} className="btn-ghost !p-2 phone:hidden" title="Customise this dashboard" aria-label="Customise this dashboard">
            <SlidersHorizontal className="h-4 w-4" />
          </Link>
        )}
      </div>

      {customizing && (
        <>
          <DesktopNote backHref={base} backLabel="Back to Home" />
          <div className="phone:hidden">
            <HomeCustomizer
              key={typeof sp.edit === 'string' ? sp.edit : 'all'}
              app={app.apiName}
              home={base}
              items={customItems}
              extras={layout?.extra ?? []}
              components={components}
              editId={typeof sp.edit === 'string' ? sp.edit : undefined}
              canEveryone={hasSystemPermission(cu, 'customizeApplication')}
              everyoneSet={Boolean(cu.org.settings.homeDefaults?.[app.apiName])}
              objects={[...objs.values()].filter((o) => usable(o.apiName)).map((o) => ({ apiName: o.apiName, label: o.pluralLabel })).sort((a, b) => a.label.localeCompare(b.label))}
            />
          </div>
        </>
      )}

      {own?.health && shown('health') && <HealthCards health={own.health} />}

      {tilePieces.length > 0 && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6 phone:[&>*:nth-child(n+7)]:hidden">
          {arrange(tilePieces, layout).map((p) => (
            <Fragment key={p.key}>{p.node}</Fragment>
          ))}
        </div>
      )}

      {/* Charts, report links and exports are for larger screens: a phone has the numbers and what needs doing. */}
      {trend && shown('trend') && (
        <div className="phone:hidden">
          <HomeTrendCard trend={trend} />
        </div>
      )}

      {chartPieces.some((p) => p.node) && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 phone:hidden">
          {arrange(chartPieces, layout).map((p) => (
            <Fragment key={p.key}>{p.node}</Fragment>
          ))}
        </div>
      )}

      {inApp('inventory') && objectAccess(cu, 'StockMove').read && (
        <nav className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm phone:hidden" aria-label="Inventory reports">
          <span className="text-muted">Inventory:</span>
          {[
            ['overview', 'To do'],
            ['stock', 'Stock by location'],
            ['forecast', 'Forecast & replenishment'],
            ['allocation', 'Allocation'],
            ['moves', 'Stock moves'],
            ['valuation', 'Valuation'],
            ['aging', 'Stock aging'],
            ['scrap', 'Scrap'],
            ['trace', 'Traceability'],
          ].map(([view, label]) => (
            <Link key={view} href={`${base}/inventory?view=${view}`} className="text-el hover:underline">
              {label}
            </Link>
          ))}
        </nav>
      )}

      {inApp('manufacturing') && objectAccess(cu, 'WorkOrder').read && (
        <nav className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm phone:hidden" aria-label="Manufacturing reports">
          <span className="text-muted">Manufacturing:</span>
          {[
            ['overview', 'To do'],
            ['planning', 'Planning'],
            ['load', 'Work center load'],
            ['costs', 'Cost analysis'],
            ['oee', 'OEE'],
            ['maintenance', 'Maintenance'],
            ['compare', 'BOM comparison'],
            ['trace', 'Traceability'],
          ].map(([view, label]) => (
            <Link key={view} href={`${base}/manufacturing?view=${view}`} className="text-el hover:underline">
              {label}
            </Link>
          ))}
        </nav>
      )}

      {inApp('analysis') && objectAccess(cu, 'Deal').read && (
        <nav className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm phone:hidden" aria-label="Sales analysis">
          <span className="text-muted">Sales analysis:</span>
          {[
            ['kpis', 'KPIs (invoiced, MRR, churn, CAC)'],
            ['activities', 'Activities & next actions'],
            ['pipeline', 'Pipeline'],
            ['orders', 'Orders & invoices'],
          ].map(([view, label]) => (
            <Link key={view} href={`${base}/analysis?view=${view}`} className="text-el hover:underline">
              {label}
            </Link>
          ))}
        </nav>
      )}

      {app.apiName === 'finance' && objectAccess(cu, 'Invoice').read && hasSystemPermission(cu, 'exportReports') && (
        <form method="get" action="/api/exports/sales-register" className="card flex flex-wrap items-center gap-3 p-4 phone:hidden">
          <FileSpreadsheet className="h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Monthly Sales Register</p>
            <p className="text-xs text-muted">For Tally or your CA: date, party, GSTIN, invoice no., taxable value, CGST, SGST, IGST and total for every invoice in the month.</p>
          </div>
          <input type="month" name="month" required defaultValue={dateFromToday(cu.org.timezone, 0).slice(0, 7)} className="field-input !w-auto" aria-label="Month" />
          <button name="format" value="xlsx" className="btn-primary !py-1.5">
            <Download className="h-4 w-4" /> Excel
          </button>
          <button name="format" value="csv" className="btn-secondary !py-1.5">
            CSV
          </button>
        </form>
      )}

      {tiles.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {tiles.map((t) => (
            <Link key={t.key} href={`${base}/${t.key}`} className="card group flex items-center gap-3 p-4 transition hover:shadow-md">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-el-tint text-el">
                <ObjectIcon name={t.obj.icon} className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium text-muted">{t.obj.pluralLabel}</span>
                <span className="block text-xl font-semibold tabular-nums">{t.count ?? '—'}</span>
              </span>
            </Link>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {arrange(listPieces, layout).map((p) => (
          <Fragment key={p.key}>{p.node}</Fragment>
        ))}
      </div>
    </div>
  );
}
