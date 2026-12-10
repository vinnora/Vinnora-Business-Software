import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { Check, ChevronLeft, Lock } from 'lucide-react';
import { PayButton, StarterButton } from '@/components/billing/pay-button';
import { APP_CATALOG, APP_KEYS, parseApps, type AppKey } from '@/lib/app-catalog';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { billingState, checkoutHref, checkoutQuote, formatDay, selectionOf } from '@/lib/billing';
import { ELEMENTS } from '@/lib/elements';
import { isPlanKey, PLANS, rupees, TERMS, type PlanKey } from '@/lib/pricing';

export const metadata: Metadata = { title: 'Pay for your plan' };

export default function CheckoutPage(props: PageProps<'/profile/plan/checkout'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Checkout searchParams={props.searchParams} />
    </Suspense>
  );
}

const PAID_PLANS: PlanKey[] = ['growth', 'scale'];

async function Checkout({ searchParams }: { searchParams: PageProps<'/profile/plan/checkout'>['searchParams'] }) {
  const cu = await requireUser();
  const isAdmin = hasSystemPermission(cu, 'customizeApplication');
  const sub = cu.org.subscription;
  const state = billingState(sub);
  const sp = await searchParams;

  // What to pay for: the link's choice, else the plan chosen at sign-up or the current one.
  const base = sub?.order ? { plan: sub.order.plan, apps: sub.order.apps, months: sub.order.months } : selectionOf(sub);
  const planParam = typeof sp.plan === 'string' ? sp.plan : base.plan;
  const plan: PlanKey = isPlanKey(planParam) && planParam !== 'starter' ? planParam : 'growth';
  const fromLink = parseApps(typeof sp.apps === 'string' ? sp.apps : '');
  const apps: AppKey[] = fromLink.length ? fromLink : parseApps(base.apps).length ? parseApps(base.apps) : ['crm'];
  const monthsParam = Number(typeof sp.months === 'string' ? sp.months : base.months);
  const months = monthsParam === 1 ? 1 : 12;
  const sel = { plan, apps, months };
  const c = checkoutQuote(sub, sel);
  const q = c.quote;
  const fire = ELEMENTS.fire;
  const toggled = (k: AppKey) => (apps.includes(k) ? apps.filter((a) => a !== k) : [...apps, k]);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {state.kind !== 'unpaid' && (
        <Link href="/profile/plan" className="inline-flex items-center gap-1 text-sm text-muted hover:text-gray-900">
          <ChevronLeft className="h-4 w-4" /> Your plan
        </Link>
      )}

      {state.kind === 'unpaid' && (
        <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            {state.reason === 'new'
              ? `Welcome to Vinnora. Pay for your plan to open your apps${isAdmin ? '' : ': ask your administrator to finish this'}.`
              : `Your plan ended on ${state.paidUntil ? formatDay(state.paidUntil) : 'its renewal date'} and your apps are locked. ${isAdmin ? 'Renew to open them again; your data is safe.' : 'Ask your administrator to renew it; your data is safe.'}`}
          </p>
        </div>
      )}

      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{state.kind === 'active' ? 'Change your plan' : state.kind === 'due' || (state.kind === 'unpaid' && state.reason === 'expired') ? 'Renew your plan' : 'Pay for your plan'}</h1>
        <p className="text-sm text-muted">One price for the whole company. Prices are in rupees; GST at 18% is added.</p>
      </div>

      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-5">
          <section>
            <h2 className="text-sm font-semibold">Team size</h2>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {PAID_PLANS.map((k) => (
                <Link key={k} href={checkoutHref({ ...sel, plan: k })} className={`rounded-xl border bg-white p-3 text-sm ${k === plan ? 'border-gray-900 ring-1 ring-gray-900' : 'border-line hover:border-gray-400'}`} aria-current={k === plan}>
                  <div className="font-semibold">{PLANS[k].name}</div>
                  <div className="text-xs text-muted">Up to {PLANS[k].limits.users} users</div>
                </Link>
              ))}
            </div>
          </section>
          <section>
            <h2 className="text-sm font-semibold">Apps</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {APP_KEYS.map((k) => {
                const on = apps.includes(k);
                const next = toggled(k);
                const label = (
                  <>
                    {on && <Check className="h-3.5 w-3.5" />} {APP_CATALOG[k].name}
                  </>
                );
                const cls = `inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm ${on ? 'border-gray-900 bg-gray-900 text-white' : 'border-line bg-white text-gray-700 hover:border-gray-400'}`;
                return next.length ? (
                  <Link key={k} href={checkoutHref({ ...sel, apps: next })} className={cls} aria-pressed={on}>
                    {label}
                  </Link>
                ) : (
                  <span key={k} className={cls} title="Keep at least one app">
                    {label}
                  </span>
                );
              })}
            </div>
          </section>
          <section>
            <h2 className="text-sm font-semibold">Billing</h2>
            <div className="mt-2 inline-flex rounded-lg border border-line bg-white p-0.5 text-sm">
              {TERMS.map((t) => (
                <Link key={t.months} href={checkoutHref({ ...sel, months: t.months })} className={`rounded-md px-3 py-1 ${t.months === months ? 'bg-gray-900 text-white' : 'text-gray-700'}`} aria-current={t.months === months}>
                  {t.label}
                </Link>
              ))}
            </div>
          </section>
        </div>

        <aside className="h-fit rounded-2xl border border-line bg-white p-5 shadow-sm">
          <h2 className="font-semibold">{q.plan.name} plan</h2>
          <dl className="mt-3 space-y-1.5 text-sm">
            {q.lines.map((l) => (
              <div key={l.app} className="flex justify-between text-gray-600">
                <dt>{APP_CATALOG[l.app].name}</dt>
                <dd>{rupees(l.perMonth)}/mo</dd>
              </div>
            ))}
            {q.combo && (
              <div className="flex justify-between font-medium text-emerald-700">
                <dt>{q.combo.name} combo</dt>
                <dd>−{rupees(q.comboSaving)}/mo</dd>
              </div>
            )}
            <div className="flex justify-between border-t border-line pt-1.5 text-gray-600">
              <dt>
                {rupees(q.perMonth)} × {q.months} month{q.months > 1 ? 's' : ''}
              </dt>
              <dd>{rupees(q.total)}</dd>
            </div>
            {c.credit > 0 && (
              <div className="flex justify-between text-emerald-700">
                <dt>Unused time on your current plan</dt>
                <dd>−{rupees(Math.min(c.credit, q.total))}</dd>
              </div>
            )}
            <div className="flex justify-between text-gray-600">
              <dt>GST 18%</dt>
              <dd>{rupees(c.gst)}</dd>
            </div>
            <div className="flex justify-between border-t border-line pt-1.5 text-base font-semibold">
              <dt>Pay now</dt>
              <dd>{rupees(c.amount)}</dd>
            </div>
          </dl>
          {q.termSaving > 0 && <p className="mt-2 text-xs text-emerald-700">Saves {rupees(q.termSaving)} against paying monthly.</p>}
          <p className="mt-2 text-xs text-muted">Covers {q.months === 12 ? 'a year' : 'a month'} from today. Nothing renews by itself: a reminder shows here a week before it ends.</p>
          <div className="mt-4">
            {!isAdmin ? (
              <p className="text-sm text-muted">Only an administrator can pay for the plan.</p>
            ) : c.coveredByCredit ? (
              <p className="text-sm text-muted">This costs less than what&apos;s left of your current plan. Make this change when it ends{state.kind === 'active' ? ` on ${formatDay(state.paidUntil)}` : ''}.</p>
            ) : (
              <PayButton selection={sel} label={`Pay ${rupees(c.amount)}`} color={fire.dark} />
            )}
          </div>
          <p className="mt-3 text-center text-xs text-muted">Secure payment by Razorpay · UPI, cards, net banking</p>
        </aside>
      </div>

      {isAdmin && state.kind === 'unpaid' && (
        <div className="border-t border-line pt-4 text-center">
          <StarterButton />
        </div>
      )}
    </div>
  );
}
