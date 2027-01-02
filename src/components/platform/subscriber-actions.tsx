'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Ban, CheckCircle2 } from 'lucide-react';
import { APP_CATALOG, APP_KEYS, type AppKey } from '@/lib/app-catalog';
import { allowEmailAgain, checkPayments, reactivateWorkspace, refundPayment, resetSubscriberTwoStep, resolvePayment, saveSubscriberNotes, setFoundingOffer, setSubscriberPlan, suspendWorkspace, type Result } from '@/lib/platform/actions';
import { FREE_LIMITS, priceLabel, quote, TERMS, type PlanKey } from '@/lib/pricing';

function useSave() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (fn: () => Promise<Result>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setStatus(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
      if (r.ok) {
        after?.();
        router.refresh();
      }
    });
  return { pending, status, run, clear: () => setStatus(null) };
}

function Status({ status }: { status: { ok: boolean; text: string } | null }) {
  if (!status) return null;
  return (
    <span role={status.ok ? 'status' : 'alert'} className={`text-sm ${status.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {status.text}
    </span>
  );
}

export function CheckPaymentsButton() {
  const s = useSave();
  return (
    <span className="flex flex-wrap items-center gap-3">
      <button type="button" className="btn-secondary" disabled={s.pending} onClick={() => s.run(() => checkPayments())}>
        {s.pending ? 'Checking…' : 'Check with Razorpay now'}
      </button>
      <Status status={s.status} />
    </span>
  );
}

/** A payment that needs a look, with what was done about it. */
export function ResolvePayment({ id }: { id: string }) {
  const [note, setNote] = useState('');
  const s = useSave();
  return (
    <span className="flex flex-wrap items-center gap-2">
      <input className="field-input w-56" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was done" aria-label="What was done about this payment" maxLength={300} />
      <button type="button" className="btn-secondary" disabled={s.pending || note.trim().length < 3} onClick={() => s.run(() => resolvePayment(id, note))}>
        Dealt with
      </button>
      <Status status={s.status} />
    </span>
  );
}

/** Lets someone who lost their phone and recovery codes set up a new authenticator app. */
export function TwoStepCard({ orgId, people }: { orgId: string; people: { id: string; name: string; email: string }[] }) {
  const [who, setWho] = useState('');
  const [reason, setReason] = useState('');
  const s = useSave();
  if (!people.length) return null;
  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Lost authenticator app</h2>
      <p className="text-sm text-muted">Another administrator of theirs can do this under Settings → Users. Reset it here only when they have none, and only after checking who is asking on a phone number you already have.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">User</span>
          <select className="field-input" value={who} onChange={(e) => (s.clear(), setWho(e.target.value))}>
            <option value="">Choose…</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.email})
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">How you checked</span>
          <input className="field-input" maxLength={300} value={reason} onChange={(e) => (s.clear(), setReason(e.target.value))} placeholder="Called the number on file" />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary" disabled={s.pending || !who || reason.trim().length < 3} onClick={() => s.run(() => resetSubscriberTwoStep(orgId, who, reason), () => setReason(''))}>
          {s.pending ? 'Resetting…' : 'Reset two-step sign-in'}
        </button>
        <Status status={s.status} />
      </div>
    </section>
  );
}

/** Lets a workspace send email again after it was paused for bounces or spam reports. */
export function ResumeEmail({ orgId, why }: { orgId: string; why: string }) {
  const [reason, setReason] = useState('');
  const s = useSave();
  return (
    <div className="mt-4 space-y-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900">
      <p>{why} It starts again by itself after a week.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="field-input w-64 bg-white" maxLength={300} value={reason} onChange={(e) => (s.clear(), setReason(e.target.value))} placeholder="What was done about it" aria-label="What was done about it" />
        <button type="button" className="btn-secondary" disabled={s.pending || reason.trim().length < 3} onClick={() => s.run(() => allowEmailAgain(orgId, reason))}>
          {s.pending ? 'Saving…' : 'Allow email again'}
        </button>
        <Status status={s.status} />
      </div>
    </div>
  );
}

/** Suspend a workspace (with a reason), or let it back in. */
export function SuspendCard({ orgId, name, suspended, own }: { orgId: string; name: string; suspended: { at: string; by: string; reason: string } | null; own: boolean }) {
  const [reason, setReason] = useState('');
  const s = useSave();
  if (own) {
    return (
      <section className="card p-5">
        <h2 className="font-semibold">Access</h2>
        <p className="mt-1 text-sm text-muted">This is Vinnora&apos;s own workspace. It can&apos;t be suspended.</p>
      </section>
    );
  }
  if (suspended) {
    return (
      <section className="card space-y-3 border-red-200 bg-red-50 p-5">
        <h2 className="flex items-center gap-2 font-semibold text-red-800">
          <Ban className="h-4 w-4" /> Suspended
        </h2>
        <p className="text-sm text-red-900">
          By {suspended.by}. Reason: {suspended.reason}
        </p>
        <p className="text-sm text-red-900">Nobody in {name} or its sandboxes can sign in, and its API keys and web forms are off. Its data is kept.</p>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-primary" disabled={s.pending} onClick={() => s.run(() => reactivateWorkspace(orgId))}>
            <CheckCircle2 className="h-4 w-4" /> {s.pending ? 'Reactivating…' : 'Reactivate'}
          </button>
          <Status status={s.status} />
        </div>
      </section>
    );
  }
  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Access</h2>
      <p className="text-sm text-muted">Suspending stops every sign-in, API key and web form of {name} and its sandboxes until you reactivate it. Its data is kept.</p>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Reason</span>
        <input className="field-input" maxLength={300} value={reason} onChange={(e) => (s.clear(), setReason(e.target.value))} placeholder="Chargeback on the last payment" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn-danger"
          disabled={s.pending || reason.trim().length < 3}
          onClick={() => {
            if (window.confirm(`Suspend ${name}? Its users are signed out on their next click.`)) s.run(() => suspendWorkspace(orgId, reason), () => setReason(''));
          }}
        >
          <Ban className="h-4 w-4" /> {s.pending ? 'Suspending…' : 'Suspend workspace'}
        </button>
        <Status status={s.status} />
      </div>
    </section>
  );
}

/** Give back all or part of a payment through Razorpay. */
export function RefundCard({ orgId, name, payments, lastId }: { orgId: string; name: string; payments: { id: string; label: string; amount: number; refunded: number }[]; lastId: string }) {
  const [id, setId] = useState(payments[0].id);
  const p = payments.find((x) => x.id === id) ?? payments[0];
  const left = Math.round((p.amount - p.refunded) * 100) / 100;
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [endPlan, setEndPlan] = useState(false);
  const s = useSave();
  const n = Number(amount);
  return (
    <section className="card space-y-3 p-5">
      <div>
        <h2 className="font-semibold">Refund a payment</h2>
        <p className="text-sm text-muted">The money goes back through Razorpay to the account it came from, and the subscriber gets a credit note by email. It can&apos;t be undone.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Payment</span>
          <select className="field-input" value={id} onChange={(e) => (s.clear(), setId(e.target.value), setEndPlan(false))}>
            {payments.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Amount with GST (₹)</span>
          <input type="number" min="1" max={left} step="0.01" className="field-input" value={amount} onChange={(e) => (s.clear(), setAmount(e.target.value))} placeholder={String(left)} />
          <span className="mt-1 block text-xs text-muted">Up to ₹{left.toLocaleString('en-IN')}</span>
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Reason</span>
        <input className="field-input" maxLength={300} value={reason} onChange={(e) => (s.clear(), setReason(e.target.value))} placeholder="Paid twice for the same plan" />
      </label>
      {id === lastId && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={endPlan} onChange={(e) => setEndPlan(e.target.checked)} />
          End their plan now (they can still read and export their data)
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn-danger"
          disabled={s.pending || !(n > 0 && n <= left) || reason.trim().length < 3}
          onClick={() => {
            if (window.confirm(`Give ₹${n.toLocaleString('en-IN')} back to ${name}? This can't be undone.`)) s.run(() => refundPayment(orgId, id, { amount: n, refunded: p.refunded, reason, endPlan }));
          }}
        >
          {s.pending ? 'Refunding…' : 'Refund'}
        </button>
        <Status status={s.status} />
      </div>
    </section>
  );
}

