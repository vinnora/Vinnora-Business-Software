import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { saveSubscriptions } from '@/lib/marketing/public-actions';
import { unsubscribeInfo } from '@/lib/marketing/tracking';
import { adminContext } from '@/lib/finance/system';
import { SubmitButton } from '@/components/marketing/submit-button';

export const metadata: Metadata = { title: 'Email preferences', robots: { index: false, follow: false } };

/** Where "Unsubscribe" in a marketing email leads: stay on some lists, leave them, or stop all marketing. */
export default function UnsubscribePage(props: PageProps<'/m/unsubscribe/[t]'>) {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12">
      <div className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
          <Body {...props} />
        </Suspense>
      </div>
    </main>
  );
}

const DONE: Record<string, string> = {
  all: 'Done. You won’t get any more marketing messages from us.',
  saved: 'Your preferences are saved.',
  invalid: 'This link is no longer valid.',
};

async function Body({ params, searchParams }: PageProps<'/m/unsubscribe/[t]'>) {
  await connection();
  const { t } = await params;
  const done = String((await searchParams).done ?? '');
  const info = await unsubscribeInfo(t);
  const org = info ? (await adminContext(info.t.orgId))?.org.name : null;
  if (done && DONE[done]) {
    return (
      <>
        <h1 className="text-lg font-semibold text-slate-900">{org ?? 'Preferences'}</h1>
        <p className="mt-3 text-sm text-slate-700">{DONE[done]}</p>
      </>
    );
  }
  if (!info) return <p className="text-sm text-slate-700">This link is no longer valid.</p>;
  const action = saveSubscriptions.bind(null, t);
  return (
    <form action={action} className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">{org ? `Messages from ${org}` : 'Your preferences'}</h1>
        <p className="mt-1 text-sm text-slate-600">
          For <strong>{info.address}</strong>. Untick the lists you want to leave.
        </p>
      </div>
      {info.lists.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="sr-only">Lists to stay on</legend>
          {info.lists.map((l) => (
            <label key={l.id} className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="keep" value={l.id} defaultChecked={l.subscribed} className="mt-0.5" />
              <span>
                <span className="font-medium text-slate-800">{l.name}</span>
                {l.description && <span className="block text-xs text-slate-500">{l.description}</span>}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex items-center gap-2 text-sm text-slate-800">
        <input type="checkbox" name="everything" defaultChecked={!info.lists.length} /> No more marketing messages at all
      </label>
      <label className="block text-sm">
        <span className="text-slate-600">Why are you leaving? (optional)</span>
        <input name="reason" maxLength={250} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
      </label>
      <SubmitButton className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-60">Save</SubmitButton>
    </form>
  );
}
