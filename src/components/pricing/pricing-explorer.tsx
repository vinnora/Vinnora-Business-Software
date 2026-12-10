'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { ElementIcon } from '@/components/icons';
import { APP_CATALOG, APP_KEYS } from '@/lib/app-catalog';
import { elementOf } from '@/lib/elements';
import { appsLabel, type Selection } from '@/lib/pricing';
import { AppPicker, ComboList, PlanCards, PlanSummary, TermToggle } from './plan-picker';

const EVERY_PLAN = [
  'Customers, contacts and products shared by every app',
  'GST at the core: HSN/SAC, CGST/SGST/IGST and e-invoicing',
  'Ready-made automations, alerts and templates for your industry',
  'Your own fields, page layouts and list views',
  'Security by profile, role, field and record',
  'Reports, import, export and duplicate checks',
];

/** Public landing and pricing: the apps, the combos, team sizes and the bill, then sign-up with the choice filled in. */
export function PricingExplorer({ initial }: { initial: Selection }) {
  const [sel, setSel] = useState<Selection>(initial);
  const href = `/signup?${new URLSearchParams({ apps: sel.apps.join(','), plan: sel.plan, months: String(sel.months) })}`;
  return (
    <div className="space-y-12">
      <section>
        <h2 className="text-xl font-semibold tracking-tight">Five apps, one business</h2>
        <p className="mt-1 text-sm text-muted">Start with the app you need today. Add the others when you are ready; your data is already there.</p>
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          {APP_KEYS.map((k) => {
            const a = APP_CATALOG[k];
            const e = elementOf(a.element);
            return (
              <article key={k} className="card relative overflow-hidden p-5">
                <div className="absolute inset-x-0 top-0 h-1" style={{ background: e.gradient }} />
                <span className="grid h-10 w-10 place-items-center rounded-lg text-white" style={{ background: e.gradient }}>
                  <ElementIcon element={a.element} className="h-5 w-5" />
                </span>
                <h3 className="mt-3 font-semibold" style={{ color: e.dark }}>
                  {a.name}
                </h3>
                <p className="text-xs font-medium text-muted">{a.subtitle}</p>
                <ul className="mt-3 space-y-1 text-sm text-gray-700">
                  {a.highlights.map((h) => (
                    <li key={h} className="flex gap-1.5">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: e.primary }} /> {h}
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      </section>

      <section className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-8">
          <div>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold tracking-tight">1. Choose your apps</h2>
                <p className="text-sm text-muted">Priced for the whole company, not per user.</p>
              </div>
              <TermToggle value={sel} onChange={setSel} />
            </div>
            <div className="mt-4">
              <AppPicker value={sel} onChange={setSel} />
            </div>
          </div>
          <div>
            <h3 className="font-semibold">Or start from a combo</h3>
            <p className="text-sm text-muted">Apps that work together cost less together.</p>
            <div className="mt-3">
              <ComboList value={sel} onChange={setSel} />
            </div>
          </div>
          <div>
            <h2 className="text-xl font-semibold tracking-tight">2. Choose your team size</h2>
            <p className="text-sm text-muted">Prices below are for {appsLabel(sel.apps)}.</p>
            <div className="mt-4">
              <PlanCards value={sel} onChange={setSel} />
            </div>
          </div>
          <section className="card p-5">
            <h2 className="font-semibold">On every plan</h2>
            <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              {EVERY_PLAN.map((t) => (
                <li key={t} className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {t}
                </li>
              ))}
            </ul>
          </section>
        </div>
        <aside className="space-y-3 lg:sticky lg:top-6 lg:self-start">
          <PlanSummary value={sel} onChange={setSel} />
          <Link href={href} className="btn-primary flex w-full justify-center !bg-slate-900">
            {sel.plan === 'starter' ? 'Start free' : 'Continue with this plan'} <ArrowRight className="h-4 w-4" />
          </Link>
          <p className="text-center text-xs text-muted">Not sure what you need? Sign up and we will suggest apps for your business.</p>
        </aside>
      </section>
    </div>
  );
}
