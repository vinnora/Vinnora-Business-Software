import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import { describeObject } from '@/lib/metadata/describe';
import { salesAnalysis } from '@/lib/sales/analysis';
import { GROUPS, people as salesPeople, type Basis, type GroupBy } from '@/lib/sales/reports';
import { ActivitiesView, KpiView, OrdersView } from '@/components/sales/report-views';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Sales Analysis' };

const VIEWS = [
  ['kpis', 'KPIs'],
  ['pipeline', 'Pipeline'],
  ['activities', 'Activities'],
  ['orders', 'Orders & invoices'],
] as const;
type View = (typeof VIEWS)[number][0];

export default function AnalysisPage(props: PageProps<'/app/[app]/analysis'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Analysis {...props} />
    </Suspense>
  );
}

const inr = (n: number | null) => (n === null ? '—' : formatINR(n, { decimals: 0 }));
const pc = (n: number | null) => (n === null ? '—' : `${n}%`);
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums tracking-tight">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}

/** A bar for the share of the largest value in a column. */
function Bar({ value, max }: { value: number; max: number }) {
  const w = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full min-w-16 rounded bg-gray-100" aria-hidden>
      <div className="h-2 rounded bg-el" style={{ width: `${w}%` }} />
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="card overflow-hidden">
      <div className="border-b border-line px-5 py-3">
        <h2 className="font-semibold">{title}</h2>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      <div className="overflow-x-auto">{children}</div>
    </section>
  );
}

const TH = 'px-4 py-2 text-left text-xs font-medium text-muted';
const TD = 'px-4 py-2 tabular-nums';

