'use client';

import { Check } from 'lucide-react';
import { GST_RATE, PLAN_KEYS, PLANS, priceLabel, quote, rupees, TERMS, yearlySaving, type PlanKey } from '@/lib/pricing';

export interface PlanValue {
  plan: PlanKey;
  months: number;
}

/** The biggest yearly discount across the paid plans, in percent. */
const BEST_YEARLY_DISCOUNT = Math.max(
  ...PLAN_KEYS.map((k) => PLANS[k])
    .filter((p) => p.monthly > 0)
    .map((p) => Math.round((1 - p.yearly / p.monthly) * 100)),
);

/** Monthly or yearly: switches the price on every card. */
export function TermToggle({ value, onChange }: { value: PlanValue; onChange: (v: PlanValue) => void }) {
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
 * The three plans side by side, priced for the whole company. With onChange the cards are
 * buttons that pick a plan; without, they only show.
 */
export function PlanCards({ value, onChange }: { value: PlanValue; onChange?: (v: PlanValue) => void }) {
  const yearly = value.months === 12;
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {PLAN_KEYS.map((key) => {
        const p = PLANS[key];
        const price = yearly ? p.yearly : p.monthly;
        const selected = value.plan === key;
        const popular = key === 'growth';
        const Tag = onChange ? 'button' : 'div';
        return (
          <Tag
            key={key}
            {...(onChange ? { type: 'button' as const, onClick: () => onChange({ ...value, plan: key }), 'aria-pressed': selected } : {})}
            className={`relative flex flex-col rounded-xl border bg-white p-5 pt-6 text-left transition ${
              selected ? 'border-slate-900 ring-2 ring-slate-900' : 'border-line hover:border-slate-400'
            }`}
          >
            {popular && <span className="absolute -top-2.5 left-4 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white">Most popular</span>}
            {selected && (
              <span className="absolute right-3 top-3 grid h-5 w-5 place-items-center rounded-full bg-slate-900 text-white" aria-hidden>
                <Check className="h-3 w-3" />
              </span>
            )}
            <span className="pr-6 text-lg font-semibold">{p.name}</span>
            <span className="text-xs text-muted">{p.tagline}</span>
            <span className="mt-4 whitespace-nowrap text-3xl font-bold tracking-tight">
              {priceLabel(price)}
              {price > 0 && <span className="text-sm font-normal text-muted"> / month</span>}
            </span>
            <span className="text-xs text-muted">
              {price === 0 ? 'Forever, no card needed' : yearly ? `${rupees(price * 12)} billed once a year` : 'Billed monthly, cancel any month'}
            </span>
            {price > 0 && (
              <span className={`mt-1 text-xs ${yearly ? 'font-semibold text-emerald-700' : 'text-amber-800'}`}>
                {yearly ? `You save ${rupees(yearlySaving(p))} a year` : `${rupees(p.yearly)}/month when paid yearly`}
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

/** The chosen plan's bill: price, GST and the saving against monthly billing. */
export function PlanSummary({ value, onChange }: { value: PlanValue; onChange?: (v: PlanValue) => void }) {
  const q = quote(value.plan, value.months);
  if (q.total === 0) {
    return (
      <div className="rounded-2xl border border-line bg-white p-5 text-sm shadow-sm">
        <p>
          <span className="font-semibold">{q.plan.name}</span> is free forever. Upgrade any time when you outgrow its limits.
        </p>
      </div>
    );
  }
  const yearly = quote(value.plan, 12);
  return (
    <div className="rounded-2xl border border-line bg-white p-5 shadow-sm">
      <h2 className="font-semibold">{q.plan.name} plan</h2>
      <p className="text-xs text-muted">One price for the whole company, up to {q.plan.limits.users} users.</p>
      <dl className="mt-4 space-y-1.5 text-sm">
        <div className="flex justify-between text-gray-600">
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
          Pay yearly: <strong>{rupees(yearly.total)}</strong> a year instead of <strong>{rupees(yearly.totalIfMonthly)}</strong>. You save <strong>{rupees(yearly.termSaving)}</strong>.{' '}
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
