'use client';

import { Check, Minus, Plus, Sparkles } from 'lucide-react';
import { ElementIcon } from '@/components/icons';
import { APP_CATALOG, APP_KEYS, type AppKey } from '@/lib/app-catalog';
import { elementOf } from '@/lib/elements';
import { alonePerUser, CONTACT_EMAIL, FREE_LIMITS, GST_RATE, normaliseApps, OFFERS, PRICES, quote, rupees, SUGGESTED_BUNDLES, TERMS, TRIAL_DAYS, YEARLY_BILLED_MONTHS, type Selection } from '@/lib/pricing';

export type { Selection as PlanValue } from '@/lib/pricing';

const FREE_MONTHS = 12 - YEARLY_BILLED_MONTHS;

/** Monthly or yearly: switches every price. */
export function TermToggle({ value, onChange }: { value: Selection; onChange: (v: Selection) => void }) {
  return (
    <div className="inline-grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1" role="group" aria-label="Billing">
      {TERMS.map((t) => (
        <button
          key={t.months}
          type="button"
          aria-pressed={value.months === t.months}
          onClick={() => onChange({ ...value, months: t.months })}
          className={`rounded-md px-4 py-1.5 text-sm transition ${value.months === t.months ? 'bg-white font-semibold shadow' : 'text-gray-600 hover:text-gray-900'}`}
        >
          {t.label}
          {t.months === 12 && <span className="ml-1.5 text-xs font-medium text-emerald-700">{FREE_MONTHS} months free</span>}
        </button>
      ))}
    </div>
  );
}

/** What one app costs on its own, for its card. */
function appPrice(k: AppKey): string {
  if (k === 'people') return `HR only · first ${PRICES.freeUsers} users free, then ${rupees(PRICES.peoplePerLogin)} per login · free in All Apps`;
  return `Alone: first ${PRICES.freeUsers} users free, then ${rupees(alonePerUser(k))} per user / month`;
}

/**
 * The apps as cards to tick. On the free plan only one can be chosen. `suggested` apps get a badge;
 * `addOns` are offered as suggested add-ons.
 */
