'use client';

import Link from 'next/link';
import { startTransition, useActionState, useRef } from 'react';
import { Camera, CheckCircle2 } from 'lucide-react';
import { quickAddEnquiry, type QuickAddState } from '@/lib/crm/quick-add';

/** Name + mobile in seconds; snap the visiting card to keep it with the enquiry. */
export function QuickAddForm({ appHref, sources }: { appHref: string; sources: string[] }) {
  const [state, action, pending] = useActionState<QuickAddState, FormData>(quickAddEnquiry.bind(null, appHref), undefined);
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <div className="space-y-3">
      {state?.ok && state.id && (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1">
            Saved <b>{state.name}</b>.
          </span>
          <Link href={`${appHref}/Enquiry/${state.id}`} className="font-medium underline">
            Open
          </Link>
        </div>
      )}
      {state?.error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {state.error}
        </p>
      )}
      <form
        ref={formRef}
        // Submit through onSubmit rather than `action`, so a failed save keeps what was typed (React resets
        // forms after an action). A successful save changes the key, which clears the form for the next one.
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => action(fd));
        }}
        key={state?.id ?? 'new'}
        className="card space-y-3 p-4"
      >
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Name</span>
          <input name="name" autoFocus autoComplete="off" className="field-input !py-2.5 text-base" placeholder="Ravi Kumar" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Mobile</span>
          <input name="mobile" type="tel" inputMode="tel" autoComplete="off" className="field-input !py-2.5 text-base" placeholder="98765 43210" />
        </label>
        <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-gray-300 p-3 text-sm text-gray-700">
          <Camera className="h-6 w-6 text-el" />
          <span className="min-w-0 flex-1">
            <span className="block font-medium">Snap visiting card</span>
            <span className="block text-xs text-muted">Saved with the enquiry, to fill in the details later.</span>
          </span>
          <input name="card" type="file" accept="image/*" capture="environment" className="w-28 text-xs" />
        </label>
        <details className="text-sm">
          <summary className="cursor-pointer text-el">More details</summary>
          <div className="mt-3 space-y-3">
            <input name="company" className="field-input" placeholder="Company" aria-label="Company" />
            <textarea name="requirement" rows={2} className="field-input" placeholder="What do they need?" aria-label="Requirement" />
            {sources.length > 0 && (
              <select name="source" className="field-input" aria-label="Source" defaultValue="">
                <option value="">Source…</option>
                {sources.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            )}
          </div>
        </details>
        <button className="btn-primary w-full justify-center !py-3 text-base" disabled={pending}>
          {pending ? 'Saving…' : 'Save enquiry'}
        </button>
      </form>
    </div>
  );
}
