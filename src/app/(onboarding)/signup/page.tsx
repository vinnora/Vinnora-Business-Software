import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { parseApps } from '@/lib/app-catalog';
import { byInvitation, mayCreateWorkspace } from '@/lib/auth/invitation';
import { googleConfigured, pendingGoogleSignup } from '@/lib/auth/google';
import { INDUSTRY_KEYS } from '@/lib/industries';
import { foundingOfferOpen } from '@/lib/platform/offer';
import { isPlanKey, TERM_MONTHS } from '@/lib/pricing';
import { SignupForm } from './signup-form';

export const metadata: Metadata = { title: 'Create your workspace' };

export default function SignupPage(props: PageProps<'/signup'>) {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Create your workspace</h1>
      <Suspense>
        <WithPlan searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

/** Choices from the pricing page arrive as ?apps=operations,finance&plan=standard&months=12&users=4 (and optionally &industry=banking). */
async function WithPlan({ searchParams }: { searchParams: PageProps<'/signup'>['searchParams'] }) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const invite = one('invite');
  await connection();
  if (!mayCreateWorkspace(invite)) {
    return (
      <form className="mt-3 max-w-sm space-y-3">
        <p className="text-sm text-gray-700">Vinnora is open by invitation only for now.</p>
        {Object.entries(sp).map(([k, v]) => (k !== 'invite' && typeof v === 'string' ? <input key={k} type="hidden" name={k} value={v} /> : null))}
        <label className="block text-sm font-medium text-gray-700">
          Invitation code
          <input name="invite" required maxLength={80} autoComplete="off" className="field-input mt-1" />
        </label>
        {invite && <p role="alert" className="text-sm text-red-700">That code is not valid. Check it, or ask us for a new one.</p>}
        <button className="btn-primary">Continue</button>
      </form>
    );
  }
  const months = Number(one('months'));
  const plan = one('plan');
  const industry = one('industry');
  const apps = parseApps(one('apps'));
  const users = Math.floor(Number(one('users')));
  const [google, founding] = await Promise.all([pendingGoogleSignup(), foundingOfferOpen()]);
  return (
    <>
      <p className="mt-1 text-sm text-muted">Three quick steps: your account, your business, then the apps and plan that suit it. You become the administrator.</p>
      <SignupForm
        invite={byInvitation() ? invite : ''}
        initialPlan={{ apps, months: TERM_MONTHS.includes(months) ? months : 12, plan: isPlanKey(plan) ? plan : 'standard', users: users >= 1 && users <= 500 ? users : 1, offer: founding ? 'founding' : null }}
        fromPricing={apps.length > 0}
        initialIndustry={INDUSTRY_KEYS.includes(industry) ? industry : ''}
        google={google ? { email: google.email, name: google.name } : null}
        googleEnabled={googleConfigured()}
      />
    </>
  );
}
