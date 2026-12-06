import { Suspense } from 'react';
import { ArrowUpRight, Check, Sparkles } from 'lucide-react';
import { IndustryForm } from '@/components/profile/plan-settings';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { ELEMENTS } from '@/lib/elements';
import { industryOf } from '@/lib/industries';
import { planUsage } from '@/lib/plan-limits';
import { nextPlan, priceLabel, rupees, UPGRADE_URL, yearlySaving } from '@/lib/pricing';

export default function PlanPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Plan />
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

async function Plan() {
  const cu = await requireUser();
  const isAdmin = hasSystemPermission(cu, 'customizeApplication');
  const sub = cu.org.subscription;
  const industry = industryOf(cu.org.industry);
  const usage = await planUsage(cu);
  const plan = usage.plan;
  // Workspaces created before plans are treated as yearly.
  const months = sub?.months ?? 12;
  const perMonth = months === 1 ? plan.monthly : plan.yearly;
  const renews = sub?.startedAt && perMonth > 0 ? addMonths(sub.startedAt, months) : null;
  const up = nextPlan(plan.key);
  const fire = ELEMENTS.fire;
  const nearLimit =
    (plan.limits.contacts !== null && usage.contacts >= plan.limits.contacts * 0.8) || (plan.limits.quotesPerMonth !== null && usage.quotesThisMonth >= plan.limits.quotesPerMonth * 0.8);

  return (
    <div className="space-y-8">
      {/* Current plan */}
      <section>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-muted">Your plan</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">
          Vinnora CRM <span style={{ color: fire.primary }}>{plan.name}</span>
        </h1>
        <p className="mt-1 text-muted">
          {perMonth > 0 ? `${rupees(perMonth)} a month for the company · ${billedLabel(months)}` : 'Free forever'}
          {renews ? ` · Renews ${renews}` : ''}
          {industry ? ` · Set up for ${industry.label}` : ''}
        </p>

        <dl className="mt-5 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3">
          <Meter label="Users" used={usage.users} limit={plan.limits.users} />
          <Meter label="Customers and contacts" used={usage.contacts} limit={plan.limits.contacts} hint="Sample data doesn't count" />
          <Meter label="Quotations this month" used={usage.quotesThisMonth} limit={plan.limits.quotesPerMonth} />
        </dl>
      </section>

      {/* The one recommended next step */}
      {up ? (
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
                {up.name} plan
              </div>
              <div className="mt-1 text-3xl font-bold tracking-tight">{priceLabel(up.yearly)}</div>
              <div className="text-xs text-muted">a month, billed yearly</div>
              <div className="mt-1 text-xs text-muted">
                or {rupees(up.monthly)} billed monthly · save {rupees(yearlySaving(up))} a year
              </div>
              {isAdmin ? (
                <a href={UPGRADE_URL} target="_blank" rel="noopener noreferrer" className="btn-primary mt-4 justify-center !bg-slate-900">
                  Upgrade to {up.name} <ArrowUpRight className="h-4 w-4" />
                </a>
              ) : (
                <p className="mt-4 text-xs text-muted">Ask your administrator to upgrade.</p>
              )}
              <p className="mt-2 text-center text-xs text-muted">Our team sets it up for you · prices exclude GST</p>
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

      <IndustryForm initial={cu.org.industry ?? ''} readOnly={!isAdmin} />
    </div>
  );
}