async function Analysis({ params, searchParams }: PageProps<'/app/[app]/analysis'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Deal').read) notFound();
  const appHref = `/app/${app}`;
  const months = Math.min(24, Math.max(1, Number(one(sp.months)) || 12));
  const team = /^[0-9a-f-]{36}$/i.test(one(sp.team) ?? '') ? one(sp.team) : undefined;
  const owner = /^[0-9a-f-]{36}$/i.test(one(sp.owner) ?? '') ? one(sp.owner) : undefined;
  const drill = one(sp.drill) ?? '';
  const view: View = (VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'pipeline') as View;
  const basis: Basis = one(sp.basis) === 'orders' || one(sp.basis) === 'invoices' ? (one(sp.basis) as Basis) : 'both';
  const groupBy: GroupBy = (Object.keys(GROUPS) as GroupBy[]).find((g) => g === one(sp.group)) ?? 'productType';
  const f = { months, team, owner };
  const filterBar = async (peopleList: { id: string; name: string }[]) => {
    const teamRows = objectAccess(cu, 'SalesTeam').read ? await rawRecords(cu.org.id, 'SalesTeam', undefined, 200) : [];
    return (
      <form className="card flex flex-wrap items-end gap-3 p-4" method="get">
        <input type="hidden" name="view" value={view} />
        <label className="text-sm">
          <span className="block text-xs text-muted">Period</span>
          <select name="months" defaultValue={String(months)} className="field-input">
            {[1, 3, 6, 12, 24].map((m) => (
              <option key={m} value={m}>
                {m === 1 ? 'This month' : `Last ${m} months`}
              </option>
            ))}
          </select>
        </label>
        {teamRows.length > 0 && (
          <label className="text-sm">
            <span className="block text-xs text-muted">Sales team</span>
            <select name="team" defaultValue={team ?? ''} className="field-input">
              <option value="">All teams</option>
              {teamRows.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="text-sm">
          <span className="block text-xs text-muted">Salesperson</span>
          <select name="owner" defaultValue={owner ?? ''} className="field-input">
            <option value="">Everyone</option>
            {peopleList.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {view === 'orders' && (
          <>
            <label className="text-sm">
              <span className="block text-xs text-muted">Based on</span>
              <select name="basis" defaultValue={basis} className="field-input">
                <option value="both">Orders and invoices</option>
                <option value="orders">Orders</option>
                <option value="invoices">Invoices</option>
              </select>
            </label>
            <label className="text-sm">
              <span className="block text-xs text-muted">Group by</span>
              <select name="group" defaultValue={groupBy} className="field-input">
                {(Object.entries(GROUPS) as [GroupBy, string][]).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <button className="btn-primary">Apply</button>
        {(team || owner || months !== 12) && (
          <Link href={`${appHref}/analysis?view=${view}`} className="btn-ghost">
            Clear
          </Link>
        )}
      </form>
    );
  };
  const tabs = (
    <nav className="flex flex-wrap gap-1 border-b border-line" aria-label="Analysis views">
      {VIEWS.map(([k, label]) => (
        <Link
          key={k}
          href={`${appHref}/analysis?${new URLSearchParams({ view: k, months: String(months), ...(team ? { team } : {}), ...(owner ? { owner } : {}) })}`}
          aria-current={view === k ? 'page' : undefined}
          className={`-mb-px border-b-2 px-3 py-2 text-sm ${view === k ? 'border-el font-medium text-el' : 'border-transparent text-muted hover:text-gray-900'}`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
  if (view !== 'pipeline') {
    const ppl = await salesPeople(cu);
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold">Sales Analysis</h1>
          <p className="text-sm text-muted">
            {view === 'kpis'
              ? 'The numbers that matter at a glance: invoiced, collected, recurring revenue, churn and acquisition cost. Click a card to open its list.'
              : view === 'activities'
                ? 'Everything planned (follow-ups, meetings and next actions on deals and enquiries) and what each person got done.'
                : 'Sales from confirmed orders, invoices or both, grouped the way you choose.'}
          </p>
        </div>
        {tabs}
        {await filterBar(ppl)}
        {view === 'kpis' && <KpiView cu={cu} appHref={appHref} f={f} />}
        {view === 'activities' && <ActivitiesView cu={cu} appHref={appHref} f={f} show={one(sp.show) ?? ''} />}
        {view === 'orders' && <OrdersView cu={cu} appHref={appHref} f={f} basis={basis} groupBy={groupBy} drill={drill || undefined} />}
      </div>
    );
  }
  const a = await salesAnalysis(cu, { months, team, owner });
  const deal = await describeObject(cu.org.id, 'Deal');
  const stageOrder = (deal?.byApi.stage?.settings.values ?? []).map((v) => v.value);
  const stages = [...a.stages].sort((x, y) => stageOrder.indexOf(x.stage) - stageOrder.indexOf(y.stage));
  const base = new URLSearchParams({ view: 'pipeline', months: String(months), ...(team ? { team } : {}), ...(owner ? { owner } : {}) });
  const drillHref = (d: string) => `${appHref}/analysis?${new URLSearchParams({ ...Object.fromEntries(base), drill: d })}#drill`;
  const people = new Map(a.people.map((p) => [p.id, p.name]));

  // Drill-down: the deals behind a number.
  const [kind, value] = drill.split(':', 2);
  const drillDeals =
    kind === 'stage'
      ? a.deals.open.filter((d) => str(d.values.stage) === value)
      : kind === 'lost'
        ? a.deals.lost.filter((d) => (str(d.values.lossReason) || 'Not given') === value)
        : kind === 'won'
          ? a.deals.won.filter((d) => str(d.values.closeDate).startsWith(value))
          : kind === 'owner'
            ? [...a.deals.open, ...a.deals.won].filter((d) => d.values.ownerId === value)
            : [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">Sales Analysis</h1>
        <p className="text-sm text-muted">Pipeline, why deals are lost, where enquiries come from and what campaigns return, month by month and person by person. The filters apply to every section; click a number to see the deals behind it.</p>
      </div>

      {tabs}
      {await filterBar(a.people)}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
        <Kpi label="Open pipeline" value={inr(a.kpis.pipeline)} hint={`${a.kpis.openCount} deals`} />
        <Kpi label="Weighted" value={inr(a.kpis.weighted)} hint="Amount × probability" />
        <Kpi label="Won" value={inr(a.kpis.won)} hint={`${a.kpis.wonCount} deals`} />
        <Kpi label="Win rate" value={pc(a.kpis.winRate)} hint="Won of closed" />
        <Kpi label="Average deal" value={inr(a.kpis.avgDeal)} />
        <Kpi label="Sales cycle" value={a.kpis.cycleDays === null ? '—' : `${a.kpis.cycleDays} days`} />
        <Kpi label="Enquiries" value={String(a.kpis.enquiries)} />
        <Kpi label="Converted" value={pc(a.kpis.conversion)} hint="Of those enquiries" />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Section title="Pipeline by stage" hint="Open deals. Days in stage: since the deal last moved.">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Stage</th>
                <th className={TH}>Deals</th>
                <th className={TH}>Amount</th>
                <th className={TH}>Weighted</th>
                <th className={TH}>Days in stage</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {stages.map((s) => (
                <tr key={s.stage}>
                  <td className="px-4 py-2">{s.stage}</td>
                  <td className={TD}>
                    <Link className="text-el hover:underline" href={drillHref(`stage:${s.stage}`)}>
                      {s.count}
                    </Link>
                  </td>
                  <td className={TD}>{inr(s.amount)}</td>
                  <td className={TD}>{inr(s.weighted)}</td>
                  <td className={TD}>{s.avgAge ?? '—'}</td>
                  <td className="w-32 px-4">
                    <Bar value={s.amount} max={Math.max(...stages.map((x) => x.amount))} />
                  </td>
                </tr>
              ))}
              {!stages.length && (
                <tr>
                  <td className="px-4 py-3 text-muted" colSpan={6}>
                    No open deals.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Section>

        <Section title="Why deals were lost" hint={`${a.lostCount} lost in the period`}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Reason</th>
                <th className={TH}>Deals</th>
                <th className={TH}>Amount</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {a.reasons.map((r) => (
                <tr key={r.reason}>
                  <td className="px-4 py-2">{r.reason}</td>
                  <td className={TD}>
                    <Link className="text-el hover:underline" href={drillHref(`lost:${r.reason}`)}>
                      {r.count}
                    </Link>
                  </td>
                  <td className={TD}>{inr(r.amount)}</td>
                  <td className="w-32 px-4">
                    <Bar value={r.count} max={a.reasons[0]?.count ?? 0} />
                  </td>
                </tr>
              ))}
              {!a.reasons.length && (
                <tr>
                  <td className="px-4 py-3 text-muted" colSpan={4}>
                    No lost deals in the period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Section>

        <Section title="Enquiry sources" hint="Enquiries received in the period, how many converted and the won value of the deals they became.">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Source</th>
                <th className={TH}>Enquiries</th>
                <th className={TH}>Converted</th>
                <th className={TH}>Won value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {a.sources.map((s) => (
                <tr key={s.source}>
                  <td className="px-4 py-2">{s.source}</td>
                  <td className={TD}>{s.enquiries}</td>
                  <td className={TD}>
                    {s.converted} <span className="text-xs text-muted">({pc(s.conversion)})</span>
                  </td>
                  <td className={TD}>{inr(s.wonValue)}</td>
                </tr>
              ))}
              {!a.sources.length && (
                <tr>
                  <td className="px-4 py-3 text-muted" colSpan={4}>
                    No enquiries in the period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Section>

        <Section title="Campaign return" hint="Won deals linked to each campaign against its actual cost (or budget). ROI = (won − cost) ÷ cost.">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Campaign</th>
                <th className={TH}>Enquiries</th>
                <th className={TH}>Deals</th>
                <th className={TH}>Won</th>
                <th className={TH}>Cost</th>
                <th className={TH}>ROI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {a.campaigns.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2">
                    <Link href={`${appHref}/Campaign/${c.id}`} className="text-el hover:underline">
                      {c.name}
                    </Link>
                  </td>
                  <td className={TD}>{c.enquiries}</td>
                  <td className={TD}>{c.deals}</td>
                  <td className={TD}>{inr(c.revenue)}</td>
                  <td className={TD}>{inr(c.cost)}</td>
                  <td className={`${TD} ${c.roi !== null && c.roi < 0 ? 'text-red-700' : ''}`}>{pc(c.roi)}</td>
                </tr>
              ))}
              {!a.campaigns.length && (
                <tr>
                  <td className="px-4 py-3 text-muted" colSpan={6}>
                    No campaigns with enquiries, deals or costs.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Section>
      </div>

      <Section title="Month by month" hint="Enquiries received, deals created, won by closing date, average won deal and win rate.">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className={TH}>Month</th>
              <th className={TH}>Enquiries</th>
              <th className={TH}>Deals created</th>
              <th className={TH}>Won</th>
              <th className={TH}>Won value</th>
              <th className={TH} />
              <th className={TH}>Average deal</th>
              <th className={TH}>Win rate</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {a.trend.map((t) => (
              <tr key={t.month}>
                <td className="px-4 py-2">{formatDateIN(`${t.month}-01`).replace(/^\d+\s/, '')}</td>
                <td className={TD}>{t.enquiries}</td>
                <td className={TD}>{t.created}</td>
                <td className={TD}>
                  {t.won ? (
                    <Link className="text-el hover:underline" href={drillHref(`won:${t.month}`)}>
                      {t.won}
                    </Link>
                  ) : (
                    0
                  )}
                </td>
                <td className={TD}>{inr(t.wonValue)}</td>
                <td className="w-32 px-4">
                  <Bar value={t.wonValue} max={Math.max(...a.trend.map((x) => x.wonValue))} />
                </td>
                <td className={TD}>{inr(t.avgDeal)}</td>
                <td className={TD}>{pc(t.winRate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Team" hint="Open pipeline, won in the period, activities completed, follow-ups overdue, and this month against target (Sales Targets).">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className={TH}>Salesperson</th>
              <th className={TH}>Open deals</th>
              <th className={TH}>Pipeline</th>
              <th className={TH}>Won</th>
              <th className={TH}>Win rate</th>
              <th className={TH}>Activities done</th>
              <th className={TH}>Overdue</th>
              <th className={TH}>This month / target</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {a.team.map((t) => (
              <tr key={t.id}>
                <td className="px-4 py-2">
                  <Link className="text-el hover:underline" href={drillHref(`owner:${t.id}`)}>
                    {t.name}
                  </Link>
                </td>
                <td className={TD}>{t.open}</td>
                <td className={TD}>{inr(t.pipeline)}</td>
                <td className={TD}>{inr(t.won)}</td>
                <td className={TD}>{pc(t.winRate)}</td>
                <td className={TD}>{t.activities}</td>
                <td className={`${TD} ${t.overdue ? 'text-red-700' : ''}`}>{t.overdue}</td>
                <td className={TD}>
                  {inr(t.wonMonth)}
                  {t.target > 0 && (
                    <span className="text-xs text-muted">
                      {' '}
                      / {inr(t.target)} ({t.attainment}%)
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {!a.team.length && (
              <tr>
                <td className="px-4 py-3 text-muted" colSpan={8}>
                  No activity in the period.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Section>

      {(a.currentMrr > 0 || a.renewals.length > 0) && (
        <div className="grid gap-5 xl:grid-cols-2">
          <Section title={`Monthly recurring revenue: ${inr(a.currentMrr)}`} hint="Subscriptions active at each month end, per month (yearly plans count a twelfth).">
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {a.mrr.map((m) => (
                  <tr key={m.month}>
                    <td className="px-4 py-2">{formatDateIN(`${m.month}-01`).replace(/^\d+\s/, '')}</td>
                    <td className={TD}>{inr(m.mrr)}</td>
                    <td className={`${TD} text-xs text-muted`}>{m.count} active</td>
                    <td className="w-40 px-4">
                      <Bar value={m.mrr} max={Math.max(...a.mrr.map((x) => x.mrr))} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
          <Section title="Renewals due in 60 days" hint="Active subscriptions with an end date coming up.">
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {a.renewals.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2">
                      <Link href={`${appHref}/Subscription/${r.id}`} className="text-el hover:underline">
                        {r.name}
                      </Link>
                    </td>
                    <td className={TD}>{formatDateIN(r.endDate)}</td>
                    <td className={TD}>{inr(r.mrr)}/month</td>
                  </tr>
                ))}
                {!a.renewals.length && (
                  <tr>
                    <td className="px-4 py-3 text-muted">None due.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </Section>
        </div>
      )}

      {drill && (
        <section id="drill" className="card overflow-hidden">
          <div className="flex items-center border-b border-line px-5 py-3">
            <h2 className="font-semibold">
              Deals: {kind === 'owner' ? people.get(value) : value} <span className="font-normal text-muted">({drillDeals.length})</span>
            </h2>
            <Link href={`${appHref}/analysis?${base}`} className="btn-ghost ml-auto !py-1 text-xs">
              Close
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Deal</th>
                  <th className={TH}>Stage</th>
                  <th className={TH}>Amount</th>
                  <th className={TH}>Closing</th>
                  <th className={TH}>Owner</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {drillDeals.slice(0, 500).map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-2">
                      <Link href={`${appHref}/Deal/${d.id}`} className="text-el hover:underline">
                        {str(d.values.name)}
                      </Link>
                    </td>
                    <td className="px-4 py-2">{str(d.values.stage)}</td>
                    <td className={TD}>{inr(Number(d.values.amount) || 0)}</td>
                    <td className={TD}>{d.values.closeDate ? formatDateIN(d.values.closeDate) : '—'}</td>
                    <td className="px-4 py-2">{people.get(str(d.values.ownerId)) ?? ''}</td>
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
