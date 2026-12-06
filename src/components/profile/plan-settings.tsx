'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { INDUSTRIES } from '@/lib/industries';
import { updateIndustry, type Result } from '@/lib/profile/actions';

function Message({ r }: { r: Result | null }) {
  if (!r) return null;
  return (
    <span role="status" className={`text-sm ${r.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {r.ok ? r.message : r.error}
    </span>
  );
}

export function IndustryForm({ initial, readOnly }: { initial: string; readOnly: boolean }) {
  const router = useRouter();
  const [industry, setIndustry] = useState(initial);
  const [result, setResult] = useState<Result | null>(null);
  const [pending, start] = useTransition();
  return (
    <section className="card space-y-3 p-5">
      <div>
        <h2 className="font-semibold">Industry</h2>
        <p className="text-sm text-muted">Decides which ready-made automations and alert rules are marked Recommended in Settings. Banking adds Bank Accounts and Transactions.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <select className="field-input max-w-sm" value={industry} disabled={readOnly} onChange={(e) => setIndustry(e.target.value)} aria-label="Industry">
          <option value="" disabled>
            Choose…
          </option>
          {INDUSTRIES.map((i) => (
            <option key={i.key} value={i.key}>
              {i.label}
            </option>
          ))}
        </select>
        {!readOnly && (
          <button
            type="button"
            className="btn-primary"
            disabled={pending || !industry || industry === initial}
            onClick={() =>
              start(async () => {
                const r = await updateIndustry(industry);
                setResult(r);
                if (r.ok) router.refresh();
              })
            }
          >
            {pending ? 'Saving…' : 'Save industry'}
          </button>
        )}
        <Message r={result} />
      </div>
    </section>
  );
}
