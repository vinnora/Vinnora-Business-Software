'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Ban, CheckCircle2 } from 'lucide-react';
import { APP_CATALOG, APP_KEYS, type AppKey } from '@/lib/app-catalog';
import { reactivateWorkspace, saveSubscriberNotes, setSubscriberPlan, suspendWorkspace, type Result } from '@/lib/platform/actions';
import { PLAN_KEYS, PLANS, priceLabel, quote, TERMS, type PlanKey } from '@/lib/pricing';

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

/** Set the plan, apps, term and paid-until date by hand: a trial, an offline payment or an extension. */
export function PlanForm({ orgId, initial }: { orgId: string; initial: { plan: PlanKey; apps: AppKey[]; months: number; paidUntil: string } }) {
  const [p, setP] = useState({ ...initial, note: '' });
  const s = useSave();
  const set = (patch: Partial<typeof p>) => (s.clear(), setP({ ...p, ...patch }));
  const q = quote({ plan: p.plan, apps: p.apps, months: p.months });
  const paid = q.total > 0;
  const toggle = (k: AppKey) => set({ apps: p.apps.includes(k) ? p.apps.filter((a) => a !== k) : APP_KEYS.filter((a) => a === k || p.apps.includes(a)) });
  return (
    <section className="card space-y-4 p-5">
      <div>
        <h2 className="font-semibold">Set plan by hand</h2>
        <p className="text-sm text-muted">For a trial, a payment received outside Razorpay, or extra days. No money is charged. It takes effect at once.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Plan</span>
          <select className="field-input" value={p.plan} onChange={(e) => set({ plan: e.target.value as PlanKey })}>
            {PLAN_KEYS.map((k) => (
              <option key={k} value={k}>
                {PLANS[k].name} (up to {PLANS[k].limits.users} user{PLANS[k].limits.users === 1 ? '' : 's'})
              </option>
            ))}
          </select>
        </label>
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
              <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={p.apps.includes(k)} onChange={() => toggle(k)} />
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
          {paid && <span className="block text-xs text-muted">Before GST{q.combo ? `, with the ${q.combo.name} combo` : ''}. Shown for the record only.</span>}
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