/** Set the plan, apps, term and paid-until date by hand: a trial, an offline payment or an extension. */
export function PlanForm({ orgId, initial }: { orgId: string; initial: { plan: PlanKey; apps: AppKey[]; months: number; users: number; paidUntil: string } }) {
  const [p, setP] = useState({ ...initial, note: '' });
  const s = useSave();
  const set = (patch: Partial<typeof p>) => (s.clear(), setP({ ...p, ...patch }));
  const q = quote({ plan: p.plan, apps: p.apps, months: p.months, users: p.users });
  const paid = q.list > 0;
  const free = p.plan === 'starter';
  const toggle = (k: AppKey) => set({ apps: free ? [k] : p.apps.includes(k) ? p.apps.filter((a) => a !== k) : APP_KEYS.filter((a) => a === k || p.apps.includes(a)) });
  return (
    <section className="card space-y-4 p-5">
      <div>
        <h2 className="font-semibold">Set plan by hand</h2>
        <p className="text-sm text-muted">For a trial, a payment received outside Razorpay, or extra days. No money is charged. It takes effect at once.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Plan</span>
          <select className="field-input" value={p.plan} onChange={(e) => set({ plan: e.target.value as PlanKey, ...(e.target.value === 'starter' ? { apps: p.apps.slice(0, 1) } : {}) })}>
            <option value="starter">Free (one app, up to {FREE_LIMITS.users} users)</option>
            <option value="standard">Paid (apps and logins below)</option>
          </select>
        </label>
        {!free && (
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Logins</span>
            <input type="number" min={1} max={500} className="field-input" value={p.users} onChange={(e) => set({ users: Math.max(1, Math.min(500, Math.floor(Number(e.target.value)) || 1)) })} />
            <span className="mt-1 block text-xs text-muted">{q.bundle === 'all' ? 'All Apps: every login is free, so this is not a limit.' : 'Active users the workspace may have.'}</span>
          </label>
        )}
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Billing term</span>
          <select className="field-input" value={p.months} onChange={(e) => set({ months: Number(e.target.value) })}>
            {TERMS.map((t) => (
              <option key={t.months} value={t.months}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Apps</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {APP_KEYS.map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <input type={free ? 'radio' : 'checkbox'} className="h-4 w-4 accent-[var(--el-primary)]" checked={p.apps.includes(k)} onChange={() => toggle(k)} />
              {APP_CATALOG[k].name}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Paid until</span>
          <input type="date" className="field-input" disabled={!paid} value={paid ? p.paidUntil : ''} onChange={(e) => set({ paidUntil: e.target.value })} />
          <span className="mt-1 block text-xs text-muted">{paid ? 'The last day the apps stay open. After it come the grace days, then the apps lock.' : 'The free plan has no end date.'}</span>
        </label>
        <div className="text-sm">
          <span className="mb-1 block font-medium">List price</span>
          <span className="block text-lg font-semibold">{priceLabel(q.perMonth)}{paid ? ' a month' : ''}</span>
          {paid && <span className="block text-xs text-muted">{q.plan.name}, before GST. Shown for the record only.</span>}
        </div>
      </div>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Why</span>
        <input className="field-input" maxLength={300} value={p.note} onChange={(e) => set({ note: e.target.value })} placeholder="14-day trial agreed on the demo call" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={s.pending || !p.apps.length || p.note.trim().length < 3 || (paid && !p.paidUntil)} onClick={() => s.run(() => setSubscriberPlan(orgId, p), () => setP((v) => ({ ...v, note: '' })))}>
          {s.pending ? 'Saving…' : 'Save plan'}
        </button>
        <Status status={s.status} />
      </div>
    </section>
  );
}

export function NotesForm({ orgId, initial }: { orgId: string; initial: string }) {
  const [notes, setNotes] = useState(initial);
  const s = useSave();
  return (
    <section className="card space-y-3 p-5">
      <div>
        <h2 className="font-semibold">Notes</h2>
        <p className="text-sm text-muted">Only Vinnora&apos;s administrators see these. The subscriber never does.</p>
      </div>
      <textarea className="field-input min-h-28" maxLength={2000} value={notes} onChange={(e) => (s.clear(), setNotes(e.target.value))} placeholder="Who to call, what was agreed, anything the next person should know." aria-label="Notes" />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary" disabled={s.pending || notes.trim() === initial.trim()} onClick={() => s.run(() => saveSubscriberNotes(orgId, notes))}>
          {s.pending ? 'Saving…' : 'Save notes'}
        </button>
        <Status status={s.status} />
      </div>
    </section>
  );
}

/** Open or close the founding-customer offer for new sign-ups. */
export function FoundingOfferSwitch({ open, closedNote }: { open: boolean; closedNote: string | null }) {
  const s = useSave();
  return (
    <section className="card flex flex-wrap items-center gap-3 p-4">
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold">Founding-customer offer {open ? <span className="text-emerald-700">· open</span> : <span className="text-gray-500">· closed</span>}</h2>
        <p className="text-sm text-muted">
          {open ? 'New sign-ups get 30% off their first paid year. Close it when Vinnora reaches its target; those who already have it keep it.' : `New sign-ups get no founding discount. ${closedNote ?? ''}`}
        </p>
      </div>
      <button
        type="button"
        className={open ? 'btn-secondary' : 'btn-primary'}
        disabled={s.pending}
        onClick={() => {
          if (!open || window.confirm('Close the founding-customer offer for new sign-ups?')) s.run(() => setFoundingOffer(!open));
        }}
      >
        {s.pending ? 'Saving…' : open ? 'Close the offer' : 'Reopen the offer'}
      </button>
      <Status status={s.status} />
    </section>
  );
}
