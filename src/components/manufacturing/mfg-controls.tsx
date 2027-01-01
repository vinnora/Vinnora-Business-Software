'use client';

/**
 * Manufacturing controls: a small dropdown form for actions that need a few values (produce,
 * record a quantity, pause with a reason, report a breakdown, scrap, quality alert or check, merge),
 * the step checklist and running timer of an operation, and the drag-and-drop planning chart.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { Check } from 'lucide-react';
import type { ActionResult } from '@/lib/sales/actions';
import { Popover } from '@/components/ui/popover';
import { useOnce } from '@/components/ui/use-once';

export interface FormField {
  name: string;
  label: string;
  type?: 'number' | 'text' | 'textarea' | 'select' | 'check' | 'date';
  options?: { value: string; label: string }[];
  defaultValue?: string;
  placeholder?: string;
  hint?: string;
  required?: boolean;
}

/** Field names with a dot make nested values (consume.<line> → { consume: { line } }); numbers are sent as numbers, blanks left out. */
function shape(fields: FormField[], values: Record<string, string>) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const raw = values[f.name] ?? '';
    if (raw === '' && (f.type === 'number' || f.type === 'check')) continue;
    const v = f.type === 'number' ? Number(raw) : raw;
    const [a, b] = f.name.split('.');
    if (b) out[a] = { ...((out[a] as Record<string, unknown>) ?? {}), [b]: v };
    else out[a] = v;
  }
  return out;
}

export function MiniForm({
  action,
  fields,
  label,
  submit,
  busy,
  title,
  primary,
  big,
  danger,
  keyed,
}: {
  action: (input: never, requestKey?: string) => Promise<ActionResult>;
  fields: FormField[];
  label: string;
  submit: string;
  busy: string;
  title?: string;
  primary?: boolean;
  big?: boolean;
  danger?: boolean;
  /** The action takes a request key after its input, so sending the form again never does the work twice. */
  keyed?: boolean;
}) {
  const once = useOnce();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const initial = () => Object.fromEntries(fields.map((f) => [f.name, f.defaultValue ?? (f.type === 'select' ? (f.options?.[0]?.value ?? '') : '')]));
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const cls = `${primary ? 'btn-primary' : 'btn-secondary'} ${big ? 'min-h-14 px-5 text-base' : ''} ${danger ? 'text-red-700' : ''}`;
  return (
    <span className="relative inline-flex flex-col">
      <button ref={btn} type="button" className={cls} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog" title={title}>
        {label}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label={label} className="w-80 max-w-[92vw]">
        <form
          className="space-y-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await (keyed ? once((key) => (action as (i: unknown, key: string) => Promise<ActionResult>)(shape(fields, values), key)) : (action as (i: unknown) => Promise<ActionResult>)(shape(fields, values)));
              setMsg(r.ok ? { ok: true, text: r.message ?? 'Done' } : { ok: false, text: r.error });
              if (r.ok) {
                // Start fresh next time instead of showing the values just sent.
                setValues(initial());
                setOpen(false);
                if (r.href) router.push(r.href);
                else router.refresh();
              }
            });
          }}
        >
          {fields.map((f) => (
            <label key={f.name} className="block text-sm">
              <span className="block text-xs text-muted">{f.label}</span>
              {f.type === 'check' ? (
                <span className="flex items-center gap-2">
                  <input type="checkbox" checked={values[f.name] === 'yes'} onChange={(e) => setValues({ ...values, [f.name]: e.target.checked ? 'yes' : '' })} />
                  {f.hint && <span className="text-xs text-muted">{f.hint}</span>}
                </span>
              ) : f.type === 'select' ? (
                <select className="field-input w-full" value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}>
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea className="field-input w-full" rows={3} required={f.required} placeholder={f.placeholder} value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
              ) : (
                <input
                  className="field-input w-full"
                  type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                  step="any"
                  min={f.type === 'number' ? 0 : undefined}
                  required={f.required}
                  placeholder={f.placeholder}
                  value={values[f.name]}
                  onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
                />
              )}
              {f.hint && <span className="block text-xs text-muted">{f.hint}</span>}
            </label>
          ))}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={pending}>
              {pending ? busy : submit}
            </button>
          </div>
        </form>
      </Popover>
      {msg && (
        <span role="status" className={`mt-1 block max-w-80 text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {msg.text}
        </span>
      )}
    </span>
  );
}

/** A big button for the shop floor that runs an action straight away. */
export function BigButton({ action, label, busy, tone = 'secondary' }: { action: () => Promise<ActionResult>; label: string; busy: string; tone?: 'primary' | 'secondary' | 'danger' }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        disabled={pending}
        className={`${tone === 'primary' ? 'btn-primary' : 'btn-secondary'} min-h-14 px-6 text-base ${tone === 'danger' ? 'text-red-700' : ''}`}
        onClick={() =>
          start(async () => {
            const r = await action();
            setMsg(r.ok ? { ok: true, text: r.message ?? 'Done' } : { ok: false, text: r.error });
            if (r.ok) router.refresh();
          })
        }
      >
        {pending ? busy : label}
      </button>
      {msg && (
        <span role="status" className={`mt-1 block max-w-72 text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {msg.text}
        </span>
      )}
    </span>
  );
}

