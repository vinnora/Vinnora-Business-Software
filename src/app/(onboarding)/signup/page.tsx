import type { Metadata } from 'next';
import { Suspense } from 'react';
import { INDUSTRY_KEYS } from '@/lib/industries';
import { isPlanKey, TERM_MONTHS } from '@/lib/pricing';
import { SignupForm } from './signup-form';

export const metadata: Metadata = { title: 'Create your workspace' };

export default function SignupPage(props: PageProps<'/signup'>) {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Create your workspace</h1>
      <p className="mt-1 text-sm text-muted">Three quick steps: your business, your industry and your plan. You become the administrator.</p>
      <Suspense>
        <WithPlan searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

/** A plan chosen on the pricing page arrives as ?plan=growth&months=12 (and optionally &industry=banking). */
async function WithPlan({ searchParams }: { searchParams: PageProps<'/signup'>['searchParams'] }) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const months = Number(one('months'));
  const plan = one('plan');
  const industry = one('industry');
  return (
    <SignupForm
      initialPlan={{
        months: TERM_MONTHS.includes(months) ? months : 12,
        plan: isPlanKey(plan) ? plan : 'starter',
      }}
      initialIndustry={INDUSTRY_KEYS.includes(industry) ? industry : ''}
    />
  );
}
