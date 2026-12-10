import { connection } from 'next/server';
import { Suspense } from 'react';
import { isoDay, num, str } from '@/lib/finance/system';
import { formatDateIN } from '@/lib/india';
import { openHrToken } from '@/lib/hr/common';
import { adminForRecord } from '@/lib/hr/public';
import { configure, offerParts } from '@/lib/hr/recruit';
import { OfferConfigurator } from '@/components/hr/public-forms';
import { Gone, PublicCard } from '@/components/hr/public-shell';

export const metadata = { title: 'Your offer' };

/** The candidate's offer: they choose benefits within the CTC, see their take-home, and sign. Signing hires them. */
export default function OfferPage(props: PageProps<'/hr/offer/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto h-96 max-w-xl animate-pulse rounded-xl bg-white" />}>
      <Offer {...props} />
    </Suspense>
  );
}

async function Offer({ params }: PageProps<'/hr/offer/[token]'>) {
  await connection();
  const { token } = await params;
  const id = openHrToken('offer', token);
  const o = id ? await adminForRecord('Applicant', id) : null;
  if (!o) return <Gone />;
  const a = o.record;
  if (a.data.offerStatus === 'Accepted') return <Gone text="You have accepted this offer. Welcome aboard!" />;
  if (a.data.offerStatus !== 'Sent') return <Gone text="This offer is no longer open." />;
  if (str(a.data.offerExpiresOn) && str(a.data.offerExpiresOn) < isoDay()) return <Gone text="This offer has expired. Please contact us." />;
  const { job, structure, cars } = await offerParts(o.cu, a);
  const ctc = num(a.data.offeredCtc);
  const initial = configure(ctc, structure, {}, cars, str(o.cu.org.settings?.hr?.ptState));
  return (
    <PublicCard
      org={o.cu.org.name}
      title={`Your offer: ${job?.name ?? ''}`}
      subtitle={
        <>
          Dear {a.name}, we are delighted to offer you this role{str(a.data.joiningDate) ? `, starting on ${formatDateIN(a.data.joiningDate)}` : ''}.{str(a.data.offerExpiresOn) ? ` The offer is open until ${formatDateIN(a.data.offerExpiresOn)}.` : ''}
        </>
      }
    >
      <OfferConfigurator token={token} cars={cars.map((c) => ({ id: c.id, name: c.name, lease: c.lease, perquisite: c.perquisite }))} initial={initial} ctc={ctc} />
    </PublicCard>
  );
}
