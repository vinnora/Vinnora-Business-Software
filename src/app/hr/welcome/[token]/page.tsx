import { connection } from 'next/server';
import { Suspense } from 'react';
import { str } from '@/lib/finance/system';
import { formatDateIN } from '@/lib/india';
import { openPublicLink } from '@/lib/public-links';
import { adminForRecord } from '@/lib/hr/public';
import { WelcomeForm } from '@/components/hr/public-forms';
import { Gone, PublicCard } from '@/components/hr/public-shell';

export const metadata = { title: 'Welcome' };

/** Self-onboarding: a new joiner fills in their personal, bank and ID details before their first day. */
export default function WelcomePage(props: PageProps<'/hr/welcome/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto h-96 max-w-xl animate-pulse rounded-xl bg-white" />}>
      <Welcome {...props} />
    </Suspense>
  );
}

async function Welcome({ params }: PageProps<'/hr/welcome/[token]'>) {
  await connection();
  const { token } = await params;
  const link = await openPublicLink('welcome', token);
  const o = link ? await adminForRecord('Employee', link.recordId) : null;
  if (!o || str(o.record.data.bankAccount)) return <Gone />;
  const e = o.record;
  const initial = Object.fromEntries(['mobile', 'personalEmail', 'dateOfBirth', 'gender', 'bloodGroup', 'addressStreet', 'addressCity', 'addressState', 'addressPincode', 'emergencyContact', 'emergencyPhone', 'uan', 'ifsc'].map((k) => [k, str(e.data[k])]));
  return (
    <PublicCard wide org={o.cu.org.name} title={`Welcome, ${e.name.split(' ')[0]}!`} subtitle={`${str(e.data.designation)}${str(e.data.dateOfJoining) ? ` · joining on ${formatDateIN(e.data.dateOfJoining)}` : ''}. These details let HR set up your payroll, PF and ID card. Only HR sees them.`}>
      <WelcomeForm token={token} initial={initial} />
    </PublicCard>
  );
}
