'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ListChecks } from 'lucide-react';
import { buildTermsText, type QuoteTerms } from '@/lib/crm/quote-terms';
import { saveQuoteTerms } from '@/lib/crm/settings-actions';

export function QuoteTermsForm({ initial, suggested, canEditChoices }: { initial: QuoteTerms; suggested: string; canEditChoices: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-4">
      <section className="card space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Quotation valid for (days)</span>
            <input type="number" min={1} max={365} className="field-input" value={v.validityDays} onChange={(e) => setV({ ...v, validityDays: Number(e.target.value) })} />
            <span className="mt-1 block text-xs text-muted">Sets Valid Until from the quotation date.</span>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Jurisdiction city</span>
            <input className="field-input" value={v.jurisdiction} maxLength={80} placeholder="e.g. Chennai" onChange={(e) => setV({ ...v, jurisdiction: e.target.value })} />
            <span className="mt-1 block text-xs text-muted">Adds “Subject to … jurisdiction.” Leave blank to leave it out.</span>
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Standard terms (one per line)</span>
          <textarea className="field-input min-h-40 font-mono text-[13px]" value={v.terms} maxLength={4000} onChange={(e) => setV({ ...v, terms: e.target.value })} />
          <button type="button" className="mt-1 text-xs text-el hover:underline" onClick={() => setV({ ...v, terms: suggested })}>
            Restore the suggested terms
          </button>
        </label>
        <div>
          <span className="mb-1 block text-xs font-medium">Preview on a quotation</span>
          <pre className="whitespace-pre-wrap rounded-lg border border-line bg-gray-50 p-3 font-sans text-sm text-gray-700">{buildTermsText({ ...v, validityDays: v.validityDays > 0 ? v.validityDays : 30 })}</pre>
        </div>
      </section>

      {canEditChoices && (
      <section className="card flex flex-wrap items-start gap-3 p-5">
        <ListChecks className="mt-0.5 h-5 w-5 text-el" />
        <div className="min-w-0 flex-1 text-sm">
          <h2 className="font-semibold">Payment, delivery and billing terms</h2>
          <p className="text-muted">Picked on each quotation from a list, e.g. “50% Advance, 50% on Delivery” or “Ex-Works”. Edit the choices here:</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Link href="/setup/objects/Quotation/fields/paymentTerms" className="btn-secondary !py-1">
              Payment Terms
            </Link>
            <Link href="/setup/objects/Quotation/fields/deliveryTerms" className="btn-secondary !py-1">
              Delivery / Freight
            </Link>
          </div>
        </div>
      </section>
      )}

      <div className="flex items-center gap-3">
        <button
          className="btn-primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await saveQuoteTerms(v);
              setMsg(r.ok ? { ok: true, text: r.message || 'Saved.' } : { ok: false, text: r.error });
              if (r.ok) router.refresh();
            })
          }
        >
          {pending ? 'Saving…' : 'Save'}
        </button>
        {msg && (
          <span role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
            {msg.text}
          </span>
        )}
      </div>
    </div>
  );
}
