'use client';

import { FONT_STACKS } from '@/lib/finance/settings';
import type { DocDraft } from '@/lib/templates/documents';

/** The workspace's own details, shown where a template leaves the sender blank. */
export interface CompanyDetails {
  name: string;
  address: string;
  gstin: string;
  state: string;
}

const TITLES: Record<string, string> = { Invoice: 'Tax Invoice', Quotation: 'Quotation', SalesOrder: 'Sales Order', PurchaseOrder: 'Purchase Order' };

const SAMPLE_LINES = [
  { item: 'Stainless steel valve 2"', hsn: '84818030', qty: 10, unit: 'Nos', rate: 1850 },
  { item: 'Installation and testing', hsn: '998719', qty: 1, unit: 'Job', rate: 4500 },
  { item: 'PTFE seal kit', hsn: '39269099', qty: 4, unit: 'Set', rate: 320 },
];

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** An inline field: plain text in a preview, an input that looks like the text when editing. */
function Inline({
  value,
  placeholder,
  onChange,
  className = '',
  multiline,
  label,
}: {
  value: string;
  placeholder: string;
  onChange?: (v: string) => void;
  className?: string;
  multiline?: boolean;
  label: string;
}) {
  if (!onChange) return value || placeholder ? <span className={`${className} ${multiline ? 'whitespace-pre-line' : ''}`}>{value || placeholder}</span> : null;
  const cls = `w-full rounded border border-dashed border-sky-300 bg-sky-50/40 px-1 outline-none placeholder:text-gray-400 hover:border-sky-500 focus:border-sky-600 focus:bg-white ${className}`;
  return multiline ? (
    <textarea aria-label={label} title={label} rows={3} className={`${cls} resize-none`} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
  ) : (
    <input aria-label={label} title={label} className={cls} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
  );
}

/**
 * A sample document in the template's look. With `onChange` the sender, the recipient heading, the
 * footer and the signatory are edited right on the page; blank sender fields show (and print) the
 * company's own details.
 */
