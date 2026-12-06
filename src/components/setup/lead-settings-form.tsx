'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Gauge, Shuffle } from 'lucide-react';
import { ActiveSwitch } from '@/components/ui/status-toggle';
import { saveLeadSettings, type LeadSettingsInput } from '@/lib/crm/settings-actions';

const RULES = [
  ['Contact details', 'up to 30', 'Mobile 10 · Email 10 · Company 5 · Designation 5'],
  ['Source', 'up to 20', 'Referral or Partner 20 · Website, WhatsApp, Walk-in 15 · IndiaMART, JustDial, TradeIndia, Trade Show 10 · others 5'],
  ['Expected value', 'up to 20', '₹10 lakh+ 20 · ₹2 lakh+ 15 · ₹50,000+ 10 · any amount 5'],
  ['Engagement', 'up to 30', '10 per completed follow-up or held meeting (max 20) · Contacted 5 · Qualified 10'],
];

export function LeadSettingsForm({ initial, people }: { initial: LeadSettingsInput; people: { id: string; name: string; email: string }[] }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const toggleUser = (id: string) => setV({ ...v, userIds: v.userIds.includes(id) ? v.userIds.filter((x) => x !== id) : [...v.userIds, id] });

  return (
    <div className="space-y-4">
      <section className="card p-5">
        <div className="flex flex-wrap items-start gap-3">
          <Gauge className="mt-0.5 h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Lead scoring</h2>
            <p className="text-sm text-muted">Every enquiry gets a Lead Score from 0 to 100. When this is on, its Rating follows the score: Hot at 70+, Warm at 40+, otherwise Cold.</p>
          </div>
          <ActiveSwitch checked={v.scoring} onChange={(scoring) => setV({ ...v, scoring })} label="Lead scoring" />
        </div>
        <table className="mt-4 w-full text-sm">
          <tbody className="divide-y divide-line">
            {RULES.map(([what, max, how]) => (
              <tr key={what}>
                <td className="py-2 pr-3 font-medium">{what}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-muted">{max}</td>
                <td className="py-2 text-gray-600">{how}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card p-5">
        <div className="flex flex-wrap items-start gap-3">
          <Shuffle className="mt-0.5 h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Lead routing</h2>
            <p className="text-sm text-muted">Hand new enquiries to the people below in turn (round-robin), so every lead has an owner straight away.</p>
          </div>
          <ActiveSwitch checked={v.routing} onChange={(routing) => setV({ ...v, routing })} label="Lead routing" />
        </div>
        {v.routing && (
          <div className="mt-4 space-y-4">
            <fieldset>
              <legend className="mb-1.5 text-xs font-medium">Who receives enquiries</legend>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {people.map((p) => (
                  <label key={p.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 text-sm ${v.userIds.includes(p.id) ? 'border-slate-900 bg-slate-50' : 'border-line hover:bg-gray-50'}`}>
                    <input type="checkbox" checked={v.userIds.includes(p.id)} onChange={() => toggleUser(p.id)} className="h-4 w-4 accent-slate-900" />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{p.name}</span>
                      <span className="block truncate text-xs text-muted">{p.email}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-1.5 text-xs font-medium">Which enquiries</legend>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {(
                  [
                    ['external', 'From the website and connected apps', 'Web form and API enquiries. Ones your team adds stay with whoever adds them.'],
                    ['all', 'Every new enquiry', 'Including ones your team adds, unless they pick an owner themselves.'],
                  ] as const
                ).map(([val, label, hint]) => (
                  <label key={val} className={`cursor-pointer rounded-lg border p-2.5 ${v.scope === val ? 'border-slate-900 bg-slate-50' : 'border-line hover:bg-gray-50'}`}>
                    <input type="radio" name="scope" className="sr-only" checked={v.scope === val} onChange={() => setV({ ...v, scope: val })} />
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block text-xs text-muted">{hint}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        )}
      </section>

      <div className="flex items-center gap-3">
        <button
          className="btn-primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await saveLeadSettings(v);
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
