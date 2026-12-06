import type { Metadata } from 'next';
import { PricingExplorer } from '@/components/pricing/pricing-explorer';
import { PLANS, rupees } from '@/lib/pricing';

export const metadata: Metadata = { title: 'Pricing' };

export default function PricingPage() {
  return (
    <>
      <p className="text-xs uppercase tracking-[0.25em] text-muted">Pricing</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">
        One price for your company, <span className="text-[#E4572E]">not per user</span>
      </h1>
      <p className="mt-1 max-w-2xl text-muted">
        Start free. Bring your whole team on Growth from {rupees(PLANS.growth.yearly)} a month, paid yearly. Prices exclude 18% GST.
      </p>
      <div className="mt-8">
        <PricingExplorer />
      </div>
    </>
  );
}