export function AppPicker({ value, onChange, suggested = [], addOns = [] }: { value: Selection; onChange: (v: Selection) => void; suggested?: AppKey[]; addOns?: AppKey[] }) {
  const free = value.plan === 'starter';
  const toggle = (k: AppKey) => {
    if (free) return onChange({ ...value, apps: [k] });
    const on = value.apps.includes(k);
    const apps = on ? value.apps.filter((a) => a !== k) : [...value.apps, k];
    if (apps.length) onChange({ ...value, apps: normaliseApps(apps) });
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {APP_KEYS.map((k) => {
        const a = APP_CATALOG[k];
        const e = elementOf(a.element);
        const on = value.apps.includes(k);
        const isAddOn = addOns.includes(k) && !on && !free;
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            onClick={() => toggle(k)}
            className={`relative flex flex-col rounded-xl border bg-white p-4 text-left transition ${on ? 'ring-2' : isAddOn ? 'border-dashed border-amber-400 hover:border-amber-500' : 'border-line hover:border-slate-400'}`}
            style={on ? { borderColor: e.primary, boxShadow: `0 0 0 2px ${e.primary}` } : undefined}
          >
            <span className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-white" style={{ background: e.gradient }}>
                <ElementIcon element={a.element} className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold" style={{ color: e.dark }}>
                  {a.name}
                </span>
                <span className="block text-xs text-muted">{a.subtitle}</span>
              </span>
              <span className={`grid h-5 w-5 shrink-0 place-items-center border ${free ? 'rounded-full' : 'rounded'} ${on ? 'border-transparent text-white' : 'border-gray-300 text-transparent'}`} style={on ? { background: e.primary } : undefined} aria-hidden>
                <Check className="h-3.5 w-3.5" />
              </span>
            </span>
            <span className="mt-3 text-sm text-gray-700">{a.pitch}</span>
            <span className="mt-3 text-xs font-medium text-gray-800">{free ? `Free for up to ${FREE_LIMITS.users} users` : appPrice(k)}</span>
            {(suggested.includes(k) || isAddOn) && (
              <span className={`absolute -top-2.5 left-3 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white ${isAddOn ? 'bg-amber-500' : 'bg-emerald-600'}`}>
                {isAddOn ? <Plus className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
                {isAddOn ? 'Suggested add-on' : 'Suggested for you'}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Free or paid, and how many people will sign in. */
export function PlanChoice({ value, onChange }: { value: Selection; onChange: (v: Selection) => void }) {
  const free = value.plan === 'starter';
  const q = quote(value);
  const allApps = q.bundle === 'all';
  const setUsers = (n: number) => onChange({ ...value, users: Math.max(1, Math.min(500, Math.floor(n) || 1)) });
  const card = (on: boolean) => `relative flex flex-col rounded-xl border bg-white p-5 text-left transition ${on ? 'border-slate-900 ring-2 ring-slate-900' : 'border-line hover:border-slate-400'}`;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        <button type="button" aria-pressed={free} onClick={() => onChange({ ...value, plan: 'starter', apps: value.apps.slice(0, 1), users: Math.min(value.users, FREE_LIMITS.users ?? 2) })} className={card(free)}>
          <span className="text-lg font-semibold">Free</span>
          <span className="text-xs text-muted">For trying Vinnora, or a very small team</span>
          <ul className="mt-3 space-y-1 text-sm">
            {[`Any one app`, `Up to ${FREE_LIMITS.users} users`, `Up to ${FREE_LIMITS.contacts} customers and contacts`, `${FREE_LIMITS.quotesPerMonth} GST quotations a month`, 'No card needed'].map((f) => (
              <li key={f} className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {f}
              </li>
            ))}
          </ul>
        </button>
        <button type="button" aria-pressed={!free} onClick={() => onChange({ ...value, plan: 'standard' })} className={card(!free)}>
          <span className="absolute -top-2.5 left-4 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white">{TRIAL_DAYS} days free</span>
          <span className="text-lg font-semibold">Paid</span>
          <span className="text-xs text-muted">Pay for the apps you choose and the logins you need</span>
          <ul className="mt-3 space-y-1 text-sm">
            {['As many apps as you need', 'Unlimited customers, contacts and quotations', 'Your own document and email templates', `Try it free for ${TRIAL_DAYS} days, then pay to continue`].map((f) => (
              <li key={f} className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {f}
              </li>
            ))}
          </ul>
        </button>
      </div>
      {!free && q.perMonth === 0 && (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          One app with {q.users === 1 ? 'one login' : `${q.users} logins`} costs nothing, so the limits of Free apply: {FREE_LIMITS.contacts} customers and contacts, and {FREE_LIMITS.quotesPerMonth} quotations a month. Add an app or more logins for unlimited use.
        </p>
      )}
      {!free && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white p-4">
          <div className="min-w-0 flex-1">
            <div className="font-medium">How many people will sign in?</div>
            <div className="text-xs text-muted">{allApps ? 'Every login is free with All Apps.' : 'Including you. You can add logins later from your Plan page.'}</div>
          </div>
          <div className="inline-flex items-center rounded-lg border border-line">
            <button type="button" aria-label="One fewer" className="grid h-9 w-9 place-items-center hover:bg-gray-50" onClick={() => setUsers(value.users - 1)}>
              <Minus className="h-4 w-4" />
            </button>
            <input type="number" min={1} max={500} value={value.users} onChange={(e) => setUsers(Number(e.target.value))} className="h-9 w-16 border-x border-line text-center text-sm tabular-nums" aria-label="Logins" />
            <button type="button" aria-label="One more" className="grid h-9 w-9 place-items-center hover:bg-gray-50" onClick={() => setUsers(value.users + 1)}>
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The bill for the chosen apps and logins: each part, the first-year offer, GST and the yearly saving. */
export function PlanSummary({ value, onChange }: { value: Selection; onChange?: (v: Selection) => void }) {
  const q = quote(value);
  if (q.plan.key === 'starter' || q.list === 0) {
    return (
      <div className="rounded-2xl border border-line bg-white p-5 text-sm shadow-sm">
        <h2 className="font-semibold">{q.plan.key === 'starter' ? 'Free' : `${q.plan.name} · free`}</h2>
        <p className="mt-1 text-muted">
          {q.apps.map((a) => APP_CATALOG[a].name).join(', ')} for up to {q.plan.key === 'starter' ? FREE_LIMITS.users : q.users} users, free, with up to {FREE_LIMITS.contacts} customers and contacts and {FREE_LIMITS.quotesPerMonth} quotations a month. Add apps or people any time.
        </p>
      </div>
    );
  }
  const yearly = q.months === 12;
  const offer = q.offer ? OFFERS[q.offer] : null;
  return (
    <div className="rounded-2xl border border-line bg-white p-5 shadow-sm">
      <h2 className="font-semibold">{q.plan.name}</h2>
      <p className="text-xs text-muted">
        {q.apps.map((a) => APP_CATALOG[a].name).join(' + ')} · {q.plan.limits.users === null ? 'unlimited logins' : `${q.users} login${q.users > 1 ? 's' : ''}`}
      </p>
      <dl className="mt-4 space-y-1.5 text-sm">
        {q.lines.map((l) => (
          <div key={l.label} className="flex justify-between gap-3 text-gray-600">
            <dt>{l.label}</dt>
            <dd className="whitespace-nowrap">{rupees(l.amount)}</dd>
          </div>
        ))}
        <div className="flex justify-between border-t border-line pt-1.5 text-gray-600">
          <dt>
            {rupees(q.perMonth)} × {q.billedMonths} month{q.billedMonths > 1 ? 's' : ''}
            {yearly && <span className="text-xs text-emerald-700"> (12 months, {FREE_MONTHS} free)</span>}
          </dt>
          <dd>{rupees(q.list)}</dd>
        </div>
        {offer && (
          <div className="flex justify-between font-medium text-emerald-700">
            <dt>
              {offer.label} −{Math.round(offer.discount * 100)}%{!yearly && ' (first year)'}
            </dt>
            <dd>−{rupees(q.offerSaving)}</dd>
          </div>
        )}
        <div className="flex justify-between text-gray-600">
          <dt>GST {Math.round(GST_RATE * 100)}%</dt>
          <dd>{rupees(q.gst)}</dd>
        </div>
        <div className="flex items-baseline justify-between border-t border-line pt-2">
          <dt className="font-semibold">Total {yearly ? 'for the year' : 'per month'}</dt>
          <dd className="text-xl font-bold">{rupees(q.totalWithGst)}</dd>
        </div>
      </dl>
      {!yearly ? (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          <strong>Pay yearly and get {FREE_MONTHS} months free:</strong> {rupees(q.perMonth * YEARLY_BILLED_MONTHS)} a year instead of {rupees(q.perMonth * 12)}.{' '}
          {onChange && (
            <button type="button" className="font-semibold underline" onClick={() => onChange({ ...value, months: 12 })}>
              Switch to yearly
            </button>
          )}
        </p>
      ) : (
        <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900">
          Paying monthly would cost {rupees(q.totalIfMonthly)} a year. You save <strong>{rupees(q.termSaving)}</strong>.
        </p>
      )}
    </div>
  );
}

/**
 * Ready-made bundles: one click sets the apps (and the paid plan). With `contact`, a last card for
 * people who would rather ask: a suggestion or a demo by email.
 */
export function BundlePicker({ value, onChange, contact = true }: { value: Selection; onChange: (v: Selection) => void; contact?: boolean }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {SUGGESTED_BUNDLES.map((b) => {
        const q = quote({ ...value, plan: 'standard', apps: b.apps });
        const active = value.plan !== 'starter' && b.apps.length === value.apps.length && b.apps.every((a) => value.apps.includes(a));
        return (
          <li key={b.key}>
            <button
              type="button"
              aria-pressed={active}
              onClick={() => onChange({ ...value, plan: 'standard', apps: [...b.apps] })}
              className={`h-full w-full rounded-xl border bg-white p-4 text-left text-sm transition ${active ? 'border-slate-900 ring-2 ring-slate-900' : 'border-line hover:border-slate-400'}`}
            >
              <span className="font-semibold">{b.name}</span>
              <span className="mt-1 block text-xs text-muted">{b.apps.map((a) => APP_CATALOG[a].name).join(' + ')}</span>
              <span className="mt-2 block text-gray-700">{b.pitch}</span>
              <span className="mt-2 block">
                <span className="font-semibold">{rupees(q.perMonth)}</span>
                <span className="text-muted">
                  {' '}
                  / month for {q.plan.limits.users === null ? 'any number of logins' : `${q.users} login${q.users > 1 ? 's' : ''}`}
                </span>
              </span>
            </button>
          </li>
        );
      })}
      {contact && (
        <li>
          <a
            href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Help me choose my Vinnora apps')}`}
            className="flex h-full w-full flex-col rounded-xl border border-dashed border-slate-400 bg-white p-4 text-left text-sm transition hover:border-slate-900"
          >
            <span className="font-semibold">Not sure? Talk to us</span>
            <span className="mt-2 block text-gray-700">Tell us about your business and we will suggest the apps, show you a demo and work out the pack that saves you the most.</span>
            <span className="mt-auto pt-2 font-medium underline">{CONTACT_EMAIL}</span>
          </a>
        </li>
      )}
    </ul>
  );
}

/** The price list as a table, for the pricing page. */
export function PriceList() {
  const rows: [string, string][] = [
    ['One app alone: CRM, Operations, Marketing or Fleet', `First ${PRICES.freeUsers} users free, then ${rupees(PRICES.aloneOther)} per user / month`],
    ['Finance alone', `First ${PRICES.freeUsers} users free, then ${rupees(PRICES.aloneFinance)} per user / month`],
    ['Any 2 apps', `${rupees(PRICES.twoApps)} / month, owner’s login included`],
    ['Any 3 apps', `${rupees(PRICES.threeApps)} / month, owner’s login included`],
    ['All Apps', `${rupees(PRICES.allApps)} / month, every login free, People included`],
    ['Each further login on 2 or 3 apps', `${rupees(PRICES.extraLogin)} / month`],
    ['People (HR only)', `First ${PRICES.freeUsers} users free, then ${rupees(PRICES.peoplePerLogin)} per login / month, alone or with other apps (free with All Apps)`],
    ['Free', `Any one app, up to ${FREE_LIMITS.users} users`],
  ];
  return (
    <div className="card overflow-hidden">
      <table className="w-full text-sm">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-b border-line last:border-0">
              <th className="w-1/3 px-4 py-2.5 text-left font-medium">{k}</th>
              <td className="px-4 py-2.5 text-gray-700">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-line bg-gray-50 px-4 py-2.5 text-xs text-muted">
        Prices exclude 18% GST. Yearly billing: {YEARLY_BILLED_MONTHS} months’ price for 12. Paid plans start with {TRIAL_DAYS} days free.
      </p>
    </div>
  );
}
