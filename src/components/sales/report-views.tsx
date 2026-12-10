/**
 * The KPI dashboard, activities overview and order/invoice analysis views of Sales Analysis.
 * Server components.
 */
import Link from 'next/link';
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { formatDateIN, formatINR, formatNumberIN } from '@/lib/india';
import { activityOverview, GROUPS, kpiDashboard, orderInvoiceAnalysis, type Basis, type GroupBy, type ReportFilters } from '@/lib/sales/reports';

type CU = NonNullable<CurrentUser>;

const inr = (n: number | null) => (n === null ? '—' : formatINR(n, { decimals: 0 }));
const pc = (n: number | null) => (n === null ? '—' : `${n}%`);
const monthLabel = (m: string) => formatDateIN(`${m}-01`).replace(/^\d+\s/, '');
const TH = 'px-4 py-2 text-left text-xs font-medium text-muted';
const TD = 'px-4 py-2 tabular-nums';

/** A KPI card; with a list to open from it. */
function Card({ label, value, hint, href, tone }: { label: string; value: string; hint?: string; href?: string; tone?: 'bad' | 'good' }) {
  const body = (
    <>
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums tracking-tight ${tone === 'bad' ? 'text-red-700' : tone === 'good' ? 'text-emerald-700' : ''}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </>
  );
  return href ? (
    <Link href={href} className="card block p-4 hover:border-el">
      {body}
    </Link>
  ) : (
    <div className="card p-4">{body}</div>
  );
}

function Bar({ value, max }: { value: number; max: number }) {
  const w = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full min-w-16 rounded bg-gray-100" aria-hidden>
      <div className="h-2 rounded bg-el" style={{ width: `${w}%` }} />
    </div>
  );
}

