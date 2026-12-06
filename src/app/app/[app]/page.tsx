import Link from 'next/link';
import { Suspense } from 'react';
import { AlertTriangle, ArrowRight, CalendarClock, Clock, Flame, PhoneCall, Plus } from 'lucide-react';
import { requireUser } from '@/lib/auth/current';
import { homeData, type HomeItem } from '@/lib/crm/home';
import { objectAccess } from '@/lib/data/access';
import type { Reminder } from '@/lib/crm/reminders';
import { formatDateIN, formatDateTimeIN, formatINRShort } from '@/lib/india';
import { getApp, listObjects } from '@/lib/metadata/queries';

export default function AppHome(props: PageProps<'/app/[app]'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Home {...props} />
    </Suspense>
  );
}

const QUICK = ['Enquiry', 'Deal', 'Quotation', 'Ticket'];

function greeting(timeZone: string) {
  const h = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function Metric({ href, label, value, sub, alert }: { href: string; label: string; value: string; sub?: string; alert?: boolean }) {
  return (
    <Link href={href} className="card group flex flex-col p-4 transition hover:shadow-md">
      <span className="text-xs font-medium text-muted">{label}</span>
      <span className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</span>
      {sub && <span className={`mt-0.5 text-xs ${alert ? 'font-medium text-red-600' : 'text-muted'}`}>{sub}</span>}
    </Link>
  );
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

function Row({ href, item, right }: { href: string; item: HomeItem; right?: string }) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{item.name || '(no name)'}</span>
          {item.detail && <span className="block truncate text-xs text-muted">{item.detail}</span>}
        </span>
        {right && <span className={`shrink-0 text-xs tabular-nums ${item.tone === 'late' ? 'font-medium text-red-600' : 'text-muted'}`}>{right}</span>}
      </Link>
    </li>
  );
}

/** Time of day for a reminder today, e.g. "3:30 pm". */
const timeIN = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

function FollowUpRow({ base, r }: { base: string; r: Reminder }) {
  return (
    <Row
      href={r.related ? `${base}/${r.related.object}/${r.related.id}` : `${base}/FollowUp/${r.id}`}
      item={{ id: r.id, object: 'FollowUp', name: r.name, detail: r.type ?? '', ...(r.overdue ? { tone: 'late' as const } : {}) }}
      right={r.overdue ? `Due ${formatDateIN(r.dueDate)}` : r.remindAt ? timeIN(r.remindAt) : 'Today'}
    />
  );
}

