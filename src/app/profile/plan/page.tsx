import { Suspense } from 'react';
import { Pangolin } from '@/components/mascot/pangolin-mood';
import { ArrowUpRight, Check, Sparkles } from 'lucide-react';
import { IndustryForm } from '@/components/profile/plan-settings';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { elementOf, ELEMENTS } from '@/lib/elements';
import { industryOf } from '@/lib/industries';
import { planUsage } from '@/lib/plan-limits';
import { ElementIcon } from '@/components/icons';
import { APP_CATALOG, APP_KEYS, isAppKey } from '@/lib/app-catalog';
import Link from 'next/link';
import { billingState, checkoutHref, formatDay } from '@/lib/billing';
import { appRate, appsLabel, isPlanKey, nextPlan, PLANS, priceLabel, quote, rupees, subscribedApps, UPGRADE_URL, yearlySaving } from '@/lib/pricing';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Your Plan' };

export default function PlanPage(props: PageProps<'/profile/plan'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Plan searchParams={props.searchParams} />
    </Suspense>
  );
}

const billedLabel = (months: number) => (months === 1 ? 'Billed monthly' : months === 12 ? 'Billed yearly' : `Billed every ${months / 12} years`);

function addMonths(iso: string, months: number) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  d.setMonth(d.getMonth() + months);
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(d);
}

function Ticks({ items }: { items: string[] }) {
  return (
    <ul className="mt-4 space-y-1.5 text-sm">
      {items.map((t) => (
        <li key={t} className="flex gap-2">
          <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {t}
        </li>
      ))}
    </ul>
  );
}

