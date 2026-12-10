'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Check, Save } from 'lucide-react';
import { saveDocTemplate } from '@/lib/templates/actions';
import { DOC_SAMPLES, type DocDraft } from '@/lib/templates/documents';
import { DocPreview, type CompanyDetails } from './doc-preview';

const ACCENTS = ['#111827', '#0E7490', '#1E3A8A', '#047857', '#7C2D12', '#B91C1C', '#6D28D9', '#C2410C'];

/**
 * Customise a document template on the page itself: business name, address, GSTIN, logo, the
 * recipient heading, footer and signatory are typed straight into the sample. Then Save (over the
 * template being edited) or Save as a new one, optionally making it the one every document uses.
 */
export function DocTemplateEditor({
  object,
  plural,
  initial,
  id,
  name: initialName,
  company,
  backHref,
  active,
}: {
  object: string;
  plural: string;
  initial: DocDraft;
  id?: string;
  name: string;
  company: CompanyDetails;
  backHref: string;
  active: boolean;
}) {
  const router = useRouter();
  const [d, setD] = useState<DocDraft>(initial);
  const [name, setName] = useState(initialName);
  const [activate, setActivate] = useState(active || !id);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const rcpt = { showContact: true, showGstin: true, showShipTo: true, ...(d.recipient ?? {}) };
  const setR = (k: 'showContact' | 'showGstin' | 'showShipTo') => (e: React.ChangeEvent<HTMLInputElement>) => setD({ ...d, recipient: { ...rcpt, [k]: e.target.checked } });

  const save = (asNew: boolean) =>
    start(async () => {
      setMsg(null);
      const r = await saveDocTemplate(object, d, { id, asNew, name, activate });
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      router.push(backHref);
      router.refresh();
    });

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0">
        <p className="mb-2 text-sm text-muted">Click any dashed box on the page to type your own details. Leave a box empty to use your company details from Settings.</p>
        <div className="overflow-hidden rounded-lg border border-line bg-gray-100 p-4">
          <div className="mx-auto max-w-[760px] shadow-sm">
            <DocPreview draft={d} company={company} onChange={setD} />
          </div>
        </div>
      </div>

      <aside className="space-y-4 xl:sticky xl:top-20 xl:self-start">
        <section className="card space-y-3 p-4">
          <h2 className="font-semibold">Look</h2>
          <div className="grid grid-cols-3 gap-1.5">
            {DOC_SAMPLES.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setD({ ...d, sample: s.key, style: s.style, accent: s.accent, font: s.font })}
                className={`rounded-md border px-2 py-1.5 text-xs ${d.sample === s.key ? 'border-slate-900 bg-slate-50 font-semibold' : 'border-line hover:border-slate-400'}`}
              >
                {s.name}
              </button>
            ))}
          </div>
          <label className="block text-sm">
            <span className="font-medium">Layout</span>
            <select className="field-input mt-1" value={d.style} onChange={(e) => setD({ ...d, style: e.target.value as DocDraft['style'] })}>
              <option value="classic">Classic: line under the header</option>
              <option value="modern">Modern: colour band header</option>
              <option value="compact">Compact: more lines a page</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium">Font</span>
            <select className="field-input mt-1" value={d.font} onChange={(e) => setD({ ...d, font: e.target.value as DocDraft['font'] })}>
              <option value="sans">Sans serif</option>
              <option value="serif">Serif</option>
              <option value="mono">Typewriter</option>
            </select>
          </label>
          <div className="text-sm">
            <span className="font-medium">Colour</span>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {ACCENTS.map((c) => (
                <button key={c} type="button" onClick={() => setD({ ...d, accent: c })} className="grid h-7 w-7 place-items-center rounded-full ring-offset-2" style={{ background: c, boxShadow: d.accent === c ? `0 0 0 2px white, 0 0 0 4px ${c}` : undefined }} aria-label={`Colour ${c}`}>
                  {d.accent === c && <Check className="h-3.5 w-3.5 text-white" />}
                </button>
              ))}
              <input type="color" value={d.accent} onChange={(e) => setD({ ...d, accent: e.target.value })} className="h-7 w-9 cursor-pointer rounded border border-line" aria-label="Any colour" />
            </div>
          </div>
          <label className="block text-sm">
            <span className="font-medium">Logo</span>
            <input className="field-input mt-1" value={d.logoUrl ?? ''} placeholder="https://…/logo.png" onChange={(e) => setD({ ...d, logoUrl: e.target.value })} />
            <span className="mt-1 block text-xs text-muted">A web address of your logo image (PNG or JPG).</span>
          </label>
        </section>

        <section className="card space-y-2 p-4 text-sm">
          <h2 className="font-semibold">Recipient</h2>
          <p className="text-xs text-muted">Filled in from each record: the customer{object === 'PurchaseOrder' ? ' (vendor)' : ''}, its address and GSTIN. Choose what to print.</p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={rcpt.showContact} onChange={setR('showContact')} /> Contact person (Attn:)
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={rcpt.showGstin} onChange={setR('showGstin')} /> Recipient GSTIN
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={rcpt.showShipTo} onChange={setR('showShipTo')} /> {object === 'PurchaseOrder' ? 'Deliver-to address' : 'Ship-to address'}
          </label>
        </section>

        <section className="card space-y-3 p-4 text-sm">
          <label className="block">
            <span className="font-medium">Template name</span>
            <input className="field-input mt-1" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={activate} onChange={(e) => setActivate(e.target.checked)} />
            <span>Use for all {plural} (the active template, org-wide)</span>
          </label>
          {msg && <p className={msg.ok ? 'text-emerald-700' : 'text-red-700'}>{msg.text}</p>}
          <div className="flex flex-wrap gap-2">
            {id && (
              <button type="button" className="btn-primary" disabled={pending} onClick={() => save(false)}>
                <Save className="h-4 w-4" /> {pending ? 'Saving…' : 'Save'}
              </button>
            )}
            <button type="button" className={id ? 'btn-secondary' : 'btn-primary'} disabled={pending} onClick={() => save(true)}>
              {id ? 'Save as new' : pending ? 'Saving…' : 'Save as template'}
            </button>
            <button type="button" className="btn-ghost" onClick={() => router.push(backHref)}>
              Cancel
            </button>
          </div>
        </section>
      </aside>
    </div>
  );
}
