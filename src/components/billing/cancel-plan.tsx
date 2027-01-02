'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { cancelPlan, keepPlan } from '@/lib/billing/actions';

function useAct() {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : r.error);
      if (r.ok) router.refresh();
    });
  return { busy, error, run };
}

const Problem = ({ text }: { text: string | null }) =>
  text && (
    <p role="alert" className="mt-2 text-sm text-red-700">
      {text}
    </p>
  );

/** Cancels at the end of the term, after a second click. */
export function CancelPlan({ until }: { until: string }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAct();
  if (!asking) {
    return (
      <button type="button" className="btn-secondary" onClick={() => setAsking(true)}>
        Cancel plan…
      </button>
    );
  }
  return (
    <div className="space-y-3">
      <label className="block text-sm">
        <span className="mb-1 block font-medium">What made you decide? (optional)</span>
        <textarea className="field-input min-h-20" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-danger" disabled={busy} onClick={() => run(() => cancelPlan(reason))}>
          {busy ? 'Cancelling…' : `Cancel on ${until}`}
        </button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => setAsking(false)}>
          Keep my plan
        </button>
      </div>
      <Problem text={error} />
    </div>
  );
}

export function KeepPlan() {
  const { busy, error, run } = useAct();
  return (
    <>
      <button type="button" className="btn-primary" disabled={busy} onClick={() => run(() => keepPlan())}>
        {busy ? 'Saving…' : 'Keep my plan'}
      </button>
      <Problem text={error} />
    </>
  );
}
