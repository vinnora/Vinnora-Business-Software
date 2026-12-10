import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { PricingExplorer } from '@/components/pricing/pricing-explorer';
import { parseApps } from '@/lib/app-catalog';
import { isPlanKey, TERM_MONTHS, type Selection } from '@/lib/pricing';

export const metadata: Metadata = { title: 'Apps and pricing' };

/** The public landing page: what each app does, combos and prices. Deep links: ?apps=operations,finance&plan=growth&months=12. */
export default function PricingPage(props: PageProps<'/pricing'>) {
  return (
    <>
      <section className="max-w-3xl">
        <p className="text-xs uppercase tracking-[0.25em] text-muted">Vinnora business suite</p>
        <h1 className="mt-1 text-4xl font-semibold tracking-tight">
          Sales, accounts, factory, marketing and HR.
          <br />
          <span className="text-[#E4572E]">Pay only for the apps you use.</span>
        </h1>
        <p className="mt-3 text-muted">One price for your company, not per user. Start free, take two apps together for a combo price, and save more by paying yearly. Prices exclude 18% GST.</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link href="/signup" className="btn-primary !bg-slate-900">
            Create your workspace
          </Link>
          <Link href="/login" className="btn-secondary">
            Sign in
          </Link>
        </div>
      </section>
      <div className="mt-12">
        <Suspense>
          <Explorer searchParams={props.searchParams} />
        </Suspense>
      </div>
    </>
  );
}

async function Explorer({ searchParams }: { searchParams: PageProps<'/pricing'>['searchParams'] }) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const apps = parseApps(one('apps'));
  const months = Number(one('months'));
  const plan = one('plan');
  const initial: Selection = { apps: apps.length ? apps : ['crm'], plan: isPlanKey(plan) ? plan : 'growth', months: TERM_MONTHS.includes(months) ? months : 12 };
  return <PricingExplorer initial={initial} />;
}