function Section({ title, hint, children, actions }: { title: string; hint?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-start gap-2 border-b border-line px-5 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{title}</h2>
          {hint && <p className="text-xs text-muted">{hint}</p>}
        </div>
        {actions}
      </div>
      <div className="overflow-x-auto">{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------------ */

export async function KpiView({ cu, appHref, f }: { cu: CU; appHref: string; f: ReportFilters }) {
  const d = await kpiDashboard(cu, f);
  const k = d.kpis;
  const list = (object: string) => (objectAccess(cu, object).read ? `${appHref}/${object}` : undefined);
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card label="Invoiced (before GST)" value={inr(k.invoiced)} hint={`${k.invoiceCount} invoices · ${inr(k.invoicedGross)} with GST`} href={list('Invoice')} />
        <Card label="Collected" value={inr(k.collected)} hint="Payments received in the period" href={list('Payment')} />
        <Card label="Outstanding" value={inr(k.outstanding)} hint={`${inr(k.overdue)} overdue on ${k.overdueCount} invoices`} href={list('Invoice')} tone={k.overdue > 0 ? 'bad' : undefined} />
        <Card label="Ordered (before GST)" value={inr(k.ordered)} hint={`${k.orders} orders confirmed`} href={list('SalesOrder')} />
        <Card label="MRR" value={inr(k.mrr)} hint={`ARR ${inr(k.arr)}`} href={list('Subscription')} />
        <Card label="New MRR" value={inr(k.newMrr)} hint="Subscriptions started in the period" tone={k.newMrr > 0 ? 'good' : undefined} />
        <Card label="Revenue churn" value={pc(k.churnRate)} hint={`${inr(k.churnedMrr)} MRR lost · customers ${pc(k.customerChurn)}`} tone={k.churnedMrr > 0 ? 'bad' : undefined} />
        <Card label="Customer acquisition cost" value={inr(k.cac)} hint={`${inr(k.spend)} campaign spend ÷ ${k.newCustomers} new customers`} href={list('Campaign')} />
        <Card label="New customers" value={String(k.newCustomers)} hint="First invoiced in the period" href={list('Customer')} />
        <Card label="Revenue per customer" value={inr(k.arpa)} hint="Invoiced ÷ customers invoiced" />
        <Card label="Quotations sent" value={String(k.quotes)} hint={`${pc(k.quoteConversion)} accepted or ordered`} href={list('Quotation')} />
        <Card label="Customers" value={formatNumberIN(k.customers, 0)} href={list('Customer')} />
      </div>
      <Section title="Month by month" hint="Invoiced and ordered before GST, MRR at month end and customers first invoiced.">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className={TH}>Month</th>
              <th className={TH}>Invoiced</th>
              <th className={TH} />
              <th className={TH}>Ordered</th>
              <th className={TH}>MRR</th>
              <th className={TH}>New customers</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {d.trend.map((t) => (
              <tr key={t.month}>
                <td className="px-4 py-2">{monthLabel(t.month)}</td>
                <td className={TD}>{inr(t.invoiced)}</td>
                <td className="w-40 px-4">
                  <Bar value={t.invoiced} max={Math.max(...d.trend.map((x) => x.invoiced))} />
                </td>
                <td className={TD}>{inr(t.orders)}</td>
                <td className={TD}>{inr(t.mrr)}</td>
                <td className={TD}>{t.newCustomers}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <p className="text-xs text-muted">
        Churn: MRR of subscriptions running at the start of the period that have ended or been cancelled since, as a share of MRR then. Acquisition cost: the actual cost (else budget) of campaigns started in the period, divided by customers whose first invoice is in the period.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */

const BUCKETS = [
  ['overdue', 'Overdue'],
  ['today', 'Today'],
  ['week', 'Next 7 days'],
  ['later', 'Later or no date'],
] as const;

export async function ActivitiesView({ cu, appHref, f, show }: { cu: CU; appHref: string; f: ReportFilters; show: string }) {
  const d = await activityOverview(cu, f);
  const people = new Map(d.people.map((p) => [p.id, p.name]));
  const bucket = BUCKETS.some(([k]) => k === show) ? show : 'overdue';
  const hrefFor = (i: { object: string; id: string; relatedObject?: string; relatedId?: string }) => (i.object === 'FollowUp' || i.object === 'Meeting') && i.relatedObject && i.relatedId && /^[A-Za-z]+$/.test(i.relatedObject) ? `${appHref}/${i.relatedObject}/${i.relatedId}` : `${appHref}/${i.object}/${i.id}`;
  const shown = d.items.filter((i) => i.bucket === bucket).slice(0, 300);
  const q = new URLSearchParams({ view: 'activities', months: String(f.months), ...(f.team ? { team: f.team } : {}), ...(f.owner ? { owner: f.owner } : {}) });
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {BUCKETS.map(([k, label]) => (
          <Card key={k} label={label} value={String(d.counts[k])} href={`${appHref}/analysis?${q}&show=${k}#list`} tone={k === 'overdue' && d.counts.overdue > 0 ? 'bad' : undefined} />
        ))}
        <Card label="Done in the period" value={String(d.counts.done)} hint="Follow-ups completed" />
        <Card label="Nothing planned" value={String(d.counts.idle)} hint="Open deals and enquiries" href={`${appHref}/analysis?${q}&show=idle#list`} tone={d.counts.idle > 0 ? 'bad' : undefined} />
      </div>

      <Section title="By salesperson" hint="What is planned, and what was done in the period: calls, emails and WhatsApps, visits and meetings held.">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className={TH}>Salesperson</th>
              <th className={TH}>Overdue</th>
              <th className={TH}>Today</th>
              <th className={TH}>Next 7 days</th>
              <th className={TH}>Calls</th>
              <th className={TH}>Emails</th>
              <th className={TH}>Visits</th>
              <th className={TH}>Meetings</th>
              <th className={TH}>Done</th>
              <th className={TH}>Nothing planned</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {d.byPerson.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-2">
                  <Link href={`${appHref}/analysis?${new URLSearchParams({ ...Object.fromEntries(q), owner: p.id })}`} className="text-el hover:underline">
                    {p.name}
                  </Link>
                </td>
                <td className={`${TD} ${p.overdue ? 'text-red-700' : ''}`}>{p.overdue}</td>
                <td className={TD}>{p.today}</td>
                <td className={TD}>{p.week}</td>
                <td className={TD}>{p.calls}</td>
                <td className={TD}>{p.emails}</td>
                <td className={TD}>{p.visits}</td>
                <td className={TD}>{p.meetings}</td>
                <td className={TD}>{p.done}</td>
                <td className={`${TD} ${p.idle ? 'text-amber-700' : ''}`}>{p.idle}</td>
              </tr>
            ))}
            {!d.byPerson.length && (
              <tr>
                <td className="px-4 py-3 text-muted" colSpan={10}>
                  No activities.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Section>

      <section id="list" className="card overflow-hidden">
        <div className="flex flex-wrap gap-1 border-b border-line px-3 py-2">
          {[...BUCKETS, ['idle', 'Nothing planned'] as const].map(([k, label]) => (
            <Link key={k} href={`${appHref}/analysis?${q}&show=${k}#list`} className={`rounded-md px-3 py-1 text-sm ${(show === 'idle' ? 'idle' : bucket) === k ? 'bg-el/10 font-medium text-el' : 'text-muted hover:bg-gray-50'}`}>
              {label}
            </Link>
          ))}
        </div>
        <div className="overflow-x-auto">
          {show === 'idle' ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Record</th>
                  <th className={TH}>Type</th>
                  <th className={TH}>Owner</th>
                  <th className={TH}>Last changed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {d.idle.map((i) => (
                  <tr key={i.id}>
                    <td className="px-4 py-2">
                      <Link href={`${appHref}/${i.object}/${i.id}`} className="text-el hover:underline">
                        {i.name}
                      </Link>
                    </td>
                    <td className="px-4 py-2">{i.object === 'Deal' ? 'Deal' : 'Enquiry'}</td>
                    <td className="px-4 py-2">{people.get(i.owner) ?? ''}</td>
                    <td className={TD}>{i.since ? formatDateIN(i.since) : '—'}</td>
                  </tr>
                ))}
                {!d.idle.length && (
                  <tr>
                    <td className="px-4 py-3 text-muted" colSpan={4}>
                      Every open deal and enquiry has something planned.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Due</th>
                  <th className={TH}>What</th>
                  <th className={TH}>Type</th>
                  <th className={TH}>Owner</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((i) => (
                  <tr key={`${i.object}:${i.id}`}>
                    <td className={`${TD} ${i.overdue ? 'text-red-700' : ''}`}>{i.due ? formatDateIN(i.due) : '—'}</td>
                    <td className="px-4 py-2">
                      <Link href={hrefFor(i)} className="text-el hover:underline">
                        {i.title || '(untitled)'}
                      </Link>
                    </td>
                    <td className="px-4 py-2">{i.kind}</td>
                    <td className="px-4 py-2">{people.get(i.owner) ?? ''}</td>
                  </tr>
                ))}
                {!shown.length && (
                  <tr>
                    <td className="px-4 py-3 text-muted" colSpan={4}>
                      Nothing here.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */

export async function OrdersView({ cu, appHref, f, basis, groupBy, drill }: { cu: CU; appHref: string; f: ReportFilters; basis: Basis; groupBy: GroupBy; drill?: string }) {
  const d = await orderInvoiceAnalysis(cu, { ...f, basis, groupBy, drill });
  const showO = basis !== 'invoices';
  const showI = basis !== 'orders';
  const max = Math.max(1, ...d.rows.map((r) => Math.max(r.orders.amount, r.invoices.amount)));
  const q = new URLSearchParams({ view: 'orders', months: String(f.months), basis, group: groupBy, ...(f.team ? { team: f.team } : {}), ...(f.owner ? { owner: f.owner } : {}) });
  const groupLabel = GROUPS[groupBy];
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {showO && <Card label="Ordered (before GST)" value={inr(d.total.orders)} hint={`${d.orderCount} confirmed orders`} href={objectAccess(cu, 'SalesOrder').read ? `${appHref}/SalesOrder` : undefined} />}
        {showI && <Card label="Invoiced (before GST)" value={inr(d.total.invoices)} hint={`${d.invoiceCount} invoices`} href={objectAccess(cu, 'Invoice').read ? `${appHref}/Invoice` : undefined} />}
        {showO && showI && <Card label="Not invoiced yet" value={inr(Math.max(0, d.total.orders - d.total.invoices))} hint="Ordered less invoiced, in the period" />}
      </div>
      <Section title={`By ${groupLabel.toLowerCase()}`} hint="Line amounts before GST, after discounts; optional extras left out. Click a row for its documents.">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className={TH}>{groupLabel}</th>
              {showO && (
                <>
                  <th className={TH}>Orders</th>
                  <th className={TH}>Qty ordered</th>
                  <th className={TH}>Ordered</th>
                </>
              )}
              {showI && (
                <>
                  <th className={TH}>Invoices</th>
                  <th className={TH}>Qty invoiced</th>
                  <th className={TH}>Invoiced</th>
                </>
              )}
              <th className={TH}>Share</th>
              <th className={TH} />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {d.rows.map((r) => {
              const v = showI ? r.invoices.amount : r.orders.amount;
              const tot = showI ? d.total.invoices : d.total.orders;
              return (
                <tr key={r.key} className={drill === r.key ? 'bg-el/5' : undefined}>
                  <td className="px-4 py-2">
                    <Link href={`${appHref}/analysis?${q}&drill=${encodeURIComponent(r.key)}#docs`} className="text-el hover:underline">
                      {groupBy === 'month' ? monthLabel(r.label) : r.label}
                    </Link>
                  </td>
                  {showO && (
                    <>
                      <td className={TD}>{r.orders.docs}</td>
                      <td className={TD}>{formatNumberIN(r.orders.qty, 0)}</td>
                      <td className={TD}>{inr(r.orders.amount)}</td>
                    </>
                  )}
                  {showI && (
                    <>
                      <td className={TD}>{r.invoices.docs}</td>
                      <td className={TD}>{formatNumberIN(r.invoices.qty, 0)}</td>
                      <td className={TD}>{inr(r.invoices.amount)}</td>
                    </>
                  )}
                  <td className={TD}>{tot > 0 ? `${Math.round((v / tot) * 1000) / 10}%` : '—'}</td>
                  <td className="w-40 px-4">
                    <Bar value={Math.max(r.orders.amount, r.invoices.amount)} max={max} />
                  </td>
                </tr>
              );
            })}
            {!d.rows.length && (
              <tr>
                <td className="px-4 py-3 text-muted" colSpan={9}>
                  No {basis === 'orders' ? 'confirmed orders' : basis === 'invoices' ? 'invoices' : 'orders or invoices'} in the period.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Section>
      {d.drill && (
        <section id="docs" className="card overflow-hidden">
          <div className="flex items-center border-b border-line px-5 py-3">
            <h2 className="font-semibold">
              {groupLabel}: {groupBy === 'month' ? monthLabel(d.drill.label) : d.drill.label} <span className="font-normal text-muted">({d.drill.docs.length})</span>
            </h2>
            <Link href={`${appHref}/analysis?${q}`} className="btn-ghost ml-auto !py-1 text-xs">
              Close
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Document</th>
                  <th className={TH}>Date</th>
                  <th className={TH}>Customer</th>
                  <th className={TH}>Amount in this group</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {d.drill.docs.map((doc) => (
                  <tr key={`${doc.object}:${doc.id}`}>
                    <td className="px-4 py-2">
                      <Link href={`${appHref}/${doc.object}/${doc.id}`} className="text-el hover:underline">
                        {doc.object === 'SalesOrder' ? 'Order' : 'Invoice'} {doc.name}
                      </Link>
                    </td>
                    <td className={TD}>{doc.date ? formatDateIN(doc.date) : '—'}</td>
                    <td className="px-4 py-2">{doc.customer}</td>
                    <td className={TD}>{inr(Math.round(doc.amount))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
