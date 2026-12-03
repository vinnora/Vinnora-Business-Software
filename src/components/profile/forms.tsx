'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import {
  changePassword,
  createApp,
  deleteApp,
  saveApp,
  updateCompany,
  updateMyProfile,
  type AppInput,
  type CompanyInput,
  type MyProfileInput,
  type NewAppInput,
  type Result,
} from '@/lib/profile/actions';
import { LauncherCardPreview, ThemePicker } from './app-theme';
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
  const { pending, run, status } = useSave();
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
        <Field label="Email *" hint="You sign in with this email.">
          <input className="field-input" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} autoComplete="email" />
        </Field>
        <Field label="Mobile">
          <input className="field-input" type="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} placeholder="98765 43210" autoComplete="tel" />
        </Field>
      </div>
      <div className="mt-5 flex items-center gap-3">
        <button className="btn-primary" disabled={pending} onClick={() => run(() => updateMyProfile(v))}>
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

/* ------------------------------------------------------------------ */
/* App manager                                                         */
/* ------------------------------------------------------------------ */

/** Create an app with just a name, description, theme and who can open it. */
export function NewAppForm() {
  const router = useRouter();
  const [v, setV] = useState<NewAppInput>({ label: '', description: '', element: 'core', access: 'everyone' });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-4">
        {error && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <section className="card space-y-4 p-5">
          <Field label="App name *">
            <input className="field-input" value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} placeholder="e.g. Field Sales, Projects, Recruitment" maxLength={40} autoFocus />
          </Field>
          <Field label="Description" hint="One line shown on the app launcher.">
            <input className="field-input" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} placeholder="e.g. Site visits, measurements and quotes for the field team" maxLength={300} />
          </Field>
          <div>
            <span className="mb-1 block text-xs font-medium">Colour theme</span>
            <ThemePicker value={v.element} onChange={(element) => setV({ ...v, element })} />
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium">Who can open it</span>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ['everyone', 'Everyone', 'All users see it on their launcher'],
                  ['admins', 'Only administrators', 'Keep it hidden while you set it up'],
                ] as const
              ).map(([val, label, hint]) => (
                <label key={val} className={`cursor-pointer rounded-lg border p-3 transition ${v.access === val ? 'border-slate-900 bg-gray-50' : 'border-line hover:bg-gray-50'}`}>
                  <input type="radio" name="access" className="sr-only" checked={v.access === val} onChange={() => setV({ ...v, access: val })} />
                  <span className="block text-sm font-medium">{label}</span>
                  <span className="block text-xs text-muted">{hint}</span>
                </label>
              ))}
            </div>
          </div>
        </section>
        <div className="flex items-center gap-2">
          <button className="btn-secondary" onClick={() => router.push('/profile/apps')}>
            Cancel
          </button>
          <button
            className="btn-primary"
            disabled={pending || v.label.trim().length < 2}
            onClick={() =>
              start(async () => {
                setError(null);
                const r = await createApp(v);
                if (!r.ok) return setError(r.error);
                router.push(`/app/${r.apiName}`);
              })
            }
          >
            {pending ? 'Creating…' : 'Create app'}
          </button>
        </div>
        <p className="text-xs text-muted">The app starts with Home and Reports tabs. Next you’ll add objects to it — new custom ones or existing ones like Customers.</p>
      </div>
      <div>
        <span className="mb-2 block text-xs font-medium text-muted">Launcher preview</span>
        <LauncherCardPreview label={v.label} description={v.description} element={v.element} />
      </div>
    </div>
  );
}

export function AppForm({ apiName, initial, options, isStandard }: { apiName: string; initial: AppInput; options: { key: string; label: string }[]; isStandard: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const { pending, run, status } = useSave();
  const labelOf = new Map(options.map((o) => [o.key, o.label]));
  const available = options.filter((o) => !v.navItems.includes(o.key));
  const move = (i: number, d: -1 | 1) => {
    const items = [...v.navItems];
    [items[i], items[i + d]] = [items[i + d], items[i]];
    setV({ ...v, navItems: items });
  };
  return (
    <div className="space-y-4">
      <section className="card p-5">
        <h2 className="font-semibold">Details</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="App name *">
            <input className="field-input" value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} />
          </Field>
          <Field label="Description" hint="Shown on the app launcher card." wide>
            <textarea className="field-input" rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
          </Field>
          <div className="sm:col-span-2">
            <span className="mb-1 block text-xs font-medium">Colour theme</span>
            <ThemePicker value={v.element} onChange={(element) => setV({ ...v, element })} />
          </div>
        </div>
      </section>
      <section className="card p-5">
        <h2 className="font-semibold">Tabs</h2>
        <p className="text-xs text-muted">The navigation bar inside the app, left to right.</p>
        <ol className="mt-3 divide-y divide-line rounded-lg border border-line">
          {v.navItems.map((k, i) => (
            <li key={k} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="w-6 text-xs text-muted">{i + 1}</span>
              <span className="flex-1">{labelOf.get(k) ?? k}</span>
              <button type="button" className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${labelOf.get(k)} left`}>
                <ArrowUp className="h-4 w-4" />
              </button>
              <button type="button" className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-30" disabled={i === v.navItems.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${labelOf.get(k)} right`}>
                <ArrowDown className="h-4 w-4" />
              </button>
              <button type="button" className="rounded p-1 text-gray-500 hover:bg-red-50 hover:text-red-600" onClick={() => setV({ ...v, navItems: v.navItems.filter((x) => x !== k) })} aria-label={`Remove ${labelOf.get(k)}`}>
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ol>
        {available.length > 0 && (
          <div className="mt-3 flex items-center gap-2">
            <Plus className="h-4 w-4 text-el" />
            <select className="field-input max-w-xs" value="" onChange={(e) => e.target.value && setV({ ...v, navItems: [...v.navItems, e.target.value] })} aria-label="Add a tab">
              <option value="">Add a tab…</option>
              {available.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </section>
      <div className="flex items-center gap-3">
        <button className="btn-secondary" onClick={() => router.push('/profile/apps')}>
          Back
        </button>
        <button className="btn-primary" disabled={pending} onClick={() => run(() => saveApp(apiName, v))}>
          {pending ? 'Saving…' : 'Save app'}
        </button>
        {status}
        {!isStandard && (
          <button
            className="btn-danger ml-auto"
            disabled={pending}
            onClick={() => {
              if (!confirm(`Delete the ${v.label} app? Its objects and records are kept; only the app and its tabs are removed.`)) return;
              run(
                () => deleteApp(apiName),
                () => router.push('/profile/apps'),
              );
            }}
          >
            <Trash2 className="h-4 w-4" /> Delete app
          </button>
        )}
      </div>
    </div>
  );
}
