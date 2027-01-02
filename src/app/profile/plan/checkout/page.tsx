import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { Check, ChevronLeft, Lock, Minus, Plus } from 'lucide-react';
import { PayButton, StarterButton } from '@/components/billing/pay-button';
import { APP_CATALOG, APP_KEYS, parseApps, type AppKey } from '@/lib/app-catalog';
import { managesPlan, requireUser } from '@/lib/auth/current';
import { billingState, checkoutHref, checkoutQuote, formatDay, offerOf, selectionOf } from '@/lib/billing';
import { ELEMENTS } from '@/lib/elements';
import { normaliseApps, OFFERS, rupees, TERMS, TRIAL_DAYS, YEARLY_BILLED_MONTHS } from '@/lib/pricing';

export const metadata: Metadata = { title: 'Pay for your plan' };

export default function CheckoutPage(props: PageProps<'/profile/plan/checkout'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Checkout searchParams={props.searchParams} />
    </Suspense>
  );
}

async function Checkout({ searchParams }: { searchParams: PageProps<'/profile/plan/checkout'>['searchParams'] }) {
  const cu = await requireUser({ whileLocked: true });
  const isAdmin = managesPlan(cu);
  const sub = cu.org.subscription;
  const state = billingState(sub);
  const sp = await searchParams;

  // What to pay for: the link's choice, else the plan chosen at sign-up or the current one.
  const base = sub?.order ? { apps: sub.order.apps, months: sub.order.months, users: sub.order.users ?? sub.users ?? 1 } : selectionOf(sub);
  const fromLink = parseApps(typeof sp.apps === 'string' ? sp.apps : '');
  const apps: AppKey[] = normaliseApps(fromLink.length ? fromLink : parseApps(base.apps).length ? parseApps(base.apps) : ['crm']);
  const monthsParam = Number(typeof sp.months === 'string' ? sp.months : base.months);
  const months = monthsParam === 1 ? 1 : 12;
  const usersParam = Math.floor(Number(typeof sp.users === 'string' ? sp.users : base.users));
  const users = usersParam >= 1 && usersParam <= 500 ? usersParam : 1;
  const link = { plan: 'standard' as const, apps, months, users };
  // The first-year discount is the workspace's own; the server works it out again at payment.
  const c = checkoutQuote(sub, { ...link, offer: offerOf(sub, cu.org.createdAt) });
  const q = c.quote;
  const fire = ELEMENTS.fire;
  const toggled = (k: AppKey) => (apps.includes(k) ? apps.filter((a) => a !== k) : [...apps, k]);
  const allApps = q.bundle === 'all';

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
              : state.reason === 'trial-ended'
                ? `Your ${TRIAL_DAYS}-day free trial has ended and your apps are locked. ${isAdmin ? 'Pay for your plan to open them again, or carry on with the free plan; your data is safe.' : 'Ask your administrator to pay for the plan; your data is safe.'}`
                : state.reason === 'cancelled'
                  ? `Your plan was cancelled and has ended. ${isAdmin ? 'Pay for a plan to use your apps again.' : 'Ask your administrator to pay for a plan to use the apps again.'}`
                : `Your plan ended on ${state.paidUntil ? formatDay(state.paidUntil) : 'its renewal date'} and your apps are locked. ${isAdmin ? 'Renew to open them again; your data is safe.' : 'Ask your administrator to renew it; your data is safe.'}`}
            {state.readUntil && state.readUntil > new Date() && (
              <span className="mt-2 block">
                <Link href="/?view=1" className="font-medium underline">
                  Open your data
                </Link>{' '}
                to read and export it until {formatDay(state.readUntil)}.
              </span>
            )}
          </p>
        </div>
      )}

      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{state.kind === 'active' ? 'Change your plan' : state.kind === 'due' || (state.kind === 'unpaid' && state.reason === 'expired') ? 'Renew your plan' : 'Pay for your plan'}</h1>
        <p className="text-sm text-muted">Pay for the apps you use and the people who sign in. Prices are in rupees; GST at 18% is added.</p>
        {state.kind === 'trial' && <p className="mt-1 text-sm text-emerald-700">You are on your free trial until {formatDay(state.trialEnds)}. Paying now starts your paid term today.</p>}
      </div>

      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-5">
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
                  <Link key={k} href={checkoutHref({ ...link, apps: next })} className={cls} aria-pressed={on}>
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
            <h2 className="text-sm font-semibold">Logins</h2>
            <p className="text-xs text-muted">{allApps ? 'Every login is free with All Apps.' : 'Everyone who signs in, including you.'}</p>
            <div className="mt-2 inline-flex items-center rounded-lg border border-line bg-white text-sm">
              {users > 1 ? (
                <Link href={checkoutHref({ ...link, users: users - 1 })} aria-label="One fewer login" className="grid h-8 w-8 place-items-center hover:bg-gray-50">
                  <Minus className="h-4 w-4" />
                </Link>
              ) : (
                <span className="grid h-8 w-8 place-items-center text-gray-300">
                  <Minus className="h-4 w-4" />
                </span>
              )}
              <span className="w-12 border-x border-line text-center tabular-nums leading-8">{users}</span>
              <Link href={checkoutHref({ ...link, users: Math.min(500, users + 1) })} aria-label="One more login" className="grid h-8 w-8 place-items-center hover:bg-gray-50">
                <Plus className="h-4 w-4" />
              </Link>
            </div>
          </section>
          <section>
            <h2 className="text-sm font-semibold">Billing</h2>
            <div className="mt-2 inline-flex rounded-lg border border-line bg-white p-0.5 text-sm">
              {TERMS.map((t) => (
                <Link key={t.months} href={checkoutHref({ ...link, months: t.months })} className={`rounded-md px-3 py-1 ${t.months === months ? 'bg-gray-900 text-white' : 'text-gray-700'}`} aria-current={t.months === months}>
                  {t.label}
                </Link>
              ))}
            </div>
          </section>
        </div>

        <aside className="h-fit rounded-2xl border border-line bg-white p-5 shadow-sm">
          <h2 className="font-semibold">{q.plan.name}</h2>
          <dl className="mt-3 space-y-1.5 text-sm">
            {q.lines.map((l) => (
              <div key={l.label} className="flex justify-between gap-3 text-gray-600">
                <dt>{l.label}</dt>
                <dd className="whitespace-nowrap">{rupees(l.amount)}/mo</dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-line pt-1.5 text-gray-600">
              <dt>
                {rupees(q.perMonth)} × {q.billedMonths} month{q.billedMonths > 1 ? 's' : ''}
                {q.months === 12 && <span className="text-xs text-emerald-700"> (12 − {12 - YEARLY_BILLED_MONTHS} free)</span>}
              </dt>
              <dd>{rupees(q.list)}</dd>
            </div>
            {q.offer && (
              <div className="flex justify-between font-medium text-emerald-700">
                <dt>
                  {OFFERS[q.offer].label} −{Math.round(OFFERS[q.offer].discount * 100)}%
                </dt>
                <dd>−{rupees(q.offerSaving)}</dd>
              </div>
            )}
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
          <p className="mt-2 text-xs text-muted">Covers {q.months === 12 ? 'a year' : 'a month'} from today. Nothing renews by itself: we email your administrators 14, 7 and 1 days before it ends.</p>
          <div className="mt-4">
            {!isAdmin ? (
              <p className="text-sm text-muted">Only an administrator can pay for the plan.</p>
            ) : c.coveredByCredit ? (
              <p className="text-sm text-muted">This costs less than what&apos;s left of your current plan. Make this change when it ends{state.kind === 'active' ? ` on ${formatDay(state.paidUntil)}` : ''}.</p>
            ) : (
              c.amount === 0 ? (
                <p className="text-sm text-muted">This choice costs nothing, so there is nothing to pay.</p>
              ) : (
                <PayButton selection={link} label={`Pay ${rupees(c.amount)}`} color={fire.dark} />
              )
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