/** The steps of an operation; ticking one marks it and every step before it done. */
export function StepList({ steps, done, action, editable }: { steps: string[]; done: number; action: (n: number) => Promise<ActionResult>; editable: boolean }) {
  const router = useRouter();
  const [n, setN] = useState(done);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  return (
    <>
      {error && (
        <p role="alert" className="mb-2 text-sm text-red-700">
          {error}
        </p>
      )}
    <ol className="space-y-1.5">
      {steps.map((s, i) => {
        const on = i < n;
        return (
          <li key={i}>
            <button
              type="button"
              disabled={!editable || pending}
              onClick={() =>
                start(async () => {
                  const prev = n;
                  const next = on ? i : i + 1;
                  setError('');
                  setN(next);
                  const r = await action(next);
                  if (r.ok) router.refresh();
                  else {
                    // Put the ticks back as they were and say why.
                    setN(prev);
                    setError(r.error);
                  }
                })
              }
              className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left ${on ? 'border-emerald-300 bg-emerald-50' : 'border-line bg-white hover:bg-gray-50'}`}
            >
              <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${on ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-gray-300'}`}>{on ? <Check className="h-4 w-4" /> : <span className="text-xs text-muted">{i + 1}</span>}</span>
              <span className={on ? 'text-muted line-through' : ''}>{s}</span>
            </button>
          </li>
        );
      })}
    </ol>
    </>
  );
}