export function DocPreview({ draft, company, onChange }: { draft: DocDraft; company: CompanyDetails; onChange?: (d: DocDraft) => void }) {
  const modern = draft.style === 'modern';
  const compact = draft.style === 'compact';
  const accent = draft.accent;
  const sender = draft.sender ?? {};
  const rcpt = { showContact: true, showGstin: true, showShipTo: true, ...(draft.recipient ?? {}) };
  const edit = onChange
    ? {
        sender: (k: keyof NonNullable<DocDraft['sender']>) => (v: string) => onChange({ ...draft, sender: { ...sender, [k]: v } }),
        set: (k: 'footer' | 'signatory') => (v: string) => onChange({ ...draft, [k]: v }),
        label: (v: string) => onChange({ ...draft, recipient: { ...rcpt, label: v } }),
      }
    : null;
  const taxable = SAMPLE_LINES.reduce((s, l) => s + l.qty * l.rate, 0);
  const gst = Math.round(taxable * 0.18 * 100) / 100;

  return (
    <article className={`bg-white ${compact ? 'p-5 text-[10px]' : 'p-6 text-[11px]'} leading-snug text-gray-900`} style={{ fontFamily: FONT_STACKS[draft.font] }}>
      <header className={`flex items-start gap-4 ${modern ? '-mx-6 -mt-6 mb-1 p-6 pb-4 text-white' : 'border-b-2 pb-3'}`} style={modern ? { background: accent } : { borderColor: accent }}>
        {draft.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- the business's own logo, any size
          <img src={draft.logoUrl} alt="Logo" className="h-12 max-w-[110px] shrink-0 object-contain" />
        ) : (
          onChange && <span className={`grid h-12 w-16 shrink-0 place-items-center rounded border border-dashed text-[9px] ${modern ? 'border-white/60 text-white/80' : 'border-gray-300 text-gray-400'}`}>Your logo</span>
        )}
        <div className={`min-w-0 flex-1 space-y-0.5 ${modern ? '[&_input]:text-gray-900 [&_textarea]:text-gray-900' : ''}`}>
          <div className="text-base font-bold">
            <Inline label="Business name" value={sender.name ?? ''} placeholder={company.name} onChange={edit?.sender('name')} />
          </div>
          <div className={modern ? 'text-white/85' : 'text-gray-700'}>
            <Inline label="Address" multiline value={sender.address ?? ''} placeholder={company.address || 'Your address'} onChange={edit?.sender('address')} />
          </div>
          {company.state && !sender.address && <div className={modern ? 'text-white/85' : 'text-gray-700'}>State: {company.state}</div>}
          <div className="flex gap-2">
            <span className="shrink-0 font-semibold">GSTIN:</span>
            <Inline label="GSTIN" className="font-mono" value={sender.gstin ?? ''} placeholder={company.gstin || '—'} onChange={edit?.sender('gstin')} />
          </div>
          {(onChange || sender.phone || sender.email) && (
            <div className={`flex gap-2 ${modern ? 'text-white/85' : 'text-gray-700'}`}>
              <Inline label="Phone" value={sender.phone ?? ''} placeholder={onChange ? 'Phone (optional)' : ''} onChange={edit?.sender('phone')} />
              <Inline label="Email" value={sender.email ?? ''} placeholder={onChange ? 'Email (optional)' : ''} onChange={edit?.sender('email')} />
            </div>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-lg font-bold uppercase tracking-wide" style={modern ? undefined : { color: accent }}>
            {TITLES[draft.object] ?? draft.object}
          </p>
          <p className="mt-1 font-semibold">INV/2026-27/0042</p>
          <p>Date: 10 Dec 2026</p>
          <p>Due: 9 Jan 2027</p>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-4 border-b border-gray-300 py-2.5">
        <div>
          <div className="text-[9px] font-semibold uppercase tracking-wider text-gray-500">
            <Inline label="Recipient heading" className="uppercase" value={rcpt.label ?? ''} placeholder={draft.object === 'PurchaseOrder' ? 'Vendor' : 'Bill to'} onChange={edit?.label} />
          </div>
          <p className="font-semibold">Acme Engineering Pvt Ltd</p>
          {rcpt.showContact && <p>Attn: Priya Sharma</p>}
          <p className="text-gray-700">Plot 21, MIDC Bhosari, Pune - 411026</p>
          {rcpt.showGstin && (
            <p>
              <b>GSTIN:</b> <span className="font-mono">27AACCA1234B1Z5</span>
            </p>
          )}
        </div>
        <div>
          {rcpt.showShipTo && (
            <>
              <p className="text-[9px] font-semibold uppercase tracking-wider text-gray-500">{draft.object === 'PurchaseOrder' ? 'Deliver to' : 'Ship to'}</p>
              <p className="text-gray-700">Gate 3, Chakan Industrial Area, Pune - 410501</p>
            </>
          )}
          <p className="mt-1">
            <b>Place of supply:</b> Maharashtra (27)
          </p>
        </div>
      </section>

      <table className="mt-2 w-full border-collapse">
        <thead>
          <tr className="border-y border-gray-900 text-left text-[9px] uppercase tracking-wider">
            <th className="py-1 pr-2">#</th>
            <th className="py-1 pr-2">Item</th>
            <th className="py-1 pr-2">HSN/SAC</th>
            <th className="py-1 pr-2 text-right">Qty</th>
            <th className="py-1 pr-2 text-right">Rate</th>
            <th className="py-1 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {SAMPLE_LINES.map((l, i) => (
            <tr key={l.item} className="border-b border-gray-200">
              <td className="py-1 pr-2">{i + 1}</td>
              <td className="py-1 pr-2 font-medium">{l.item}</td>
              <td className="py-1 pr-2 font-mono">{l.hsn}</td>
              <td className="py-1 pr-2 text-right">
                {l.qty} {l.unit}
              </td>
              <td className="py-1 pr-2 text-right">{inr(l.rate)}</td>
              <td className="py-1 text-right">{inr(l.qty * l.rate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="ml-auto mt-2 w-1/2">
        <tbody>
          <tr>
            <td className="text-gray-700">Taxable value</td>
            <td className="text-right">{inr(taxable)}</td>
          </tr>
          <tr>
            <td className="text-gray-700">CGST 9%</td>
            <td className="text-right">{inr(gst / 2)}</td>
          </tr>
          <tr>
            <td className="text-gray-700">SGST 9%</td>
            <td className="text-right">{inr(gst / 2)}</td>
          </tr>
          <tr className="border-t-2 text-[12px] font-bold" style={{ borderColor: accent, color: accent === '#111827' ? undefined : accent }}>
            <td className="pt-1">Total</td>
            <td className="pt-1 text-right">{inr(taxable + gst)}</td>
          </tr>
        </tbody>
      </table>

      <footer className="mt-8 flex items-end justify-between gap-4">
        <div className="min-w-0 flex-1 text-[9px] text-gray-600">
          <Inline label="Footer note" multiline value={draft.footer ?? ''} placeholder={onChange ? 'Footer: bank details, terms, thank-you note…' : ''} onChange={edit?.set('footer')} />
          <p className="mt-1">This is a computer-generated document.</p>
        </div>
        <div className="w-40 shrink-0 text-right">
          <p>For {sender.name || company.name}</p>
          <div className="h-8" />
          <div className="border-t border-gray-400 pt-1 text-gray-700">
            <Inline label="Signatory" value={draft.signatory ?? ''} placeholder="Authorised Signatory" onChange={edit?.set('signatory')} />
          </div>
        </div>
      </footer>
    </article>
  );
}
