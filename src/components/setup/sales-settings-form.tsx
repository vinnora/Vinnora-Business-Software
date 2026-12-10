'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { FileSignature, Globe, MessageCircle, Plus, Sparkles, Star, Trash2 } from 'lucide-react';
import { ActiveSwitch } from '@/components/ui/status-toggle';
import { saveSalesSettings, type SalesSettingsInput } from '@/lib/crm/settings-actions';

export function SalesSettingsForm({ initial }: { initial: SalesSettingsInput }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof SalesSettingsInput>(k: K, val: SalesSettingsInput[K]) => setV({ ...v, [k]: val });

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await saveSalesSettings(v);
          setMsg(r.ok ? { ok: true, text: r.message ?? 'Saved' } : { ok: false, text: r.error });
          if (r.ok) router.refresh();
        });
      }}
    >
      <section className="card p-5">
        <div className="flex flex-wrap items-start gap-3">
          <Sparkles className="mt-0.5 h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Predicted win chance</h2>
            <p className="text-sm text-muted">
              Each enquiry gets a win chance learnt from your own past enquiries: how often ones with the same source, industry, state, value and details were converted rather than marked Not Interested. It starts once you have 5 of each.
            </p>
          </div>
          <ActiveSwitch checked={v.predictive} onChange={(x) => set('predictive', x)} label="Predicted win chance" />
        </div>
      </section>

      <section className="card space-y-3 p-5">
        <div className="flex flex-wrap items-start gap-3">
          <FileSignature className="mt-0.5 h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Quotations online</h2>
            <p className="text-sm text-muted">On a quotation link, customers can add optional extras and accept with their signature. Choose what else they can do.</p>
          </div>
        </div>
        <div className="space-y-2 text-sm">
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={v.portalCoupons} onChange={(e) => set('portalCoupons', e.target.checked)} />
            <span>Enter a coupon code</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={v.portalQuantities} onChange={(e) => set('portalQuantities', e.target.checked)} />
            <span>Change quantities before accepting</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={v.payOnAccept} onChange={(e) => set('payOnAccept', e.target.checked)} />
            <span>Pay when they accept: the order is confirmed and the invoice issued at once, and they go to its payment page</span>
          </label>
        </div>
      </section>

      <section className="card space-y-3 p-5">
        <div className="flex flex-wrap items-start gap-3">
          <Star className="mt-0.5 h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Loyalty points</h2>
            <p className="text-sm text-muted">Customers earn points when an invoice is fully paid, and redeem them as eWallet credit from their customer page.</p>
          </div>
          <ActiveSwitch checked={v.loyalty} onChange={(x) => set('loyalty', x)} label="Loyalty points" />
        </div>
        {v.loyalty && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="font-medium">One point for every ₹</span>
              <input type="number" min={1} step="any" className="field-input mt-1 w-full" value={v.rupeesPerPoint} onChange={(e) => set('rupeesPerPoint', Number(e.target.value))} />
            </label>
            <label className="text-sm">
              <span className="font-medium">A point is worth ₹</span>
              <input type="number" min={0.01} step="any" className="field-input mt-1 w-full" value={v.pointValue} onChange={(e) => set('pointValue', Number(e.target.value))} />
            </label>
          </div>
        )}
      </section>

      <section className="card space-y-3 p-5">
        <div className="flex flex-wrap items-start gap-3">
          <Globe className="mt-0.5 h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Website visits</h2>
            <p className="text-sm text-muted">
              With the script below on your website, every page a visitor views is recorded with their country, state and city. Once they give their email in a form or the chat, their visits show on their enquiry or contact.
            </p>
          </div>
          <ActiveSwitch checked={v.tracking} onChange={(x) => set('tracking', x)} label="Website visits" />
        </div>
        {v.tracking && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={v.geoLookup} onChange={(e) => set('geoLookup', e.target.checked)} />
            <span>
              Look up locations from IP addresses when your hosting does not provide them (sends visitors’ IP addresses to ipapi.co). Off: location only comes from Cloudflare or Vercel headers.
            </span>
          </label>
        )}
      </section>

      <section className="card space-y-3 p-5">
        <div className="flex flex-wrap items-start gap-3">
          <MessageCircle className="mt-0.5 h-5 w-5 text-el" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Live chat on your website</h2>
            <p className="text-sm text-muted">
              A chat box from the same script. Replies come from the rules below; when a visitor types an email or mobile number an enquiry (source Live Chat) is created for your team. Conversations are saved under Live Chats.
            </p>
          </div>
          <ActiveSwitch checked={v.chat} onChange={(x) => set('chat', x)} label="Live chat" />
        </div>
        {v.chat && (
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="font-medium">Greeting</span>
              <input className="field-input mt-1 w-full" value={v.greeting} onChange={(e) => set('greeting', e.target.value)} />
            </label>
            <label className="block text-sm">
              <span className="font-medium">When no rule matches</span>
              <input className="field-input mt-1 w-full" value={v.offlineMessage} onChange={(e) => set('offlineMessage', e.target.value)} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="font-medium">Only for visitors from</span>
                <input className="field-input mt-1 w-full" value={v.countries} onChange={(e) => set('countries', e.target.value)} placeholder="India, United Arab Emirates (blank: everyone)" />
              </label>
              <label className="block text-sm">
                <span className="font-medium">Only on pages containing</span>
                <input className="field-input mt-1 w-full" value={v.pages} onChange={(e) => set('pages', e.target.value)} placeholder="/pricing, /contact (blank: every page)" />
              </label>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Automatic replies</legend>
              {v.rules.map((r, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
                  <input
                    className="field-input"
                    aria-label={`Rule ${i + 1} keywords`}
                    placeholder="price, cost, rate"
                    value={r.keywords}
                    onChange={(e) => set('rules', v.rules.map((x, j) => (j === i ? { ...x, keywords: e.target.value } : x)))}
                  />
                  <input
                    className="field-input"
                    aria-label={`Rule ${i + 1} reply`}
                    placeholder="Our prices start at ₹… Share your email and we'll send the price list."
                    value={r.reply}
                    onChange={(e) => set('rules', v.rules.map((x, j) => (j === i ? { ...x, reply: e.target.value } : x)))}
                  />
                  <button type="button" className="btn-ghost" aria-label={`Remove rule ${i + 1}`} onClick={() => set('rules', v.rules.filter((_, j) => j !== i))}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
              <button type="button" className="btn-secondary" onClick={() => set('rules', [...v.rules, { keywords: '', reply: '' }])}>
                <Plus className="h-4 w-4" /> Add reply
              </button>
            </fieldset>
          </div>
        )}
      </section>

      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        {msg && (
          <span role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
            {msg.text}
          </span>
        )}
      </div>
    </form>
  );
}
