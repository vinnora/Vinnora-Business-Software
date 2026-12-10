'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ExternalLink, Phone, SkipForward } from 'lucide-react';
import { logQueuedCall } from '@/lib/sales/actions';

export interface QueuedCall {
  id: string;
  subject: string;
  dueDate: string;
  overdue: boolean;
  priority: string;
  notes: string;
  phone: string | null;
  related: { object: string; id: string; name: string; href: string } | null;
  contact: { name: string; href: string } | null;
}

const OUTCOMES = ['Answered', 'No Answer', 'Busy', 'Switched Off', 'Call Back Later', 'Wrong Number'];
const NOT_REACHED = ['No Answer', 'Busy', 'Switched Off', 'Call Back Later'];

/** One call at a time: dial, log the outcome, plan the next call; the queue moves on. */
export function CallQueue({ appHref, calls, templates }: { appHref: string; calls: QueuedCall[]; templates: { id: string; name: string; object: string }[] }) {
  const router = useRouter();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [outcome, setOutcome] = useState('');
  const [notes, setNotes] = useState('');
  const [nextAt, setNextAt] = useState('');
  const [template, setTemplate] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const order = [...calls.filter((c) => !skipped.includes(c.id)), ...calls.filter((c) => skipped.includes(c.id))];
  const current = order[0];
  if (!current) {
    return (
      <div className="card p-8 text-center">
        <p className="font-medium">No calls due.</p>
        {msg && <p className="mt-1 text-sm text-emerald-700">{msg.text}</p>}
      </div>
    );
  }
  const forObject = templates.filter((t) => t.object === current.related?.object);

  const reset = () => {
    setOutcome('');
    setNotes('');
    setNextAt('');
    setTemplate('');
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <section className="card p-5" aria-label="Current call">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted">
              {current.overdue ? <span className="font-medium text-red-700">Overdue since {current.dueDate}</span> : 'Due today'} · {current.priority} priority
            </p>
            <h2 className="mt-0.5 text-lg font-semibold">{current.subject}</h2>
            <p className="text-sm">
              {current.related && (
                <Link href={current.related.href} target="_blank" className="inline-flex items-center gap-1 text-el hover:underline">
                  {current.related.name} <ExternalLink className="h-3 w-3" />
                </Link>
              )}
              {current.contact && (
                <>
                  {' · '}
                  <Link href={current.contact.href} target="_blank" className="text-el hover:underline">
                    {current.contact.name}
                  </Link>
                </>
              )}
            </p>
          </div>
          {current.phone ? (
            <a href={`tel:${current.phone.replace(/[^\d+]/g, '')}`} className="btn-primary text-base">
              <Phone className="h-4 w-4" /> {current.phone}
            </a>
          ) : (
            <span className="text-sm text-muted">No phone number on the record</span>
          )}
        </div>
        {current.notes && <p className="mt-3 whitespace-pre-wrap rounded bg-gray-50 p-3 text-sm">{current.notes}</p>}

        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await logQueuedCall(appHref, current.id, { outcome, notes, nextAt: nextAt || undefined, emailTemplate: template || undefined });
              setMsg(r.ok ? { ok: true, text: r.message ?? 'Logged' } : { ok: false, text: r.error });
              if (r.ok) {
                reset();
                router.refresh();
              }
            });
          }}
        >
          <fieldset>
            <legend className="mb-1 text-sm font-medium">How did it go?</legend>
            <div className="flex flex-wrap gap-2">
              {OUTCOMES.map((o) => (
                <label key={o} className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${outcome === o ? 'border-el bg-el-tint font-medium text-el' : 'border-line'}`}>
                  <input type="radio" name="outcome" value={o} className="sr-only" checked={outcome === o} onChange={() => setOutcome(o)} required />
                  {o}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-sm">
            <span className="font-medium">Notes</span>
            <textarea className="field-input mt-1 w-full" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What was discussed, what they need" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="font-medium">Next call</span>
              <input type="datetime-local" className="field-input mt-1 w-full" value={nextAt} onChange={(e) => setNextAt(e.target.value)} />
              <span className="text-xs text-muted">{NOT_REACHED.includes(outcome) ? 'Blank: next working day.' : 'Blank: no further call.'}</span>
            </label>
            {NOT_REACHED.includes(outcome) && forObject.length > 0 && (
              <label className="block text-sm">
                <span className="font-medium">Email them too</span>
                <select className="field-input mt-1 w-full" value={template} onChange={(e) => setTemplate(e.target.value)}>
                  <option value="">No email</option>
                  {forObject.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-primary" disabled={pending || !outcome}>
              {pending ? 'Saving…' : 'Log call & next'}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setSkipped((s) => [...s.filter((x) => x !== current.id), current.id]);
                reset();
                setMsg(null);
              }}
            >
              <SkipForward className="h-4 w-4" /> Skip for now
            </button>
            {msg && (
              <span role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                {msg.text}
              </span>
            )}
          </div>
        </form>
      </section>

      <section className="card" aria-label="Queue">
        <h2 className="border-b border-line px-4 py-2.5 text-sm font-semibold">
          In the queue <span className="font-normal text-muted">({order.length})</span>
        </h2>
        <ol className="max-h-[32rem] divide-y divide-line overflow-auto">
          {order.map((c, i) => (
            <li key={c.id} className={`px-4 py-2 text-sm ${i === 0 ? 'bg-el-tint/50' : ''}`}>
              <p className="truncate font-medium">{c.subject}</p>
              <p className="text-xs text-muted">
                {c.related?.name ?? '—'} · {c.overdue ? <span className="text-red-700">overdue</span> : 'today'} {c.phone ? `· ${c.phone}` : ''}
              </p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
