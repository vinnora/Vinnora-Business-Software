'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Check } from 'lucide-react';
import { BUSINESS_PRESETS, BUSINESS_TYPES, type BusinessType } from '@/lib/crm/business-type';
import { saveBusinessType } from '@/lib/crm/settings-actions';

export function BusinessTypeForm({ current }: { current: BusinessType | null }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const choose = (t: BusinessType) => {
    if (!window.confirm(`Switch to ${BUSINESS_PRESETS[t].label}? Existing deals move to the matching new stage. Units and terms you no longer need are switched off, not deleted.`)) return;
    start(async () => {
      const r = await saveBusinessType(t);
      setMsg(r.ok ? { ok: true, text: r.message || 'Saved.' } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      {!current && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Not chosen yet. You are using the general pipeline: New Enquiry → Follow-up → Quote Sent → Negotiation → Won.</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {BUSINESS_TYPES.map((t) => {
          const p = BUSINESS_PRESETS[t];
          const on = current === t;
          return (
            <section key={t} className={`card flex flex-col p-5 ${on ? 'ring-2 ring-slate-900' : ''}`}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold">{p.label}</h2>
                  <p className="text-sm text-muted">{p.hint}</p>
                </div>
                {on && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                    <Check className="h-3 w-3" /> Current
                  </span>
                )}
              </div>
              <dl className="mt-4 flex-1 space-y-2 text-sm">
                <Row label="Deal stages" value={[...p.stages.open, ...p.stages.won].join(' → ')} />
                <Row label="Units" value={p.units.join(', ')} />
                <Row label="Tax code" value={p.taxCode.help} />
                <Row label="Payment terms" value={p.paymentTerms.values.slice(0, 3).join(' · ') + ' …'} />
                <Row label={p.deliveryTerms.label} value={p.deliveryTerms.values.slice(0, 3).join(' · ') + ' …'} />
                <Row label="Suggested T&C" value={p.terms.map((x) => x.split(/[.:]/)[0]).join(' · ')} />
              </dl>
              {!on && (
                <button type="button" className="btn-primary mt-4 self-start" disabled={pending} onClick={() => choose(t)}>
                  {pending ? 'Switching…' : `Switch to ${p.label}`}
                </button>
              )}
            </section>
          );
        })}
      </div>
      {msg && (
        <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-gray-700">{value}</dd>
    </div>
  );
}
