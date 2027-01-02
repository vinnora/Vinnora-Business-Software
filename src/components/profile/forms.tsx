'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  changePassword,
  updateCompany,
  updateMyProfile,
  type CompanyInput,
  type MyProfileInput,
  type Result,
} from '@/lib/profile/actions';
import { MONTHS, TIMEZONES } from '@/lib/profile/options';
import { STATE_NAMES } from '@/lib/india';

/* ------------------------------------------------------------------ */
/* Shared bits                                                         */
/* ------------------------------------------------------------------ */

function Field({ label, hint, children, wide }: { label: string; hint?: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={`block ${wide ? 'sm:col-span-2' : ''}`}>
      <span className="mb-1 block text-xs font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

/** Save button with the result message next to it. */
function useSave() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<Result | null>(null);
  const run = (fn: () => Promise<Result>, after?: () => void) =>
    start(async () => {
      setResult(null);
      const r = await fn();
      setResult(r);
      if (r.ok) {
        after?.();
        router.refresh();
      }
    });
  const status = result && (
    <span role={result.ok ? 'status' : 'alert'} className={`text-sm ${result.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {result.ok ? result.message : result.error}
    </span>
  );
  return { pending, run, status };
}

/* ------------------------------------------------------------------ */
/* My profile                                                          */
/* ------------------------------------------------------------------ */

export function MyProfileForm({ initial }: { initial: MyProfileInput }) {
  const [v, setV] = useState(initial);
  const [password, setPassword] = useState('');
  const { pending, run, status } = useSave();
  const moving = v.email.trim().toLowerCase() !== initial.email.toLowerCase();
  const save = () =>
    run(
      () => updateMyProfile({ ...v, password }),
      () => {
        // The old email stays until the link sent to the new one is opened.
        setV({ ...v, email: initial.email });
        setPassword('');
      },
    );
  return (
    <section className="card p-5">
      <h2 className="font-semibold">Personal details</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Full name *">
          <input className="field-input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} autoComplete="name" />
        </Field>
        <Field label="Job title">
          <input className="field-input" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="e.g. Sales Manager" />
        </Field>
        <Field label="Email *" hint={moving ? 'We send a link to the new address. It is used once you open it.' : 'You sign in with this email.'}>
          <input className="field-input" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} autoComplete="email" />
        </Field>
        <Field label="Mobile">
          <input className="field-input" type="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} placeholder="98765 43210" autoComplete="tel" />
        </Field>
        {moving && (
          <Field label="Current password *" hint="Needed to change your email.">
            <input className="field-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </Field>
        )}
      </div>
      <div className="mt-5 flex items-center gap-3">
        <button className="btn-primary" disabled={pending || (moving && !password)} onClick={save}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        {status}
      </div>
    </section>
  );
}

export function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const { pending, run, status } = useSave();
  const mismatch = confirm.length > 0 && confirm !== next;
  return (
    <section className="card p-5">
      <h2 className="font-semibold">Change password</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Field label="Current password">
          <input className="field-input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        </Field>
        <Field label="New password" hint="At least 8 characters.">
          <input className="field-input" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Confirm new password">
          <input className={`field-input ${mismatch ? '!border-red-400' : ''}`} type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
          {mismatch && <span className="mt-1 block text-xs text-red-600">Doesn’t match the new password</span>}
        </Field>
      </div>
      <div className="mt-5 flex items-center gap-3">
        <button
          className="btn-secondary"
          disabled={pending || !current || !next || next !== confirm}
          onClick={() =>
            run(
              () => changePassword(current, next),
              () => {
                setCurrent('');
                setNext('');
                setConfirm('');
              },
            )
          }
        >
          {pending ? 'Changing…' : 'Change password'}
        </button>
        {status}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Company                                                             */
/* ------------------------------------------------------------------ */

/** Longest side of the stored logo, in pixels: sharp in the header, small in the database. */
const LOGO_PX = 256;

/** Reads an image file and shrinks it to a small PNG (or WebP when that is lighter) data URL. */
async function shrinkLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, LOGO_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png');
    const webp = canvas.toDataURL('image/webp', 0.9);
    return webp.startsWith('data:image/webp') && webp.length < png.length ? webp : png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function LogoPicker({ value, onChange, disabled }: { value: string; onChange: (logo: string) => void; disabled: boolean }) {
  const [error, setError] = useState('');
  return (
    <div className="sm:col-span-2">
      <span className="mb-1 block text-xs font-medium">Company logo</span>
      <div className="flex flex-wrap items-center gap-4">
        <span className="grid h-16 w-40 place-items-center rounded-lg border border-line bg-slate-950 p-2">
          {value ? (
            <span className="flex h-10 max-w-full items-center rounded-md bg-white px-2 py-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={value} alt="Company logo" className="max-h-full max-w-full object-contain" />
            </span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/brand/vinnora-logo-white.svg" alt="No logo yet: Vinnora is shown" className="max-h-full max-w-full object-contain" />
          )}
        </span>
        {!disabled && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="btn-secondary cursor-pointer">
              {value ? 'Change logo' : 'Upload logo'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className="sr-only"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setError('');
                  if (!file.type.startsWith('image/')) return setError('Choose an image file.');
                  try {
                    onChange(await shrinkLogo(file));
                  } catch {
                    setError('That image could not be read. Try a PNG or JPEG.');
                  }
                }}
              />
            </label>
            {value && (
              <button type="button" className="btn-ghost" onClick={() => onChange('')}>
                Remove
              </button>
            )}
          </div>
        )}
      </div>
      <span className="mt-1 block text-xs text-muted">Shown with the company name at the top of the apps page. A wide logo on a transparent background looks best. Until you add one, the Vinnora logo is shown. Save to apply.</span>
      {error && (
        <span role="alert" className="mt-1 block text-xs text-red-600">
          {error}
        </span>
      )}
    </div>
  );
}

export function CompanyForm({ initial, readOnly }: { initial: CompanyInput; readOnly: boolean }) {
  const [v, setV] = useState(initial);
  const { pending, run, status } = useSave();
  const set = (p: Partial<CompanyInput>) => setV({ ...v, ...p });
  const common = { disabled: readOnly };
  return (
    <div className="space-y-4">
      {readOnly && <p className="rounded-md border border-line bg-gray-50 px-3 py-2 text-sm text-muted">Only administrators can change company details.</p>}
      <section className="card p-5">
        <h2 className="font-semibold">Business</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <LogoPicker value={v.logo} onChange={(logo) => set({ logo })} disabled={readOnly} />
          <Field label="Company name *" hint="Shown across the app.">
            <input className="field-input" value={v.name} onChange={(e) => set({ name: e.target.value })} {...common} />
          </Field>
          <Field label="Legal name" hint="Printed on quotations and invoices.">
            <input className="field-input" value={v.legalName} onChange={(e) => set({ legalName: e.target.value })} {...common} />
          </Field>
          <Field label="GSTIN" hint="Leave blank if not registered.">
            <input className="field-input uppercase" maxLength={15} value={v.gstin} onChange={(e) => set({ gstin: e.target.value })} placeholder="27ABCDE1234F1Z5" {...common} />
          </Field>
          <Field label="PAN" hint="Filled from the GSTIN when blank.">
            <input className="field-input uppercase" maxLength={10} value={v.pan} onChange={(e) => set({ pan: e.target.value })} placeholder="ABCDE1234F" {...common} />
          </Field>
        </div>
      </section>
      <section className="card p-5">
        <h2 className="font-semibold">Registered address</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Address" wide>
            <textarea className="field-input" rows={2} value={v.address} onChange={(e) => set({ address: e.target.value })} {...common} />
          </Field>
          <Field label="City">
            <input className="field-input" value={v.city} onChange={(e) => set({ city: e.target.value })} {...common} />
          </Field>
          <Field label="PIN code">
            <input className="field-input" inputMode="numeric" maxLength={6} value={v.pincode} onChange={(e) => set({ pincode: e.target.value })} {...common} />
          </Field>
          <Field label="State *" hint="Decides CGST + SGST or IGST on invoices.">
            <select className="field-input" value={v.state} onChange={(e) => set({ state: e.target.value })} {...common}>
              <option value="">Choose…</option>
              {STATE_NAMES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
        </div>
      </section>
      <section className="card p-5">
        <h2 className="font-semibold">Bank &amp; UPI</h2>
        <p className="text-sm text-muted">Printed on quotations, proformas and invoices with a UPI QR code, so customers can pay advances straight away.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="UPI ID" hint="e.g. business@okhdfcbank">
            <input className="field-input" value={v.payment.upiId} onChange={(e) => set({ payment: { ...v.payment, upiId: e.target.value } })} placeholder="business@okhdfcbank" {...common} />
          </Field>
          <Field label="UPI payee name" hint="Shown in the customer's UPI app.">
            <input className="field-input" value={v.payment.payeeName} onChange={(e) => set({ payment: { ...v.payment, payeeName: e.target.value } })} {...common} />
          </Field>
          <Field label="Account name">
            <input className="field-input" value={v.payment.accountName} onChange={(e) => set({ payment: { ...v.payment, accountName: e.target.value } })} {...common} />
          </Field>
          <Field label="Account number">
            <input className="field-input" inputMode="numeric" maxLength={18} value={v.payment.accountNumber} onChange={(e) => set({ payment: { ...v.payment, accountNumber: e.target.value } })} {...common} />
          </Field>
          <Field label="IFSC">
            <input className="field-input uppercase" maxLength={11} value={v.payment.ifsc} onChange={(e) => set({ payment: { ...v.payment, ifsc: e.target.value } })} placeholder="HDFC0001234" {...common} />
          </Field>
          <Field label="Bank and branch">
            <div className="grid grid-cols-2 gap-2">
              <input className="field-input" value={v.payment.bankName} onChange={(e) => set({ payment: { ...v.payment, bankName: e.target.value } })} placeholder="Bank" aria-label="Bank name" {...common} />
              <input className="field-input" value={v.payment.branch} onChange={(e) => set({ payment: { ...v.payment, branch: e.target.value } })} placeholder="Branch" aria-label="Branch" {...common} />
            </div>
          </Field>
        </div>
      </section>
      <section className="card p-5">
        <h2 className="font-semibold">Regional</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Financial year starts in">
            <select className="field-input" value={v.fiscalYearStartMonth} onChange={(e) => set({ fiscalYearStartMonth: Number(e.target.value) })} {...common}>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Time zone">
            <select className="field-input" value={v.timezone} onChange={(e) => set({ timezone: e.target.value })} {...common}>
              {TIMEZONES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="Currency">
            <input className="field-input" value="Indian Rupee (₹)" disabled />
          </Field>
        </div>
      </section>
      {!readOnly && (
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={pending} onClick={() => run(() => updateCompany(v))}>
            {pending ? 'Saving…' : 'Save company details'}
          </button>
          {status}
        </div>
      )}
    </div>
  );
}

