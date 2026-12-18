'use client';

import { Check, Plus, Sparkles } from 'lucide-react';
import { ElementIcon } from '@/components/icons';
import { APP_CATALOG, APP_KEYS, type AppKey } from '@/lib/app-catalog';
import { elementOf } from '@/lib/elements';
import { appRate, BEST_YEARLY_DISCOUNT, COMBOS, CONTACT_EMAIL, GST_RATE, PLAN_KEYS, PLANS, priceLabel, quote, rupees, TERMS, yearlySaving, type Selection } from '@/lib/pricing';

export type { Selection as PlanValue } from '@/lib/pricing';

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
          {t.months === 12 && <span className="ml-1.5 text-xs font-medium text-emerald-700">save up to {BEST_YEARLY_DISCOUNT}%</span>}
        </button>
      ))}
    </div>
  );
}

/**
 * The six apps as cards to tick. `suggested` apps get a badge; `addOns` are offered with the combo
 * price they unlock.
 */
export function AppPicker({ value, onChange, suggested = [], addOns = [] }: { value: Selection; onChange: (v: Selection) => void; suggested?: AppKey[]; addOns?: AppKey[] }) {
  const yearly = value.months === 12;
  const priced = value.plan === 'starter' ? 'growth' : value.plan;
  const toggle = (k: AppKey) => {
    const on = value.apps.includes(k);
    const apps = on ? value.apps.filter((a) => a !== k) : [...value.apps, k];
    if (apps.length) onChange({ ...value, apps: APP_KEYS.filter((a) => apps.includes(a)) });
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {APP_KEYS.map((k) => {
        const a = APP_CATALOG[k];
        const e = elementOf(a.element);
        const on = value.apps.includes(k);
        const r = appRate(k, priced);
        const price = yearly ? r.yearly : r.monthly;
        const isAddOn = addOns.includes(k) && !on;
        // The combo this app would complete with what is already chosen.
        const unlocks = isAddOn ? COMBOS.filter((c) => c.apps.length === 2 && c.apps.includes(k) && c.apps.every((x) => x === k || value.apps.includes(x))).sort((x, y) => y.discount - x.discount)[0] : undefined;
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
              <span className={`grid h-5 w-5 shrink-0 place-items-center rounded border ${on ? 'border-transparent text-white' : 'border-gray-300 text-transparent'}`} style={on ? { background: e.primary } : undefined} aria-hidden>
                <Check className="h-3.5 w-3.5" />
              </span>
            </span>
            <span className="mt-3 text-sm text-gray-700">{a.pitch}</span>
            <span className="mt-3 text-sm">
              {value.plan === 'starter' ? (
                <span className="font-semibold">Free on Starter</span>
              ) : (
                <>
                  <span className="font-semibold">{rupees(price)}</span>
                  <span className="text-muted"> / month</span>
                  {yearly ? <span className="ml-1 text-xs text-emerald-700">({rupees(r.monthly)} monthly)</span> : <span className="ml-1 text-xs text-amber-800">{rupees(r.yearly)} if yearly</span>}
                </>
              )}
            </span>
            {(suggested.includes(k) || isAddOn) && (
              <span className={`absolute -top-2.5 left-3 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white ${isAddOn ? 'bg-amber-500' : 'bg-emerald-600'}`}>
                {isAddOn ? <Plus className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
                {isAddOn ? (unlocks ? `Add-on · ${Math.round(unlocks.discount * 100)}% off as ${unlocks.name}` : 'Suggested add-on') : 'Suggested for you'}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Team sizes side by side, priced for the chosen apps. */
export function PlanCards({ value, onChange }: { value: Selection; onChange?: (v: Selection) => void }) {
  const yearly = value.months === 12;
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {PLAN_KEYS.map((key) => {
        const p = PLANS[key];
        const q = quote({ ...value, plan: key });
        const selected = value.plan === key;
        const Tag = onChange ? 'button' : 'div';
        const saving = yearlySaving(value.apps, key);
        return (
          <Tag
            key={key}
            {...(onChange ? { type: 'button' as const, onClick: () => onChange({ ...value, plan: key }), 'aria-pressed': selected } : {})}
            className={`relative flex flex-col rounded-xl border bg-white p-5 pt-6 text-left transition ${selected ? 'border-slate-900 ring-2 ring-slate-900' : 'border-line hover:border-slate-400'}`}
          >
            {key === 'growth' && <span className="absolute -top-2.5 left-4 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white">Most popular</span>}
            {selected && (
              <span className="absolute right-3 top-3 grid h-5 w-5 place-items-center rounded-full bg-slate-900 text-white" aria-hidden>
                <Check className="h-3 w-3" />
              </span>
            )}
            <span className="pr-6 text-lg font-semibold">{p.name}</span>
            <span className="text-xs text-muted">{p.tagline}</span>
            <span className="mt-4 whitespace-nowrap text-3xl font-bold tracking-tight">
              {priceLabel(q.perMonth)}
              {q.perMonth > 0 && <span className="text-sm font-normal text-muted"> / month</span>}
            </span>
            <span className="text-xs text-muted">{q.perMonth === 0 ? 'Forever, no card needed' : yearly ? `${rupees(q.total)} billed once a year` : 'Billed monthly, cancel any month'}</span>
            {q.perMonth > 0 && (
              <span className={`mt-1 text-xs ${yearly ? 'font-semibold text-emerald-700' : 'text-amber-800'}`}>
                {yearly ? `You save ${rupees(saving)} a year` : `Save ${rupees(saving)} a year paying yearly`}
              </span>
            )}
            <ul className="mt-4 space-y-1.5 border-t border-line pt-4 text-sm">
              {p.features.map((f) => (
                <li key={f} className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {f}
                </li>
              ))}
            </ul>
          </Tag>
        );
      })}
    </div>
  );
}

/** The bill for the chosen apps and team size: each app, the combo, GST and the yearly saving. */
export function PlanSummary({ value, onChange }: { value: Selection; onChange?: (v: Selection) => void }) {
  const q = quote(value);
  if (q.total === 0) {
    return (
      <div className="rounded-2xl border border-line bg-white p-5 text-sm shadow-sm">
        <h2 className="font-semibold">Starter · free</h2>
        <p className="mt-1 text-muted">
          {q.apps.map((a) => APP_CATALOG[a].name).join(', ')} for 1 user, free forever. Upgrade any time when your team grows.
        </p>
      </div>
    );
  }
  const yearly = quote({ ...value, months: 12 });
  return (
    <div className="rounded-2xl border border-line bg-white p-5 shadow-sm">
      <h2 className="font-semibold">{q.plan.name} plan</h2>
      <p className="text-xs text-muted">One price for the whole company, up to {q.plan.limits.users} users.</p>
      <dl className="mt-4 space-y-1.5 text-sm">
        {q.lines.map((l) => (
          <div key={l.app} className="flex justify-between text-gray-600">
            <dt>
              {APP_CATALOG[l.app].name} <span className="text-xs text-muted">· {APP_CATALOG[l.app].subtitle}</span>
            </dt>
            <dd>{rupees(l.perMonth)}</dd>
          </div>
        ))}
        {q.combo && (
          <div className="flex justify-between font-medium text-emerald-700">
            <dt>
              {q.combo.name} combo −{Math.round(q.combo.discount * 100)}%
            </dt>
            <dd>−{rupees(q.comboSaving)}</dd>
          </div>
        )}
        <div className="flex justify-between border-t border-line pt-1.5 text-gray-600">
          <dt>
            {rupees(q.perMonth)} × {q.months} month{q.months > 1 ? 's' : ''}
          </dt>
          <dd>{rupees(q.total)}</dd>
        </div>
        <div className="flex justify-between text-gray-600">
          <dt>GST {Math.round(GST_RATE * 100)}%</dt>
          <dd>{rupees(q.gst)}</dd>
        </div>
        <div className="flex items-baseline justify-between border-t border-line pt-2">
          <dt className="font-semibold">Total {q.months === 1 ? 'per month' : 'for the year'}</dt>
          <dd className="text-xl font-bold">{rupees(q.totalWithGst)}</dd>
        </div>
      </dl>
      {q.months === 1 ? (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          <strong>Best saving:</strong> pay yearly, {rupees(yearly.total)} a year instead of {rupees(yearly.totalIfMonthly)}. You save <strong>{rupees(yearly.termSaving)}</strong>.{' '}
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

/** The combos, for the pricing page. */
export function ComboList({ value, onChange }: { value: Selection; onChange: (v: Selection) => void }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {COMBOS.map((c) => {
        const q = quote({ ...value, plan: value.plan === 'starter' ? 'growth' : value.plan, apps: c.apps });
        const active = c.apps.length === value.apps.length && c.apps.every((a) => value.apps.includes(a));
        return (
          <li key={c.key}>
            <button
              type="button"
              onClick={() => onChange({ ...value, plan: value.plan === 'starter' ? 'growth' : value.plan, apps: [...c.apps] })}
              className={`h-full w-full rounded-xl border bg-white p-4 text-left text-sm transition ${active ? 'border-slate-900 ring-2 ring-slate-900' : 'border-line hover:border-slate-400'}`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="font-semibold">{c.name}</span>
                {c.discount > 0 && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">{Math.round(c.discount * 100)}% off</span>}
              </span>
              <span className="mt-1 block text-xs text-muted">{c.apps.map((a) => APP_CATALOG[a].name).join(' + ')}</span>
              <span className="mt-2 block text-gray-700">{c.pitch}</span>
              <span className="mt-2 block">
                <span className="font-semibold">{rupees(q.perMonth)}</span>
                <span className="text-muted"> / month </span>
                <span className="text-xs text-muted line-through">{rupees(q.listPerMonth)}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Ready-made bundles for sign-up: one click sets the apps. The last card is for people who would
 * rather ask: a suggestion or a demo by email.
 */
export function BundlePicker({ value, onChange }: { value: Selection; onChange: (v: Selection) => void }) {
  const paid = value.plan === 'starter' ? 'growth' : value.plan;
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {COMBOS.filter((c) => c.featured).map((c) => {
        const q = quote({ ...value, plan: paid, apps: c.apps });
        const active = c.apps.length === value.apps.length && c.apps.every((a) => value.apps.includes(a));
        return (
          <li key={c.key}>
            <button
              type="button"
              aria-pressed={active}
              onClick={() => onChange({ ...value, apps: [...c.apps] })}
              className={`h-full w-full rounded-xl border bg-white p-4 text-left text-sm transition ${active ? 'border-slate-900 ring-2 ring-slate-900' : 'border-line hover:border-slate-400'}`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="font-semibold">{c.name}</span>
                {c.discount > 0 && <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">{Math.round(c.discount * 100)}% off</span>}
              </span>
              <span className="mt-1 block text-xs text-muted">{c.apps.map((a) => `${APP_CATALOG[a].name} (${APP_CATALOG[a].subtitle})`).join(' + ')}</span>
              <span className="mt-2 block text-gray-700">{c.pitch}</span>
              <span className="mt-2 block">
                <span className="font-semibold">{rupees(q.perMonth)}</span>
                <span className="text-muted"> / month on {q.plan.name} </span>
                {q.comboSaving > 0 && <span className="text-xs text-muted line-through">{rupees(q.listPerMonth)}</span>}
              </span>
            </button>
          </li>
        );
      })}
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
    </ul>
  );
}
