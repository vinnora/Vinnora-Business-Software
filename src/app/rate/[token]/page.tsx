import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { RatingForm } from '@/components/service/public-ui';
import { adminContext, str } from '@/lib/finance/system';
import { openRateToken, RATE_OBJECT, recordAnyOrg } from '@/lib/service/common';

export const metadata: Metadata = { title: 'How did we do?', robots: { index: false, follow: false } };

/** The rating page linked from ticket, task and chat emails. */
export default function RatePage(props: PageProps<'/rate/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-64 w-full max-w-lg animate-pulse rounded-xl bg-gray-100" />}>
      <Rate {...props} />
    </Suspense>
  );
}

const OPTIONS: Record<string, { field: string; values: string[] }> = {
  Ticket: { field: 'satisfaction', values: ['5 - Excellent', '4 - Good', '3 - Average', '2 - Poor', '1 - Very Poor'] },
  ProjectTask: { field: 'customerRating', values: ['5 - Excellent', '4 - Good', '3 - Average', '2 - Poor', '1 - Very Poor'] },
  ChatConversation: { field: 'rating', values: ['Excellent', 'Good', 'Okay', 'Poor'] },
};

async function Rate({ params, searchParams }: PageProps<'/rate/[token]'>) {
  const { token } = await params;
  const sp = await searchParams;
  await connection();
  const t = openRateToken(token);
  const object = t ? RATE_OBJECT[t.kind] : '';
  const hit = t ? await recordAnyOrg(object, t.id) : null;
  if (!hit) notFound();
  const admin = await adminContext(hit.orgId);
  const o = OPTIONS[object];
  const what = object === 'Ticket' ? `your request ${hit.rec.name}: ${str(hit.rec.data.subject)}` : object === 'ProjectTask' ? `“${hit.rec.name}”` : 'your chat with us';
  const preset = o.values.find((v) => v === sp.r) ?? str(hit.rec.data[o.field]);
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-10">
      <div className="card mx-auto w-full max-w-lg space-y-4 p-6">
        <p className="text-sm text-muted">{admin?.org.name}</p>
        <h1 className="text-xl font-semibold">How did we do?</h1>
        <p className="text-sm">Please rate {what}.</p>
        <RatingForm token={token} options={o.values} current={preset} />
      </div>
    </main>
  );
}
