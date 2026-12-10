import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { stopSms } from '@/lib/marketing/public-actions';
import { SubmitButton } from '@/components/marketing/submit-button';

export const metadata: Metadata = { title: 'Stop SMS', robots: { index: false, follow: false } };

/** The "Stop" link of a marketing SMS. A button, so link previews in messaging apps don't opt people out. */
export default function StopSmsPage(props: PageProps<'/m/s/[code]'>) {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12">
      <div className="mx-auto max-w-sm rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
          <Body {...props} />
        </Suspense>
      </div>
    </main>
  );
}

async function Body({ params, searchParams }: PageProps<'/m/s/[code]'>) {
  await connection();
  const { code } = await params;
  const done = String((await searchParams).done ?? '');
  if (done === '1') return <p className="text-sm text-slate-700">Done. You won’t get marketing SMS from us any more.</p>;
  if (done === 'invalid') return <p className="text-sm text-slate-700">This link is no longer valid.</p>;
  return (
    <form action={stopSms.bind(null, code)} className="space-y-4">
      <h1 className="text-lg font-semibold text-slate-900">Stop marketing SMS?</h1>
      <p className="text-sm text-slate-600">You will still get messages about your orders and payments.</p>
      <SubmitButton className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-60">Stop SMS</SubmitButton>
    </form>
  );
}
