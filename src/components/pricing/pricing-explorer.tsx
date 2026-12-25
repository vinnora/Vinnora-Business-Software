'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, Check, Gift } from 'lucide-react';
import { ElementIcon } from '@/components/icons';
import { APP_CATALOG, APP_KEYS } from '@/lib/app-catalog';
import { elementOf } from '@/lib/elements';
import { OFFERS, type Selection } from '@/lib/pricing';
import { AppPicker, BundlePicker, PlanChoice, PlanSummary, PriceList, TermToggle } from './plan-picker';

const EVERY_PLAN = [
  'Customers, contacts and products shared by every app',
  'GST at the core: HSN/SAC, CGST/SGST/IGST and e-invoicing',
  'Ready-made automations, alerts and templates for your industry',
  'Your own fields, page layouts and list views',
  'Security by profile, role, field and record',
  'Reports, import, export and duplicate checks',
];

/** Public landing and pricing: the apps, bundles, logins and the bill, then sign-up with the choice filled in. */
export function PricingExplorer({ initial }: { initial: Selection }) {
  const [sel, setSel] = useState<Selection>(initial);
  const href = `/signup?${new URLSearchParams({ apps: sel.apps.join(','), plan: sel.plan, months: String(sel.months), users: String(sel.users) })}`;
  return (
    <div className="space-y-12">
      {initial.offer === 'founding' && (
        <p className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <Gift className="h-5 w-5 shrink-0" />
          <span>
            <strong>Founding customer offer:</strong> sign up now and get {Math.round(OFFERS.founding.discount * 100)}% off your first paid year. Open for a limited time.
          </span>
        </p>
      )}
      <section>
        <h2 className="text-xl font-semibold tracking-tight">Six apps, one business</h2>
        <p className="mt-1 text-sm text-muted">Start with the app you need today. Add the others when you are ready; your data is already there.</p>
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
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

      <section>
        <h2 className="text-xl font-semibold tracking-tight">Prices</h2>
        <div className="mt-4 max-w-3xl">
          <PriceList />
        </div>
      </section>

      <section className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-8">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">1. Free or paid</h2>
            <div className="mt-4">
              <PlanChoice value={sel} onChange={setSel} />
            </div>
          </div>
          <div>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold tracking-tight">2. Choose your apps</h2>
                <p className="text-sm text-muted">{sel.plan === 'starter' ? 'The free plan has one app.' : 'Any 2 apps, any 3, or All Apps for the whole suite.'}</p>
              </div>
              {sel.plan !== 'starter' && <TermToggle value={sel} onChange={setSel} />}
            </div>
            <div className="mt-4">
              <AppPicker value={sel} onChange={setSel} />
            </div>
          </div>
          <div>
            <h3 className="font-semibold">Or start from a bundle</h3>
            <div className="mt-3">
              <BundlePicker value={sel} onChange={setSel} contact={false} />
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
            {sel.plan === 'starter' ? 'Start free' : 'Start your free trial'} <ArrowRight className="h-4 w-4" />
          </Link>
          <p className="text-center text-xs text-muted">Not sure what you need? Sign up and we will suggest apps for your business.</p>
        </aside>
      </section>
    </div>
  );
}
