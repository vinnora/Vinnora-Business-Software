'use client';

/** Public booking and rating pieces: the slot picker (in the visitor's time zone) and the rating form. */
import { useRouter } from 'next/navigation';
import { useMemo, useState, useSyncExternalStore, useTransition } from 'react';
import { bookSlot, moveMyBooking, submitRating } from '@/lib/service/public-actions';

const noop = () => () => {};
const ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];

export function SlotPicker({
  orgId,
  slug,
  token,
  slots,
  typeTz,
  questions,
  allowGuests,
  maxParty,
  colour,
}: {
  orgId: string;
  slug: string;
  /** When set, picking a slot moves this booking instead of making one. */
  token?: string;
  slots: { start: string; end: string }[];
  typeTz: string;
  questions: { text: string; required: boolean }[];
  allowGuests: boolean;
  maxParty: number;
  colour?: string;
}) {
  const router = useRouter();
  const browserTz = useSyncExternalStore(noop, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => typeTz);
  const [tzPick, setTz] = useState<string | null>(null);
  const tz = tzPick ?? browserTz;
  const [chosen, setChosen] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({ party: '1' });
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const days = useMemo(() => {
    const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    const m = new Map<string, { start: string; end: string }[]>();
    for (const s of slots) {
      const d = dayOf.format(new Date(s.start));
      m.set(d, [...(m.get(d) ?? []), s]);
    }
    return [...m.entries()];
  }, [slots, tz]);
  const [day, setDay] = useState<string | null>(null);
  const current = days.find(([d]) => d === day) ?? days[0];
  const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
  const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const set = (k: string, v: string) => setForm({ ...form, [k]: v });
  const zones = ZONES.includes(tz) ? ZONES : [tz, ...ZONES];
  const accent = colour ? { background: colour, borderColor: colour } : undefined;

  const submit = () =>
    start(async () => {
      setError('');
      if (!chosen) return;
      const r = token
        ? await moveMyBooking(token, chosen)
        : await bookSlot(orgId, slug, { start: chosen, name: form.name, email: form.email, mobile: form.mobile, guests: form.guests, party: Number(form.party) || 1, timezone: tz, answers: Object.fromEntries(questions.map((_q, i) => [String(i), form[`q${i}`] ?? ''])) });
      if (!r.ok) return setError(r.error);
      if (r.href) router.push(r.href);
      else router.refresh();
    });

  if (!slots.length) return <p className="text-sm text-muted">No free times in the coming days. Please check back later or contact us.</p>;
  return (
    <div className="space-y-4">
      <label className="flex flex-wrap items-center gap-2 text-xs text-muted">
        Times shown in
        <select className="field-input !py-1 text-xs" value={tz} onChange={(e) => setTz(e.target.value)}>
          {zones.map((z) => (
            <option key={z}>{z}</option>
          ))}
        </select>
      </label>
      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Days">
        {days.map(([d, list]) => (
          <button key={d} type="button" role="tab" aria-selected={current?.[0] === d} onClick={() => (setDay(d), setChosen(null))} className={`shrink-0 rounded-lg border px-3 py-2 text-sm ${current?.[0] === d ? 'border-el bg-el text-white' : 'border-line bg-white hover:border-el'}`} style={current?.[0] === d ? accent : undefined}>
            {dayLabel(d)}
            <span className="block text-[11px] opacity-80">{list.length} free</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {current?.[1].map((s) => (
          <button key={s.start} type="button" aria-pressed={chosen === s.start} onClick={() => setChosen(s.start)} className={`rounded-md border px-2 py-2 text-sm tabular-nums ${chosen === s.start ? 'border-el bg-el text-white' : 'border-line bg-white hover:border-el'}`} style={chosen === s.start ? accent : undefined}>
            {time(s.start)}
          </button>
        ))}
      </div>
      {chosen && (
        <form
          className="space-y-3 rounded-lg border border-line bg-white p-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <p className="text-sm font-medium">
            {dayLabel(current![0])}, {time(chosen)}
          </p>
          {!token && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm">
                  Your name *
                  <input className="field-input mt-1 w-full" required value={form.name ?? ''} onChange={(e) => set('name', e.target.value)} autoComplete="name" />
                </label>
                <label className="text-sm">
                  Email *
                  <input className="field-input mt-1 w-full" type="email" required value={form.email ?? ''} onChange={(e) => set('email', e.target.value)} autoComplete="email" />
                </label>
                <label className="text-sm">
                  Mobile
                  <input className="field-input mt-1 w-full" type="tel" value={form.mobile ?? ''} onChange={(e) => set('mobile', e.target.value)} autoComplete="tel" />
                </label>
                {maxParty > 1 && (
                  <label className="text-sm">
                    How many people
                    <input className="field-input mt-1 w-full" type="number" min={1} max={maxParty} value={form.party} onChange={(e) => set('party', e.target.value)} />
                  </label>
                )}
              </div>
              {questions.map((q, i) => (
                <label key={i} className="block text-sm">
                  {q.text}
                  {q.required && ' *'}
                  <textarea className="field-input mt-1 w-full" rows={2} required={q.required} value={form[`q${i}`] ?? ''} onChange={(e) => set(`q${i}`, e.target.value)} />
                </label>
              ))}
              {allowGuests && (
                <label className="block text-sm">
                  Guests’ emails (comma separated)
                  <input className="field-input mt-1 w-full" value={form.guests ?? ''} onChange={(e) => set('guests', e.target.value)} />
                </label>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <button type="submit" className="btn-primary" disabled={pending} style={accent}>
            {pending ? 'Booking…' : token ? 'Move my appointment here' : 'Confirm booking'}
          </button>
        </form>
      )}
    </div>
  );
}

export function RatingForm({ token, options, current }: { token: string; options: string[]; current: string }) {
  const [rating, setRating] = useState(current);
  const [comment, setComment] = useState('');
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  if (done) return <p className="text-sm text-emerald-700">{done}</p>;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await submitRating(token, { rating, comment });
          if (r.ok) setDone(r.message);
          else setError(r.error);
        });
      }}
    >
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Rating">
        {options.map((o) => (
          <button key={o} type="button" role="radio" aria-checked={rating === o} onClick={() => setRating(o)} className={`rounded-lg border px-3 py-2 text-sm ${rating === o ? 'border-el bg-el text-white' : 'border-line bg-white hover:border-el'}`}>
            {o.replace(/^\d - /, '')}
          </button>
        ))}
      </div>
      <label className="block text-sm">
        Anything to add? (optional)
        <textarea className="field-input mt-1 w-full" rows={3} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <button type="submit" className="btn-primary" disabled={pending || !rating}>
        {pending ? 'Sending…' : 'Send'}
      </button>
    </form>
  );
}
