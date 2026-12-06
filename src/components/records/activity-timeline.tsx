'use client';

/** Interaction history on a record, with quick logging of a call, a follow-up or a meeting. */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { CalendarClock, CheckCircle2, Mail, MessageCircle, Phone, PhoneCall, Plus } from 'lucide-react';
import { logActivity, type LogInput } from '@/lib/crm/activity-actions';
import type { TimelineItem } from '@/lib/crm/timeline';
import { formatDateIN, formatDateTimeIN } from '@/lib/india';

const OUTCOMES = ['Answered', 'Busy', 'No Answer', 'Call Back Later', 'Switched Off', 'Wrong Number'];

const ICONS = { call: PhoneCall, followup: CheckCircle2, meeting: CalendarClock, email: Mail, whatsapp: MessageCircle };
const KINDS: { key: LogInput['kind']; label: string; icon: typeof Phone }[] = [
  { key: 'call', label: 'Log a call', icon: Phone },
  { key: 'followup', label: 'Follow-up', icon: CheckCircle2 },
  { key: 'meeting', label: 'Meeting', icon: CalendarClock },
];

function tomorrow() {
  const d = new Date(Date.now() + 86_400_000 + 330 * 60_000);
  return d.toISOString().slice(0, 10);
}

function LogForm({ object, recordId, appHref, onDone }: { object: string; recordId: string; appHref: string; onDone: () => void }) {
  const router = useRouter();
  const [kind, setKind] = useState<LogInput['kind']>('call');
  const [v, setV] = useState({ subject: '', notes: '', dueDate: tomorrow(), startAt: '', minutes: 30, outcome: 'Answered', nextAt: '' });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      setError(null);
      const r = await logActivity(object, recordId, appHref, { kind, ...v });
      if (!r.ok) return setError(r.error);
      setV({ subject: '', notes: '', dueDate: tomorrow(), startAt: '', minutes: 30, outcome: 'Answered', nextAt: '' });
      onDone();
      router.refresh();
    });
  };
  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border border-line bg-gray-50/60 p-3">
      <div className="flex gap-1" role="group" aria-label="What to log">
        {KINDS.map((k) => (
          <button
            key={k.key}
            type="button"
            aria-pressed={kind === k.key}
            onClick={() => setKind(k.key)}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs ${kind === k.key ? 'bg-white font-medium shadow-sm ring-1 ring-line' : 'text-gray-600 hover:bg-white'}`}
          >
            <k.icon className="h-3.5 w-3.5" /> {k.label}
          </button>
        ))}
      </div>
      <input
        className="field-input"
        value={v.subject}
        onChange={(e) => setV({ ...v, subject: e.target.value })}
        placeholder={kind === 'call' ? 'What was discussed? e.g. Shared price list' : kind === 'meeting' ? 'e.g. Product demo at site' : 'e.g. Send revised quotation'}
        aria-label="Subject"
        maxLength={255}
      />
      {kind === 'call' && (
        <>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Call outcome">
            {OUTCOMES.map((o) => (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={v.outcome === o}
                onClick={() => setV({ ...v, outcome: o })}
                className={`rounded-full border px-2 py-0.5 text-xs ${v.outcome === o ? 'border-slate-900 bg-slate-900 text-white' : 'border-line bg-white text-gray-700 hover:bg-gray-50'}`}
              >
                {o}
              </button>
            ))}
          </div>
          <label className="flex flex-wrap items-center gap-2 text-xs">
            {v.outcome === 'Answered' ? 'Next follow-up' : 'Call back at'}
            <input type="datetime-local" className="field-input !w-auto" value={v.nextAt} onChange={(e) => setV({ ...v, nextAt: e.target.value })} />
            <span className="text-muted">(optional, adds a reminder)</span>
          </label>
        </>
      )}
      {kind === 'followup' && (
        <label className="flex items-center gap-2 text-xs">
          Due
          <input type="date" className="field-input !w-auto" value={v.dueDate} onChange={(e) => setV({ ...v, dueDate: e.target.value })} required />
        </label>
      )}
      {kind === 'meeting' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-2">
            Starts
            <input type="datetime-local" className="field-input !w-auto" value={v.startAt} onChange={(e) => setV({ ...v, startAt: e.target.value })} required />
          </label>
          <label className="flex items-center gap-2">
            for
            <select className="field-input !w-auto" value={v.minutes} onChange={(e) => setV({ ...v, minutes: Number(e.target.value) })}>
              {[15, 30, 45, 60, 90, 120].map((m) => (
                <option key={m} value={m}>
                  {m < 60 ? `${m} min` : `${m / 60} hr${m > 60 ? 's' : ''}`}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <textarea className="field-input" rows={2} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} placeholder="Notes (optional)" aria-label="Notes" />
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary !py-1" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="btn-primary !py-1" disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}

export function ActivityTimeline({ items, object, recordId, appHref, canLog }: { items: TimelineItem[]; object: string; recordId: string; appHref: string; canLog: boolean }) {
  const [logging, setLogging] = useState(false);
  return (
    <div className="space-y-3">
      {canLog &&
        (logging ? (
          <LogForm object={object} recordId={recordId} appHref={appHref} onDone={() => setLogging(false)} />
        ) : (
          <button type="button" className="btn-secondary w-full justify-center !py-1.5" onClick={() => setLogging(true)}>
            <Plus className="h-4 w-4" /> Log a call, follow-up or meeting
          </button>
        ))}
      {items.length === 0 ? (
        <p className="text-sm text-muted">No calls, follow-ups, meetings or messages yet.</p>
      ) : (
        <ol className="relative space-y-3 border-l border-line pl-4">
          {items.map((i) => {
            const Icon = ICONS[i.kind];
            const tone = i.state === 'overdue' ? 'bg-red-50 text-red-600' : i.state === 'open' ? 'bg-amber-50 text-amber-700' : 'bg-el-tint text-el-dark';
            const when = i.kind === 'followup' && i.state !== 'done' ? `Due ${formatDateIN(i.at.slice(0, 10))}` : formatDateTimeIN(i.at);
            return (
              <li key={i.id} className="relative">
                <span className={`absolute -left-[1.6rem] top-0.5 grid h-6 w-6 place-items-center rounded-full ring-4 ring-white ${tone}`}>
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                </span>
                <div className="min-w-0">
                  {i.href ? (
                    <Link href={i.href} className="text-sm font-medium hover:underline">
                      {i.title}
                    </Link>
                  ) : (
                    <p className="text-sm font-medium">{i.title}</p>
                  )}
                  <p className="text-xs text-muted">
                    <span className={i.state === 'overdue' ? 'font-medium text-red-600' : ''}>{i.state === 'overdue' ? `Overdue · ${when}` : when}</span>
                    {i.who ? ` · ${i.who}` : ''}
                    {i.detail ? ` · ${i.detail}` : ''}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