/** Used against the limit; a bar only when there is a limit. */
function Meter({ label, used, limit, hint }: { label: string; used: number; limit: number | null; hint?: string }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const tone = pct >= 100 ? 'bg-red-600' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-600';
  return (
    <div className="bg-white p-4">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold">
        {used.toLocaleString('en-IN')}
        <span className="text-sm font-normal text-muted"> / {limit === null ? 'unlimited' : limit.toLocaleString('en-IN')}</span>
      </dd>
      {limit !== null && (
        <dd className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-100" aria-hidden>
          <div className={`h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
        </dd>
      )}
      {hint && <dd className="mt-1 text-xs text-muted">{hint}</dd>}
    </div>
  );
}

async function Plan({ searchParams }: { searchParams: PageProps<'/profile/plan'>['searchParams'] }) {
  const cu = await requireUser();
  const isAdmin = hasSystemPermission(cu, 'customizeApplication');
  const sub = cu.org.subscription;
  const industry = industryOf(cu.org.industry);
  const usage = await planUsage(cu);
  const plan = usage.plan;
  const apps = subscribedApps(sub);
  // Workspaces created before plans are treated as yearly.
  const months = sub?.months ?? 12;
  const q = quote({ apps, plan: plan.key, months: months === 1 ? 1 : 12 });
  const billing = billingState(sub);
  // Paid online: the end of the paid term. Older paid workspaces: the anniversary of the start.
  const renews = billing.kind === 'active' || billing.kind === 'due' ? formatDay(billing.paidUntil) : billing.kind === 'legacy' && sub?.startedAt && q.perMonth > 0 ? addMonths(sub.startedAt, months) : null;
  const sp = await searchParams;
  const up = nextPlan(plan.key);
  const upQuote = up ? quote({ apps, plan: up.key, months: 12 }) : null;
  const fire = ELEMENTS.fire;
  const nearLimit =
    (plan.limits.contacts !== null && usage.contacts >= plan.limits.contacts * 0.8) || (plan.limits.quotesPerMonth !== null && usage.quotesThisMonth >= plan.limits.quotesPerMonth * 0.8);
  // ?add=finance: someone opened an app the workspace doesn't have.
  const wanted = sp.add;
  const add = isAppKey(wanted) && !apps.includes(wanted) ? wanted : null;
  const priced = plan.key === 'starter' ? 'growth' : plan.key;

  return (
    <div className="space-y-8">
      {sp.paid && (
        <p className="flex items-center gap-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900" role="status">
          <Pangolin mood="excited" size={72} />
          <span>Thank you. Your payment went through and your plan is updated{renews ? ` until ${renews}` : ''}.</span>
        </p>
      )}
      {add && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <strong>{APP_CATALOG[add].name}</strong> ({APP_CATALOG[add].subtitle}) is not part of your plan yet. {isAdmin ? 'Add it below.' : 'Ask your administrator to add it.'}
        </p>
      )}

      {/* Current plan */}
      <section>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-muted">Your plan</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">
          Vinnora <span style={{ color: fire.primary }}>{plan.name}</span>
        </h1>
        <p className="mt-1 text-muted">
          {appsLabel(apps)}
          {q.perMonth > 0 ? ` · ${rupees(q.perMonth)} a month for the company · ${billedLabel(months)}` : ' · Free forever'}
          {q.combo ? ` · ${q.combo.name} combo price` : ''}
          {renews ? ` · ${billing.kind === 'due' ? 'Ended' : billing.kind === 'legacy' ? 'Renews' : 'Paid until'} ${renews}` : ''}
          {industry ? ` · Set up for ${industry.label}` : ''}
        </p>

        {isAdmin && (billing.kind === 'active' || billing.kind === 'due') && (
          <Link href="/profile/plan/checkout" className="btn-secondary mt-3">
            Renew or change plan
          </Link>
        )}

        <dl className="mt-5 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3">
          <Meter label="Users" used={usage.users} limit={plan.limits.users} />
          <Meter label="Customers and contacts" used={usage.contacts} limit={plan.limits.contacts} hint="Sample data doesn't count" />
          <Meter label="Quotations this month" used={usage.quotesThisMonth} limit={plan.limits.quotesPerMonth} />
        </dl>
      </section>

      {/* Apps in the plan, and the ones that could be added */}
      <section>
        <h2 className="text-lg font-semibold">Your apps</h2>
        <p className="text-sm text-muted">Customers, contacts and products are shared, so a new app starts with your data already in it.</p>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {APP_KEYS.map((k) => {
            const a = APP_CATALOG[k];
            const e = elementOf(a.element);
            const have = apps.includes(k);
            const withIt = quote({ apps: [...apps, k], plan: priced, months: 12 });
            const without = quote({ apps, plan: priced, months: 12 });
            const extra = withIt.perMonth - (plan.key === 'starter' ? quote({ apps, plan: 'growth', months: 12 }).perMonth : without.perMonth);
            return (
              <li key={k} className={`rounded-xl border bg-white p-4 ${k === add ? 'ring-2 ring-amber-400' : 'border-line'}`}>
                <div className="flex items-center gap-3">
                  <span className="grid h-9 w-9 place-items-center rounded-lg text-white" style={{ background: e.gradient }}>
                    <ElementIcon element={a.element} className="h-4.5 w-4.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold" style={{ color: e.dark }}>
                      {a.name}
                    </div>
                    <div className="text-xs text-muted">{a.subtitle}</div>
                  </div>
                  {have && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">In your plan</span>}
                </div>
                {!have && (
                  <div className="mt-3 text-sm">
                    <p className="text-gray-700">{a.summary}</p>
                    <p className="mt-2">
                      <span className="font-semibold">+{rupees(extra)}</span>
                      <span className="text-muted"> a month, billed yearly{withIt.combo && withIt.combo !== without.combo ? ` · ${withIt.combo.name} combo price` : ''}</span>
                    </p>
                    <p className="text-xs text-muted">or {rupees(appRate(k, priced).monthly)} a month billed monthly</p>
                    {isAdmin && (
                      <Link href={checkoutHref({ plan: priced, apps: [...apps, k], months: 12 })} className="mt-2 inline-flex items-center gap-1 text-sm font-medium hover:underline" style={{ color: e.primary }}>
                        Add {a.name} <ArrowUpRight className="h-4 w-4" />
                      </Link>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {/* The one recommended next step */}
      {up && upQuote ? (
        <section className="overflow-hidden rounded-2xl border border-line bg-white">
          <div className="grid gap-6 p-6 md:grid-cols-[minmax(0,1fr)_16rem] md:p-8">
            <div className="min-w-0">
              <p className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${nearLimit ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-800'}`}>
                <Sparkles className="h-3.5 w-3.5" /> {nearLimit ? "You're close to your plan's limits" : 'Recommended for you'}
              </p>
              <h2 className="mt-3 text-2xl font-semibold tracking-tight">
                Move up to <span style={{ color: fire.primary }}>{up.name}</span>
              </h2>
              <p className="mt-1 text-muted">One price for the whole company. Your data and settings stay as they are.</p>
              <Ticks items={up.features} />
            </div>
            <div className="flex flex-col justify-center rounded-xl p-5" style={{ background: fire.tint }}>
              <div className="text-xs" style={{ color: fire.dark }}>
                {up.name} · {appsLabel(apps)}
              </div>
              <div className="mt-1 text-3xl font-bold tracking-tight">{priceLabel(upQuote.perMonth)}</div>
              <div className="text-xs text-muted">a month, billed yearly</div>
              <div className="mt-1 text-xs text-muted">save {rupees(yearlySaving(apps, up.key))} a year against monthly billing</div>
              {isAdmin ? (
                <Link href={checkoutHref({ plan: up.key, apps, months: 12 })} className="btn-primary mt-4 justify-center !bg-slate-900">
                  Upgrade to {up.name} <ArrowUpRight className="h-4 w-4" />
                </Link>
              ) : (
                <p className="mt-4 text-xs text-muted">Ask your administrator to upgrade.</p>
              )}
              <p className="mt-2 text-center text-xs text-muted">Pay online, switch straight away · prices exclude GST</p>
            </div>
          </div>
        </section>
      ) : (
        <section className="rounded-2xl border border-line bg-white p-6 text-center">
          <h2 className="text-xl font-semibold">
            You&apos;re on our <span style={{ color: fire.primary }}>top plan</span>
          </h2>
          <p className="mt-1 text-sm text-muted">Need more than {plan.limits.users} users? Talk to us any time.</p>
          <a href={UPGRADE_URL} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm font-medium hover:underline" style={{ color: fire.primary }}>
            Talk to us <ArrowUpRight className="h-4 w-4" />
          </a>
        </section>
      )}

      {isAdmin && sub?.payments?.length ? (
        <section>
          <h2 className="text-lg font-semibold">Payments</h2>
          <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-white">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">Paid on</th>
                  <th className="px-4 py-2 font-medium">For</th>
                  <th className="px-4 py-2 font-medium">Until</th>
                  <th className="px-4 py-2 text-right font-medium">Amount (with GST)</th>
                  <th className="px-4 py-2 font-medium">Payment ID</th>
                </tr>
              </thead>
              <tbody>
                {[...sub.payments].reverse().map((p) => (
                  <tr key={p.paymentId} className="border-t border-line">
                    <td className="px-4 py-2">{formatDay(new Date(p.paidAt))}</td>
                    <td className="px-4 py-2">
                      {isPlanKey(p.plan) ? PLANS[p.plan].name : p.plan} · {appsLabel(p.apps.filter(isAppKey))} · {p.months === 12 ? 'yearly' : 'monthly'}
                    </td>
                    <td className="px-4 py-2">{formatDay(new Date(p.periodEnd))}</td>
                    <td className="px-4 py-2 text-right">{rupees(p.amount)}</td>
                    <td className="px-4 py-2 font-mono text-xs text-muted">{p.paymentId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <IndustryForm initial={cu.org.industry ?? ''} readOnly={!isAdmin} />
    </div>
  );
}
