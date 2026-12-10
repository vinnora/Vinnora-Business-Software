import { connection } from 'next/server';
import { Suspense } from 'react';
import { ExternalLink } from 'lucide-react';
import { rawRecord, str } from '@/lib/finance/system';
import { openSigner } from '@/lib/hr/people';
import { SignForm } from '@/components/hr/public-forms';
import { Gone, PublicCard } from '@/components/hr/public-shell';

export const metadata = { title: 'Sign a document' };

/** An employee signs a document HR sent them. */
export default function SignPage(props: PageProps<'/hr/sign/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto h-96 max-w-xl animate-pulse rounded-xl bg-white" />}>
      <Sign {...props} />
    </Suspense>
  );
}

async function Sign({ params }: PageProps<'/hr/sign/[token]'>) {
  await connection();
  const { token } = await params;
  const o = await openSigner(token);
  if (!o) return <Gone />;
  if (o.record.data.status === 'Signed') return <Gone text="Signed. Thank you!" />;
  const req = await rawRecord(o.cu.org.id, 'SignRequest', o.record.data.signRequest);
  if (!req || ['Cancelled', 'Expired', 'Declined'].includes(str(req.data.status))) return <Gone text="This request is no longer open." />;
  return (
    <PublicCard org={o.cu.org.name} title={req.name} subtitle={str(req.data.message) || 'Please read the document, then sign below.'}>
      {/^https?:\/\//.test(str(req.data.documentUrl)) && (
        <a className="mb-4 inline-flex items-center gap-1 text-blue-700 hover:underline" href={str(req.data.documentUrl)} target="_blank" rel="noreferrer noopener">
          <ExternalLink className="h-4 w-4" /> Open the document
        </a>
      )}
      <SignForm token={token} defaultName={o.record.name} />
    </PublicCard>
  );
}
