'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Copy, ExternalLink, RefreshCw } from 'lucide-react';
import { ActiveSwitch } from '@/components/ui/status-toggle';
import { resetWebFormAddress, saveWebForm, type WebFormInput } from '@/lib/crm/settings-actions';

function CopyBox({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <span className="mb-1 block text-xs font-medium">{label}</span>
      <div className="flex gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md border border-line bg-gray-50 px-3 py-2 text-xs">{text}</code>
        <button
          type="button"
          className="btn-secondary !py-1.5"
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          <Copy className="h-3.5 w-3.5" /> {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

export function WebFormSettings({ address, fields, initial }: { address: string | null; fields: { apiName: string; label: string; locked: boolean }[]; initial: WebFormInput }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: r.message || 'Saved.' } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  const toggle = (api: string) => setV({ ...v, fields: v.fields.includes(api) ? v.fields.filter((f) => f !== api) : [...v.fields, api] });
  const embed = address ? `<iframe src="${address}" style="width:100%;max-width:560px;height:720px;border:0" title="Enquiry form"></iframe>` : '';

  return (
    <div className="space-y-4">
      <section className="card space-y-4 p-5">
        <div className="flex items-center gap-3">
          <h2 className="flex-1 font-semibold">Form</h2>
          <ActiveSwitch checked={v.enabled} onChange={(enabled) => setV({ ...v, enabled })} label="Web form" />
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Heading</span>
          <input className="field-input" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} maxLength={120} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Introduction</span>
          <textarea className="field-input" rows={2} value={v.intro} onChange={(e) => setV({ ...v, intro: e.target.value })} maxLength={500} />
        </label>
        <fieldset>
          <legend className="mb-1.5 text-xs font-medium">Fields on the form</legend>
          <div className="grid gap-1.5 sm:grid-cols-3">
            {fields.map((f) => (
              <label key={f.apiName} className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm ${f.locked ? 'border-line bg-gray-50 text-muted' : 'cursor-pointer border-line hover:bg-gray-50'}`}>
                <input type="checkbox" checked={f.locked || v.fields.includes(f.apiName)} disabled={f.locked} onChange={() => toggle(f.apiName)} className="h-4 w-4 accent-slate-900" />
                {f.label}
                {f.locked && <span className="ml-auto text-[10px] uppercase">always</span>}
              </label>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted">Source is set to Website automatically. Name and Mobile are always asked.</p>
        </fieldset>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Message after sending</span>
          <input className="field-input" value={v.thankYou} onChange={(e) => setV({ ...v, thankYou: e.target.value })} maxLength={500} />
        </label>
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={pending} onClick={() => run(() => saveWebForm(v))}>
            {pending ? 'Saving…' : 'Save'}
          </button>
          {msg && (
            <span role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
              {msg.text}
            </span>
          )}
        </div>
      </section>

      {address && (
        <section className="card space-y-4 p-5">
          <h2 className="font-semibold">Put it on your website</h2>
          {!initial.enabled && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">The form is switched off, so this address shows “not found” until you turn it on and save.</p>}
          <CopyBox label="Link (for a button, WhatsApp or Instagram bio)" text={address} />
          <CopyBox label="Embed code (paste into your website's HTML)" text={embed} />
          <div className="flex flex-wrap gap-3">
            <a href={address} target="_blank" rel="noopener noreferrer" className="btn-secondary">
              <ExternalLink className="h-4 w-4" /> Open the form
            </a>
            <button
              type="button"
              className="btn-ghost text-sm"
              disabled={pending}
              onClick={() => confirm('Give the form a new address? The current link and embed code stop working.') && run(resetWebFormAddress)}
            >
              <RefreshCw className="h-4 w-4" /> New address (stops spam)
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
