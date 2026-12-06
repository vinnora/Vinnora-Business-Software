'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { PLANS } from '@/lib/pricing';
import { PlanCards, PlanSummary, TermToggle, type PlanValue } from './plan-picker';

const INCLUDED = [
  'Enquiries, customers, contacts and deals',
  'GST quotations, sales orders, invoices and payments',
  'Follow-up reminders and WhatsApp click-to-chat',
  'Tickets with SLAs, AMCs and warranties',
  'Ready-made automations and alert rules for your industry',
  'Reports, forecast, import and duplicate checks',
];

/** Public pricing: the three plans, what's included, the bill, and a link into sign-up with the plan filled in. */
export function PricingExplorer() {
  const [plan, setPlan] = useState<PlanValue>({ plan: 'growth', months: 12 });
  const href = `/signup?${new URLSearchParams({ plan: plan.plan, months: String(plan.months) })}`;
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-6">
        <TermToggle value={plan} onChange={setPlan} />
        <PlanCards value={plan} onChange={setPlan} />
        <section className="card p-5">
          <h2 className="font-semibold">On every plan</h2>
          <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            {INCLUDED.map((t) => (
              <li key={t} className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {t}
              </li>
            ))}
          </ul>
        </section>
        <Link href={href} className="btn-primary inline-flex !bg-slate-900">
          {plan.plan === 'starter' ? 'Start free' : `Start with ${PLANS[plan.plan].name}`} <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
      <aside className="lg:sticky lg:top-6 lg:self-start">
        <PlanSummary value={plan} onChange={setPlan} />
      </aside>
    </div>
  );
}