/** Time running since an instant, plus minutes already logged. */
export function Timer({ since, baseMinutes = 0 }: { since: string | null; baseMinutes?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  const secs = Math.max(0, Math.floor(baseMinutes * 60 + (since ? (now - Date.parse(since)) / 1000 : 0)));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return (
    <span className="font-mono text-3xl tabular-nums" aria-live="off">
      {String(h).padStart(2, '0')}:{String(m).padStart(2, '0')}:{String(s).padStart(2, '0')}
    </span>
  );
}

export interface GanttBar {
  id: string;
  kind: 'op' | 'wo';
  start: number;
  span: number;
  label: string;
  title: string;
  status: string;
  late?: boolean;
  href: string;
  movable: boolean;
}
export interface GanttRow {
  key: string;
  label: string;
  href?: string;
  sub?: string;
  load?: number[];
  bars: GanttBar[];
}

const STATUS_COLOUR: Record<string, string> = {
  Waiting: 'bg-gray-200 text-gray-800',
  Ready: 'bg-blue-200 text-blue-900',
  'In Progress': 'bg-amber-200 text-amber-900',
  Paused: 'bg-orange-200 text-orange-900',
  Confirmed: 'bg-blue-200 text-blue-900',
  Done: 'bg-emerald-200 text-emerald-900',
};

/** Days across, rows down; bars are dragged to another day to reschedule. */
export function Gantt({ days, rows, action, today }: { days: { day: string; label: string; off: boolean }[]; rows: GanttRow[]; action: (kind: 'op' | 'wo', id: string, day: string) => Promise<ActionResult>; today: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const col = `14rem repeat(${days.length}, minmax(2.75rem, 1fr))`;
  const drop = (day: string, data: string) => {
    const [kind, id] = data.split(':');
    if ((kind !== 'op' && kind !== 'wo') || !id) return;
    start(async () => {
      const r = await action(kind, id, day);
      setMsg(r.ok ? { ok: true, text: `Moved to ${day}: ${r.message ?? ''}` } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  };
  return (
    <div className={pending ? 'opacity-60' : ''}>
      {msg && (
        <p role="status" className={`px-4 py-2 text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {msg.text}
        </p>
      )}
      <div className="overflow-x-auto">
        <div className="min-w-max text-xs">
          <div className="grid border-b border-line bg-gray-50" style={{ gridTemplateColumns: col }}>
            <div className="px-3 py-2 font-medium text-muted">Drag a bar to another day</div>
            {days.map((d) => (
              <div key={d.day} className={`border-l border-line px-1 py-2 text-center ${d.day === today ? 'font-semibold text-el' : d.off ? 'text-gray-400' : 'text-muted'}`}>
                {d.label}
              </div>
            ))}
          </div>
          {rows.map((r) => (
            <div key={r.key} className="relative grid border-b border-line/70" style={{ gridTemplateColumns: col, gridAutoRows: 'minmax(1.9rem, auto)' }}>
              <div className="row-span-full px-3 py-1.5" style={{ gridRow: `1 / span ${Math.max(1, r.bars.length)}` }}>
                {r.href ? (
                  <Link className="font-medium text-el hover:underline" href={r.href}>
                    {r.label}
                  </Link>
                ) : (
                  <span className="font-medium">{r.label}</span>
                )}
                {r.sub && <div className="text-muted">{r.sub}</div>}
              </div>
              {days.map((d, i) => (
                <div
                  key={d.day}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOver(`${r.key}|${d.day}`);
                  }}
                  onDragLeave={() => setOver(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setOver(null);
                    drop(d.day, e.dataTransfer.getData('text/plain'));
                  }}
                  className={`border-l border-line/60 ${d.off ? 'bg-gray-50' : ''} ${over === `${r.key}|${d.day}` ? 'bg-blue-50' : ''}`}
                  style={{ gridColumn: i + 2, gridRow: `1 / span ${Math.max(1, r.bars.length)}` }}
                  title={r.load?.[i] !== undefined ? `${r.load[i]}% loaded` : undefined}
                >
                  {r.load?.[i] !== undefined && r.load[i] > 0 && <div className={`h-1 ${r.load[i] > 100 ? 'bg-red-400' : r.load[i] > 85 ? 'bg-amber-400' : 'bg-emerald-400'}`} style={{ width: `${Math.min(100, r.load[i])}%` }} />}
                </div>
              ))}
              {r.bars.map((b, j) => (
                <Link
                  key={b.id}
                  href={b.href}
                  draggable={b.movable}
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', `${b.kind}:${b.id}`)}
                  title={b.title}
                  className={`relative z-10 m-0.5 truncate rounded px-1.5 py-1 ${STATUS_COLOUR[b.status] ?? 'bg-gray-200'} ${b.late ? 'ring-2 ring-red-400' : ''} ${b.movable ? 'cursor-grab' : ''}`}
                  style={{ gridColumn: `${b.start + 2} / span ${Math.max(1, b.span)}`, gridRow: j + 1 }}
                >
                  {b.label}
                </Link>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
