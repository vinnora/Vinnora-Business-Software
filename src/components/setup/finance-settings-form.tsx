'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { BookOpen, Coins, PlayCircle } from 'lucide-react';
import type { FinanceSettings } from '@/lib/db/schema';
import { loadAccountingSetup, refreshRatesNow, runFinanceJobsNow, saveFinanceSettings, type FinanceResult } from '@/lib/finance/actions';
import { ACCENTS, FONT_STACKS, QR_DOCUMENTS, QR_PIXELS, UPI_APP_NAMES, type DocTemplate, type PaymentQr } from '@/lib/finance/settings';

type Initial = Required<Pick<FinanceSettings, 'lockDates' | 'creditLimit' | 'taxBasis' | 'reminders' | 'autoRates' | 'portal' | 'rateFrequency' | 'numberOnConfirm' | 'roundTotals' | 'threeWay'>> & { template: DocTemplate; paymentQr: PaymentQr };

const Label = ({ children }: { children: React.ReactNode }) => <span className="mb-1 block text-xs font-medium">{children}</span>;
const Hint = ({ children }: { children: React.ReactNode }) => <span className="mt-1 block text-xs text-muted">{children}</span>;

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
    </label>
  );
}

function Segmented<T extends string>({ value, options, onChange, name }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; name: string }) {
  return (
    <div role="radiogroup" aria-label={name} className="inline-flex flex-wrap rounded-lg border border-line p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={`rounded-md px-3 py-1 text-sm ${value === o.value ? 'bg-el text-white' : 'text-gray-700 hover:bg-gray-50'}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function FinanceSettingsForm({
  initial,
  defaultUpi,
  defaultPayee,
  sampleQr,
  lastDailyRun,
}: {
  initial: Initial;
  defaultUpi: string;
  defaultPayee: string;
  sampleQr: string;
  lastDailyRun: string | null;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const t = v.template;
  const q = v.paymentQr;
  const setT = (p: Partial<DocTemplate>) => setV({ ...v, template: { ...t, ...p } });
  const setQ = (p: Partial<PaymentQr>) => setV({ ...v, paymentQr: { ...q, ...p } });
  const run = (fn: () => Promise<FinanceResult>) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: r.message || 'Done.' } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  const upi = q.upiId || defaultUpi;
  const px = QR_PIXELS[q.size];

  return (
    <div className="space-y-4">
      {/* Accounting setup */}
      <section className="card flex flex-wrap items-start gap-3 p-5">
        <BookOpen className="mt-0.5 h-5 w-5 text-el" />
        <div className="min-w-0 flex-1 text-sm">
          <h2 className="font-semibold">India accounting setup</h2>
          <p className="text-muted">
            Adds a chart of accounts, GST and IGST taxes (0, 5, 18 and 40%, price-inclusive, exempt, export, reverse charge), fiscal positions for intra-state, inter-state, export and SEZ, sales /
            purchase / bank / cash / miscellaneous journals, common currencies, three payment follow-up levels and analytic plans. Invoices, payments, bills and credit notes post to the
            ledgers automatically, with or without this. Safe to load again.
          </p>
        </div>
        <button type="button" className="btn-secondary" disabled={pending} onClick={() => run(loadAccountingSetup)}>
          Load accounting setup
        </button>
      </section>

      {/* Invoice look */}
      <section className="card space-y-4 p-5">
        <div>
          <h2 className="font-semibold">Invoice &amp; quotation look</h2>
          <p className="text-sm text-muted">Applies to printed and shared quotations, sales orders and invoices.</p>
        </div>
        <div className="grid gap-5 lg:grid-cols-[1fr_260px]">
          <div className="space-y-4">
            <div>
              <Label>Layout</Label>
              <Segmented
                name="Layout"
                value={t.style ?? 'classic'}
                onChange={(style) => setT({ style })}
                options={[
                  { value: 'classic', label: 'Classic' },
                  { value: 'modern', label: 'Modern (colour band)' },
                  { value: 'compact', label: 'Compact' },
                ]}
              />
            </div>
            <div>
              <Label>Colour</Label>
              <div className="flex flex-wrap items-center gap-2">
                {ACCENTS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Colour ${c}`}
                    aria-pressed={t.accent === c}
                    className={`h-7 w-7 rounded-full border-2 ${t.accent === c ? 'border-gray-900 ring-2 ring-offset-1' : 'border-white shadow'}`}
                    style={{ background: c }}
                    onClick={() => setT({ accent: c })}
                  />
                ))}
                <input type="color" aria-label="Custom colour" className="h-7 w-10 cursor-pointer rounded border border-line" value={t.accent ?? '#111827'} onChange={(e) => setT({ accent: e.target.value })} />
              </div>
            </div>
            <div>
              <Label>Font</Label>
              <Segmented
                name="Font"
                value={t.font ?? 'sans'}
                onChange={(font) => setT({ font })}
                options={[
                  { value: 'sans', label: 'Sans' },
                  { value: 'serif', label: 'Serif' },
                  { value: 'mono', label: 'Monospace' },
                ]}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <Label>Logo address (https://)</Label>
                <input className="field-input" value={t.logoUrl ?? ''} placeholder="https://…/logo.png" onChange={(e) => setT({ logoUrl: e.target.value })} />
              </label>
              <label className="block">
                <Label>Signatory</Label>
                <input className="field-input" value={t.signatory ?? ''} maxLength={80} placeholder="Authorised Signatory" onChange={(e) => setT({ signatory: e.target.value })} />
              </label>
            </div>
            <label className="block">
              <Label>Footer</Label>
              <textarea className="field-input min-h-16" value={t.footer ?? ''} maxLength={500} placeholder="e.g. Thank you for your business. Goods once sold will not be taken back." onChange={(e) => setT({ footer: e.target.value })} />
            </label>
          </div>
          {/* Preview */}
          <div aria-hidden className="overflow-hidden rounded-lg border border-line bg-white text-[10px] shadow-sm" style={{ fontFamily: FONT_STACKS[t.font ?? 'sans'] }}>
            <div className="p-3" style={t.style === 'modern' ? { background: t.accent, color: '#fff' } : { borderBottom: `2px solid ${t.accent}` }}>
              <div className="flex items-center justify-between">
                <b>Your Company</b>
                <b style={t.style === 'modern' ? {} : { color: t.accent }}>TAX INVOICE</b>
              </div>
            </div>
            <div className={t.style === 'compact' ? 'space-y-0.5 p-2' : 'space-y-1.5 p-3'}>
              {[1, 2, 3].map((i) => (
                <div key={i} className="flex justify-between border-b border-gray-100">
                  <span>Item {i}</span>
                  <span>₹ 1,000.00</span>
                </div>
              ))}
              <div className="flex justify-between pt-1 font-bold" style={{ color: t.accent }}>
                <span>Grand total</span>
                <span>₹ 3,540.00</span>
              </div>
              {q.enabled && (
                <div className="mt-2 flex items-center gap-2 rounded border border-gray-200 p-1.5">
                  <div className="h-10 w-10 [&_svg]:h-full [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: sampleQr }} />
                  <span className="text-gray-600">{q.caption || 'Scan to pay'}</span>
                </div>
              )}
              {t.footer && <p className="pt-1 text-gray-500">{t.footer}</p>}
            </div>
          </div>
        </div>
      </section>

      {/* Payment QR */}
      <section className="card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">Payment QR code</h2>
            <p className="text-sm text-muted">A UPI QR code that every UPI app can scan: {UPI_APP_NAMES.join(', ')}.</p>
          </div>
          <Toggle checked={q.enabled} onChange={(enabled) => setQ({ enabled })} label="Show the QR code" />
        </div>
        {q.enabled && (
          <div className="grid gap-5 lg:grid-cols-[1fr_200px]">
            <div className="space-y-4">
              <div>
                <Label>Show on</Label>
                <div className="flex flex-wrap gap-4">
                  {QR_DOCUMENTS.map((d) => (
                    <Toggle key={d.key} checked={q.on.includes(d.key)} onChange={(on) => setQ({ on: on ? [...q.on, d.key] : q.on.filter((x) => x !== d.key) })} label={d.label} />
                  ))}
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <Label>UPI ID</Label>
                  <input className="field-input" value={q.upiId ?? ''} placeholder={defaultUpi || 'business@okhdfcbank'} onChange={(e) => setQ({ upiId: e.target.value })} />
                  <Hint>{defaultUpi ? `Leave blank to use ${defaultUpi} from Company → Payment details.` : 'Or set it once in Company → Payment details.'}</Hint>
                </label>
                <label className="block">
                  <Label>Payee name</Label>
                  <input className="field-input" value={q.payeeName ?? ''} maxLength={50} placeholder={defaultPayee} onChange={(e) => setQ({ payeeName: e.target.value })} />
                </label>
                <label className="block">
                  <Label>Caption under the code</Label>
                  <input className="field-input" value={q.caption ?? ''} maxLength={80} onChange={(e) => setQ({ caption: e.target.value })} />
                </label>
                <label className="block">
                  <Label>Payment note</Label>
                  <input className="field-input" value={q.note ?? ''} maxLength={50} onChange={(e) => setQ({ note: e.target.value })} />
                  <Hint>Shown in the payer’s UPI app. {'{number}'} is the document number.</Hint>
                </label>
              </div>
              <div className="flex flex-wrap gap-6">
                <div>
                  <Label>Size</Label>
                  <Segmented
                    name="QR size"
                    value={q.size}
                    onChange={(size) => setQ({ size })}
                    options={[
                      { value: 'small', label: 'Small' },
                      { value: 'medium', label: 'Medium' },
                      { value: 'large', label: 'Large' },
                    ]}
                  />
                </div>
                <div>
                  <Label>Position</Label>
                  <Segmented
                    name="QR position"
                    value={q.position}
                    onChange={(position) => setQ({ position })}
                    options={[
                      { value: 'payment', label: 'With payment details' },
                      { value: 'header', label: 'Top of the page' },
                    ]}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Toggle checked={q.includeAmount} onChange={(includeAmount) => setQ({ includeAmount })} label="Put the amount due in the code" hint="The payer’s app fills in the amount. Turn off to let them enter it (e.g. part payments)." />
                <Toggle checked={q.showApps} onChange={(showApps) => setQ({ showApps })} label="List the UPI apps that can pay" />
                <Toggle checked={q.payLink} onChange={(payLink) => setQ({ payLink })} label="Add a “Pay online” link" hint="Opens a page where the customer can pay with any UPI app on their phone and tell you the UTR." />
              </div>
            </div>
            <div className="text-center">
              <div className="mx-auto [&_svg]:h-full [&_svg]:w-full" style={{ width: px, height: px }} dangerouslySetInnerHTML={{ __html: sampleQr }} />
              <p className="mt-1 text-xs text-gray-600">{q.caption || 'Scan to pay'}</p>
              <p className="text-[11px] text-muted">{upi ? `Pays ${upi}` : 'Add a UPI ID'}</p>
              {q.showApps && <p className="mt-1 text-[10px] text-muted">{UPI_APP_NAMES.slice(0, 5).join(' · ')}</p>}
            </div>
          </div>
        )}
      </section>

      {/* Controls */}
      <section className="card space-y-5 p-5">
        <h2 className="font-semibold">Controls</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <Label>Lock date for everyone</Label>
            <input type="date" className="field-input" value={v.lockDates.all ?? ''} onChange={(e) => setV({ ...v, lockDates: { ...v.lockDates, all: e.target.value || undefined } })} />
            <Hint>No one can add or change entries on or before this date, e.g. after GST returns are filed.</Hint>
          </label>
          <label className="block">
            <Label>Lock date for non-finance users</Label>
            <input type="date" className="field-input" value={v.lockDates.others ?? ''} onChange={(e) => setV({ ...v, lockDates: { ...v.lockDates, others: e.target.value || undefined } })} />
            <Hint>Only users with Manage Accounting can post on or before it. Close single months from Period Closing.</Hint>
          </label>
        </div>
        <div>
          <Label>Customer credit limits</Label>
          <Segmented
            name="Credit limits"
            value={v.creditLimit}
            onChange={(creditLimit) => setV({ ...v, creditLimit })}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'warn', label: 'Ask to confirm' },
              { value: 'block', label: 'Finance approval needed' },
            ]}
          />
          <Hint>When a sales order is confirmed or an invoice issued for a customer who would go over their credit limit.</Hint>
        </div>
        <div>
          <Label>GST is due</Label>
          <Segmented
            name="Tax basis"
            value={v.taxBasis}
            onChange={(taxBasis) => setV({ ...v, taxBasis })}
            options={[
              { value: 'accrual', label: 'On the invoice date (accrual)' },
              { value: 'cash', label: 'When it is paid (cash basis)' },
            ]}
          />
          <Hint>Sets the default view of the GST summary under Statements.</Hint>
        </div>
        <div className="space-y-3">
          <Toggle
            checked={v.reminders.enabled}
            onChange={(enabled) => setV({ ...v, reminders: { enabled } })}
            label="Send payment reminders automatically"
            hint="Overdue invoices get the email or WhatsApp of each Payment Follow-up level, once a day."
          />
          <Toggle checked={v.autoRates} onChange={(autoRates) => setV({ ...v, autoRates })} label="Update currency rates automatically" hint="Fetched from a public exchange-rate service for currencies set to update automatically." />
          {v.autoRates && (
            <div className="pl-12">
              <Segmented
                name="Rate updates"
                value={v.rateFrequency}
                onChange={(rateFrequency) => setV({ ...v, rateFrequency })}
                options={[
                  { value: 'daily', label: 'Daily' },
                  { value: 'weekly', label: 'Weekly' },
                  { value: 'monthly', label: 'Monthly' },
                ]}
              />
            </div>
          )}
          <Toggle
            checked={v.numberOnConfirm}
            onChange={(numberOnConfirm) => setV({ ...v, numberOnConfirm })}
            label="Number invoices when they are issued"
            hint="Drafts get a temporary number; the next invoice or credit note number is taken when it is confirmed, so discarded drafts leave no gaps. Gaps in the sequence are flagged on the list."
          />
          <Toggle
            checked={v.roundTotals}
            onChange={(roundTotals) => setV({ ...v, roundTotals })}
            label="Round invoice totals to the rupee"
            hint="New invoices round the grand total to whole rupees; the difference shows as Round Off and posts to its own ledger. Can be changed on each invoice."
          />
          <Toggle
            checked={v.portal.enabled}
            onChange={(enabled) => setV({ ...v, portal: { enabled } })}
            label="Customer portal"
            hint="A private page per customer with their quotations, orders and invoices, and links to pay. Share it from the customer’s record."
          />
        </div>
        <div className="space-y-3 border-t border-line pt-4">
          <Toggle
            checked={v.threeWay.enabled}
            onChange={(enabled) => setV({ ...v, threeWay: { ...v.threeWay, enabled } })}
            label="3-way match vendor bills"
            hint="Compares each bill raised against a purchase order with what was ordered and what was received (done goods receipts), and shows the result on the bill."
          />
          {v.threeWay.enabled && (
            <div className="grid gap-4 pl-12 sm:grid-cols-2">
              <label className="block">
                <Label>Tolerance (%)</Label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  className="field-input"
                  value={v.threeWay.tolerancePct}
                  onChange={(e) => setV({ ...v, threeWay: { ...v.threeWay, tolerancePct: Number(e.target.value) } })}
                />
                <Hint>Differences up to this share of the amount still count as matched.</Hint>
              </label>
              <Toggle
                checked={v.threeWay.block}
                onChange={(block) => setV({ ...v, threeWay: { ...v.threeWay, block } })}
                label="Hold bills that don't match"
                hint="A bill that doesn't match can't be approved until a finance manager ticks Approve Despite Mismatch."
              />
            </div>
          )}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending} onClick={() => run(() => saveFinanceSettings(v))}>
          {pending ? 'Working…' : 'Save'}
        </button>
        <button type="button" className="btn-secondary" disabled={pending} onClick={() => run(refreshRatesNow)}>
          <Coins className="h-4 w-4" /> Update rates now
        </button>
        <button type="button" className="btn-secondary" disabled={pending} onClick={() => run(runFinanceJobsNow)}>
          <PlayCircle className="h-4 w-4" /> Run daily jobs now
        </button>
        {msg && (
          <span role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
            {msg.text}
          </span>
        )}
      </div>
      <p className="text-xs text-muted">
        Daily jobs (overdue invoices, reminders, subscription invoices, depreciation, deferrals, reversing entries) run by themselves every morning, for workspaces with the Finance app
        {lastDailyRun ? `; last run ${lastDailyRun}` : ''}. Payment providers, follow-up levels, taxes and journals are in the{' '}
        <Link href="/app/finance" className="text-el hover:underline">
          Finance app
        </Link>
        .
      </p>
    </div>
  );
}