async function Home({ params }: PageProps<'/app/[app]'>) {
  const { app: appName } = await params;
  const cu = await requireUser();
  const app = await getApp(cu.org.id, appName);
  if (!app) return null;
  const base = `/app/${app.apiName}`;
  const inApp = (k: string) => app.navItems.includes(k);
  const objs = new Map((await listObjects(cu.org.id)).map((o) => [o.apiName, o]));
  const d = await homeData(cu);
  const firstName = cu.user.name.split(' ')[0];

  const metrics = [
    d.enquiries && inApp('Enquiry') && (
      <Metric key="enq" href={`${base}/Enquiry`} label="New enquiries this month" value={String(d.enquiries.newThisMonth)} sub={`${d.enquiries.hot} hot · ${d.enquiries.uncontacted} not yet contacted`} />
    ),
    d.deals && inApp('Deal') && <Metric key="pipe" href={inApp('forecast') ? `${base}/forecast` : `${base}/Deal`} label="Open pipeline" value={formatINRShort(d.deals.pipeline)} sub={`${formatINRShort(d.deals.weighted)} weighted`} />,
    d.deals && inApp('Deal') && (
      <Metric key="won" href={inApp('forecast') ? `${base}/forecast` : `${base}/Deal`} label="Won this month" value={formatINRShort(d.deals.wonThisMonth)} sub={`${d.deals.wonCount} deal${d.deals.wonCount === 1 ? '' : 's'}`} />
    ),
    d.invoices && inApp('Invoice') && (
      <Metric key="inv" href={`${base}/Invoice`} label="Payments to collect" value={formatINRShort(d.invoices.due)} sub={d.invoices.overdueCount ? `${formatINRShort(d.invoices.overdue)} overdue on ${d.invoices.overdueCount} invoice${d.invoices.overdueCount > 1 ? 's' : ''}` : 'Nothing overdue'} alert={d.invoices.overdueCount > 0} />
    ),
    d.tickets && inApp('Ticket') && (
      <Metric key="tix" href={`${base}/Ticket`} label="Open tickets" value={String(d.tickets.open)} sub={d.tickets.breached ? `${d.tickets.breached} past SLA` : `${d.tickets.urgent} high priority`} alert={d.tickets.breached > 0} />
    ),
    d.followUps && (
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

  const quick = QUICK.filter((k) => inApp(k) && objs.has(k) && objectAccess(cu, k).create);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-semibold">
            {greeting(cu.org.timezone)}, {firstName}
          </h1>
          <p className="text-sm text-muted">{formatDateIN(d.today)} · here is what needs you today.</p>
        </div>
        {quick.length > 0 && (
          <div className="ml-auto flex flex-wrap gap-2">
            {quick.map((k) => (
              <Link key={k} href={`${base}/${k}/new`} className="btn-secondary !py-1.5">
                <Plus className="h-4 w-4" /> {objs.get(k)!.label}
              </Link>
            ))}
          </div>
        )}
      </div>

      {metrics.length > 0 && <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">{metrics}</div>}

      <div className="grid gap-4 lg:grid-cols-3">
        {d.followUps && (
          <Panel title={`Calls & tasks due today${d.followUps.today.total > d.followUps.today.items.length ? ` (${d.followUps.today.total})` : ''}`} icon={PhoneCall} href={`${base}/FollowUp`} empty="Nothing due today.">
            {d.followUps.today.items.map((r) => (
              <FollowUpRow key={r.id} base={base} r={r} />
            ))}
          </Panel>
        )}
        {d.followUps && (
          <Panel title={`Overdue follow-ups${d.followUps.overdue.total ? ` (${d.followUps.overdue.total})` : ''}`} icon={Clock} href={`${base}/FollowUp`} empty="Nothing overdue. Well done!">
            {d.followUps.overdue.items.map((r) => (
              <FollowUpRow key={r.id} base={base} r={r} />
            ))}
          </Panel>
        )}
        {inApp('Enquiry') && d.enquiries && (
          <Panel title="Hot enquiries" icon={Flame} href={`${base}/Enquiry`} empty="No hot enquiries waiting.">
            {d.hotEnquiries.map((e) => (
              <Row key={e.id} href={`${base}/Enquiry/${e.id}`} item={e} />
            ))}
          </Panel>
        )}
        {inApp('Deal') && d.deals && (
          <Panel title="Deals closing this month" icon={ArrowRight} href={inApp('forecast') ? `${base}/forecast` : `${base}/Deal`} empty="No deals due to close this month.">
            {d.closingDeals.map((x) => (
              <Row key={x.id} href={`${base}/Deal/${x.id}`} item={x} right={`${formatINRShort(x.amount ?? 0)} · ${x.tone === 'late' ? 'was due ' : ''}${formatDateIN(x.when)}`} />
            ))}
          </Panel>
        )}
        {inApp('Ticket') && d.tickets && (
          <Panel title="Tickets needing attention" icon={AlertTriangle} href={`${base}/Ticket`} empty="No urgent tickets.">
            {d.urgentTickets.map((t) => (
              <Row key={t.id} href={`${base}/Ticket/${t.id}`} item={t} />
            ))}
          </Panel>
        )}
        {objectAccess(cu, 'Meeting').read && (
          <Panel title="My meetings this week" icon={CalendarClock} href={objs.has('Meeting') && inApp('Meeting') ? `${base}/Meeting` : undefined} empty="No meetings in the next 7 days.">
            {d.meetings.map((m) => (
              <Row key={m.id} href={`${base}/Meeting/${m.id}`} item={m} right={formatDateTimeIN(m.when)} />
            ))}
          </Panel>
        )}
      </div>
    </div>
  );
}
