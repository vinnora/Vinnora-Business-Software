'use client';

/**
 * Marketing controls: the drag-and-drop email designer, the recipient filter editor, the SMS box
 * with its character and part counter, the WhatsApp composer (emojis, pictures, documents, video,
 * location, templates), messaging website visitors, reply boxes, the survey question editor, and
 * the auto-refresh of live pages.
 */
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, Copy, GripVertical, Trash2 } from 'lucide-react';
import type { ActionResult } from '@/lib/sales/actions';
import { Popover } from '@/components/ui/popover';
import { BLOCK_TYPES, renderEmail, smsParts, THEMES, type Block } from '@/lib/marketing/email-design';

function useAction() {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const go = (fn: () => Promise<ActionResult>, after?: () => void) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      setMsg({ ok: true, text: r.message ?? 'Done' });
      after?.();
      if (r.href) router.push(r.href);
      else router.refresh();
    });
  return { msg, pending, go };
}

const Msg = ({ msg }: { msg: { ok: boolean; text: string } | null }) =>
  msg ? (
    <p role="status" className={`text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {msg.text}
    </p>
  ) : null;

/* ------------------------------------------------------------------ */
/* Email designer                                                      */
/* ------------------------------------------------------------------ */

const ALIGN = ['left', 'center', 'right'] as const;

function BlockFields({ b, set }: { b: Block; set: (b: Block) => void }) {
  const input = 'field-input w-full';
  const field = (label: string, key: string, o: { area?: boolean; placeholder?: string } = {}) => {
    const v = String((b as Record<string, unknown>)[key] ?? '');
    return (
      <label className="block text-xs">
        <span className="text-muted">{label}</span>
        {o.area ? (
          <textarea className={input} rows={4} value={v} onChange={(e) => set({ ...b, [key]: e.target.value } as Block)} />
        ) : (
          <input className={input} value={v} placeholder={o.placeholder} onChange={(e) => set({ ...b, [key]: e.target.value } as Block)} />
        )}
      </label>
    );
  };
  const align = 'align' in b && (
    <label className="block text-xs">
      <span className="text-muted">Align</span>
      <select className={input} value={b.align ?? 'left'} onChange={(e) => set({ ...b, align: e.target.value as (typeof ALIGN)[number] } as Block)}>
        {ALIGN.map((a) => (
          <option key={a}>{a}</option>
        ))}
      </select>
    </label>
  );
  switch (b.type) {
    case 'heading':
      return (
        <>
          {field('Heading', 'text')}
          <label className="block text-xs">
            <span className="text-muted">Size</span>
            <select className={input} value={b.size ?? 'lg'} onChange={(e) => set({ ...b, size: e.target.value as 'xl' | 'lg' | 'md' })}>
              <option value="xl">Large</option>
              <option value="lg">Medium</option>
              <option value="md">Small</option>
            </select>
          </label>
          {align}
        </>
      );
    case 'text':
      return (
        <>
          {field('Text (**bold**, [link](https://…), {{first_name}})', 'text', { area: true })}
          {align}
        </>
      );
    case 'image':
      return (
        <>
          {field('Picture link (https://)', 'src', { placeholder: 'https://' })}
          {field('Describe it (for screen readers)', 'alt')}
          {field('Opens (optional link)', 'href', { placeholder: 'https://' })}
        </>
      );
    case 'button':
      return (
        <>
          {field('Button text', 'label')}
          {field('Link', 'href', { placeholder: 'https://' })}
          {align}
        </>
      );
    case 'columns':
      return (
        <>
          {field('Left text', 'left', { area: true })}
          {field('Left picture (https://)', 'leftImage')}
          {field('Right text', 'right', { area: true })}
          {field('Right picture (https://)', 'rightImage')}
        </>
      );
    case 'offer':
      return (
        <>
          {field('Title', 'title')}
          {field('Price', 'price')}
          {field('Picture (https://)', 'image')}
          {field('Button text', 'cta')}
          {field('Link', 'href', { placeholder: 'https://' })}
        </>
      );
    case 'quote':
      return (
        <>
          {field('Quote', 'text', { area: true })}
          {field('Who said it', 'author')}
        </>
      );
    case 'social':
      return (
        <>
          {(['facebook', 'instagram', 'linkedin', 'youtube', 'x', 'whatsapp'] as const).map((k) => (
            <span key={k}>{field(k === 'x' ? 'X' : k[0].toUpperCase() + k.slice(1), k, { placeholder: 'https://' })}</span>
          ))}
        </>
      );
    case 'spacer':
      return (
        <label className="block text-xs">
          <span className="text-muted">Height (px)</span>
          <input type="number" min={4} max={120} className={input} value={b.height ?? 24} onChange={(e) => set({ ...b, height: Number(e.target.value) })} />
        </label>
      );
    default:
      return <p className="text-xs text-muted">A line across the email.</p>;
  }
}

const summary = (b: Block) => {
  const t = 'text' in b ? b.text : 'label' in b ? b.label : 'title' in b ? b.title : b.type === 'image' ? b.src : b.type === 'columns' ? b.left : '';
  return String(t || '').slice(0, 60);
};

export function EmailDesigner(p: {
  id: string;
  name: string;
  initial: { blocks: Block[]; theme: string; subject: string; previewText: string };
  footer: string;
  readOnly: boolean;
  save: (id: string, input: { blocks: unknown; theme: string; subject: string; previewText: string }) => Promise<ActionResult>;
  test: (object: string, id: string, to: string) => Promise<ActionResult>;
  defaultTestTo: string;
}) {
  const [blocks, setBlocks] = useState<Block[]>(p.initial.blocks);
  const [theme, setTheme] = useState(p.initial.theme || 'Clean');
  const [subject, setSubject] = useState(p.initial.subject);
  const [preview, setPreview] = useState(p.initial.previewText);
  const [sel, setSel] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ from?: number; type?: string } | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [mobile, setMobile] = useState(false);
  const [testTo, setTestTo] = useState(p.defaultTestTo);
  const [dirty, setDirty] = useState(false);
  const a = useAction();
  const html = useMemo(() => renderEmail(blocks, theme, { subject, preview, footer: p.footer, unsubscribeUrl: '#', viewUrl: '#' }), [blocks, theme, subject, preview, p.footer]);
  const change = (next: Block[]) => {
    setBlocks(next);
    setDirty(true);
  };

  function dropAt(i: number) {
    if (!drag) return;
    const next = [...blocks];
    if (drag.type) {
      const t = BLOCK_TYPES.find((x) => x.type === drag.type);
      if (t) next.splice(i, 0, t.make());
      setSel(i);
    } else if (drag.from !== undefined) {
      const [b] = next.splice(drag.from, 1);
      next.splice(drag.from < i ? i - 1 : i, 0, b);
      setSel(drag.from < i ? i - 1 : i);
    }
    change(next);
    setDrag(null);
    setOver(null);
  }
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= blocks.length) return;
    const next = [...blocks];
    [next[i], next[j]] = [next[j], next[i]];
    change(next);
    setSel(j);
  };
  const applyTheme = (name: string) => {
    setTheme(name);
    setDirty(true);
    if (!blocks.length) setBlocks(THEMES.find((t) => t.name === name)?.blocks ?? []);
  };
  const drop = (i: number) =>
    p.readOnly ? null : (
      <div
        key={`drop-${i}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(i);
        }}
        onDragLeave={() => setOver(null)}
        onDrop={(e) => {
          e.preventDefault();
          dropAt(i);
        }}
        className={`rounded transition-all ${drag ? 'h-6' : 'h-1'} ${over === i ? 'bg-el/30' : drag ? 'bg-gray-100' : ''}`}
      />
    );

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_1fr_minmax(0,1.2fr)]">
      {/* Blocks to drag in, themes */}
      <aside className="space-y-4">
        <div className="card p-3">
          <h3 className="text-sm font-semibold">Building blocks</h3>
          <p className="text-xs text-muted">Drag into the email, or click to add at the end.</p>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {BLOCK_TYPES.map((t) => (
              <button
                key={t.type}
                type="button"
                draggable={!p.readOnly}
                disabled={p.readOnly}
                onDragStart={() => setDrag({ type: t.type })}
                onDragEnd={() => setDrag(null)}
                onClick={() => {
                  change([...blocks, t.make()]);
                  setSel(blocks.length);
                }}
                className="cursor-grab rounded border border-line bg-white px-2 py-1.5 text-left text-xs hover:border-el disabled:cursor-not-allowed"
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="card p-3">
          <h3 className="text-sm font-semibold">Theme</h3>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {THEMES.map((t) => (
              <button key={t.name} type="button" disabled={p.readOnly} onClick={() => applyTheme(t.name)} className={`rounded border px-2 py-1.5 text-left text-xs ${theme === t.name ? 'border-el ring-1 ring-el' : 'border-line'}`}>
                <span className="mb-1 flex gap-0.5">
                  {[t.page, t.card, t.accent].map((c) => (
                    <span key={c} className="h-3 w-3 rounded-sm border border-black/10" style={{ background: c }} />
                  ))}
                </span>
                {t.name}
              </button>
            ))}
          </div>
          {blocks.length > 0 && !p.readOnly && (
            <button type="button" className="mt-2 text-xs text-el underline" onClick={() => change(THEMES.find((t) => t.name === theme)?.blocks ?? [])}>
              Start again from this theme’s layout
            </button>
          )}
        </div>
      </aside>

      {/* The email's blocks, in order */}
      <div className="space-y-3">
        <div className="card space-y-2 p-3">
          <label className="block text-xs">
            <span className="text-muted">Subject</span>
            <input className="field-input w-full" value={subject} disabled={p.readOnly} onChange={(e) => (setSubject(e.target.value), setDirty(true))} />
          </label>
          <label className="block text-xs">
            <span className="text-muted">Preview text (shown after the subject in the inbox)</span>
            <input className="field-input w-full" value={preview} disabled={p.readOnly} maxLength={255} onChange={(e) => (setPreview(e.target.value), setDirty(true))} />
          </label>
        </div>
        <div className="card p-3">
          {drop(0)}
          {blocks.map((b, i) => (
            <div key={i}>
              <div
                draggable={!p.readOnly}
                onDragStart={() => setDrag({ from: i })}
                onDragEnd={() => setDrag(null)}
                onClick={() => setSel(sel === i ? null : i)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                  e.preventDefault();
                  setSel(sel === i ? null : i);
                }}
                role="button"
                tabIndex={0}
                aria-pressed={sel === i}
                aria-label={`${BLOCK_TYPES.find((t) => t.type === b.type)?.label ?? 'Block'} ${i + 1}: ${sel === i ? 'close settings' : 'edit'}`}
                className={`flex cursor-pointer items-center gap-2 rounded border px-2 py-1.5 text-sm ${sel === i ? 'border-el bg-el/5' : 'border-line bg-white'}`}
              >
                <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted" aria-hidden />
                <span className="w-24 shrink-0 text-xs font-medium">{BLOCK_TYPES.find((t) => t.type === b.type)?.label}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted">{summary(b)}</span>
                {!p.readOnly && (
                  <span className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                    <button type="button" aria-label="Up" onClick={() => move(i, -1)}>
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" aria-label="Down" onClick={() => move(i, 1)}>
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" aria-label="Copy" onClick={() => change([...blocks.slice(0, i + 1), structuredClone(b), ...blocks.slice(i + 1)])}>
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete"
                      onClick={() => {
                        change(blocks.filter((_, k) => k !== i));
                        setSel(null);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-700" />
                    </button>
                  </span>
                )}
              </div>
              {sel === i && !p.readOnly && (
                <div className="space-y-2 border-x border-b border-el/40 bg-gray-50 p-2">
                  <BlockFields b={b} set={(nb) => change(blocks.map((x, k) => (k === i ? nb : x)))} />
                </div>
              )}
              {drop(i + 1)}
            </div>
          ))}
          {!blocks.length && <p className="py-6 text-center text-sm text-muted">Drag blocks here, or pick a theme to start from.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!p.readOnly && (
            <button type="button" className="btn-primary" disabled={a.pending} onClick={() => a.go(() => p.save(p.id, { blocks, theme, subject, previewText: preview }), () => setDirty(false))}>
              {a.pending ? 'Saving…' : dirty ? 'Save design' : 'Saved'}
            </button>
          )}
          <input className="field-input w-56" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="test@example.com" aria-label="Send a test to" />
          <button type="button" className="btn-secondary" disabled={a.pending || dirty} title={dirty ? 'Save first' : undefined} onClick={() => a.go(() => p.test('EmailCampaign', p.id, testTo))}>
            Send test
          </button>
          <Msg msg={a.msg} />
        </div>
      </div>

      {/* Preview */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Preview</h3>
          <div className="flex gap-1 text-xs">
            <button type="button" className={`rounded px-2 py-1 ${!mobile ? 'bg-el text-white' : 'border border-line'}`} onClick={() => setMobile(false)}>
              Desktop
            </button>
            <button type="button" className={`rounded px-2 py-1 ${mobile ? 'bg-el text-white' : 'border border-line'}`} onClick={() => setMobile(true)}>
              Phone
            </button>
          </div>
        </div>
        <div className="flex justify-center rounded-lg border border-line bg-gray-100 p-2">
          <iframe title="Email preview" sandbox="" srcDoc={html} className="h-[70vh] rounded bg-white" style={{ width: mobile ? 375 : '100%' }} />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Recipient filter editor                                             */
/* ------------------------------------------------------------------ */

export interface EditorField {
  path: string;
  label: string;
  type: string;
  options?: string[];
}
const OPS: [string, string][] = [
  ['equals', 'is'],
  ['notEquals', 'is not'],
  ['contains', 'contains'],
  ['notContains', 'does not contain'],
  ['startsWith', 'starts with'],
  ['greaterThan', 'is more than'],
  ['lessThan', 'is less than'],
  ['greaterOrEqual', 'is at least'],
  ['lessOrEqual', 'is at most'],
  ['isBlank', 'is blank'],
  ['isNotBlank', 'is not blank'],
  ['in', 'is one of (commas)'],
];
interface Cond {
  field: string;
  operator: string;
  value: string;
}

export function FilterEditor(p: {
  id: string | null;
  objects: { api: string; label: string; fields: EditorField[] }[];
  initial: { name: string; targetObject: string; matchMode: string; conditions: Cond[]; isFavorite: boolean };
  count: (input: { targetObject: string; matchMode: string; conditions: unknown }) => Promise<{ total?: number; email?: number; mobile?: number; sample?: string[]; error?: string }>;
  save: (id: string | null, input: { name: string; targetObject: string; matchMode: string; conditions: unknown; isFavorite: boolean }) => Promise<ActionResult>;
}) {
  const [name, setName] = useState(p.initial.name);
  const [target, setTarget] = useState(p.initial.targetObject || 'Contact');
  const [mode, setMode] = useState(p.initial.matchMode || 'All conditions');
  const [conds, setConds] = useState<Cond[]>(p.initial.conditions.length ? p.initial.conditions : [{ field: 'name', operator: 'isNotBlank', value: '' }]);
  const [fav, setFav] = useState(p.initial.isFavorite);
  const [counted, setCounted] = useState<{ sig: string; total?: number; email?: number; mobile?: number; sample?: string[]; error?: string } | null>(null);
  const [counting, startCount] = useTransition();
  const a = useAction();
  const fields = p.objects.find((o) => o.api === target)?.fields ?? [];
  const setCond = (i: number, c: Partial<Cond>) => setConds(conds.map((x, k) => (k === i ? { ...x, ...c } : x)));
  // A count is shown only for the conditions it was made for.
  const sig = JSON.stringify([target, mode, conds]);
  const count = counted?.sig === sig ? counted : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <label className="text-xs">
          <span className="block text-muted">People from</span>
          <select className="field-input" value={target} onChange={(e) => (setTarget(e.target.value), setConds([{ field: 'name', operator: 'isNotBlank', value: '' }]))}>
            {p.objects.map((o) => (
              <option key={o.api} value={o.api}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs">
          <span className="block text-muted">Match</span>
          <select className="field-input" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option>All conditions</option>
            <option>Any condition</option>
          </select>
        </label>
      </div>
      <div className="space-y-2">
        {conds.map((c, i) => {
          const f = fields.find((x) => x.path === c.field);
          const custom = !f;
          return (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select className="field-input w-64" aria-label={`Condition ${i + 1}: field`} value={custom ? '__path' : c.field} onChange={(e) => setCond(i, { field: e.target.value === '__path' ? '' : e.target.value, value: '' })}>
                {fields.map((x) => (
                  <option key={x.path} value={x.path}>
                    {x.label}
                  </option>
                ))}
                <option value="__path">Other path (link.link.field)…</option>
              </select>
              {custom && <input className="field-input w-56" aria-label={`Condition ${i + 1}: field path`} placeholder="customer.parentCustomer.city" value={c.field} onChange={(e) => setCond(i, { field: e.target.value.trim() })} />}
              <select className="field-input w-44" aria-label={`Condition ${i + 1}: test`} value={c.operator} onChange={(e) => setCond(i, { operator: e.target.value })}>
                {OPS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              {!['isBlank', 'isNotBlank'].includes(c.operator) &&
                (f?.options?.length && c.operator !== 'in' ? (
                  <select className="field-input w-48" aria-label={`Condition ${i + 1}: value`} value={c.value} onChange={(e) => setCond(i, { value: e.target.value })}>
                    <option value="">Choose…</option>
                    {f.options.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                ) : f?.type === 'checkbox' ? (
                  <select className="field-input w-32" aria-label={`Condition ${i + 1}: value`} value={c.value} onChange={(e) => setCond(i, { value: e.target.value })}>
                    <option value="true">ticked</option>
                    <option value="false">not ticked</option>
                  </select>
                ) : (
                  <input className="field-input w-48" aria-label={`Condition ${i + 1}: value`} type={f && ['date'].includes(f.type) ? 'date' : 'text'} value={c.value} onChange={(e) => setCond(i, { value: e.target.value })} />
                ))}
              <button type="button" aria-label="Remove condition" onClick={() => setConds(conds.filter((_, k) => k !== i))}>
                <Trash2 className="h-4 w-4 text-red-700" />
              </button>
            </div>
          );
        })}
        <button type="button" className="text-xs text-el underline" onClick={() => setConds([...conds, { field: fields[0]?.path ?? 'name', operator: 'equals', value: '' }])}>
          + Add condition
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary" disabled={counting} onClick={() => startCount(async () => setCounted({ sig, ...(await p.count({ targetObject: target, matchMode: mode, conditions: conds })) }))}>
          {counting ? 'Counting…' : 'Count people'}
        </button>
        {count && (count.error ? <span className="text-xs text-red-700">{count.error}</span> : <span className="text-sm">{count.total} match · {count.email} with an email · {count.mobile} with a mobile (opted-out and duplicates left out)</span>)}
      </div>
      {count?.sample?.length ? <p className="text-xs text-muted">For example: {count.sample.join(', ')}</p> : null}
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <input className="field-input w-64" aria-label="Filter name" placeholder="Name, e.g. Pune customers" value={name} onChange={(e) => setName(e.target.value)} />
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={fav} onChange={(e) => setFav(e.target.checked)} /> Favourite
        </label>
        <button type="button" className="btn-primary" disabled={a.pending} onClick={() => a.go(() => p.save(p.id, { name, targetObject: target, matchMode: mode, conditions: conds, isFavorite: fav }))}>
          {a.pending ? 'Saving…' : p.id ? 'Save filter' : 'Save as new filter'}
        </button>
        <Msg msg={a.msg} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* SMS                                                                 */
/* ------------------------------------------------------------------ */

export function SmsCounter({ text }: { text: string }) {
  const s = smsParts(text);
  return (
    <span className="text-xs text-muted">
      {s.length} characters · {s.parts} SMS {s.unicode ? '(Unicode: 70 per SMS, 67 when split)' : '(160 per SMS, 153 when split)'}
    </span>
  );
}

/** Send an SMS from a record, with the counter. */
export function SmsBox({ send, placeholder }: { send: (text: string) => Promise<ActionResult>; placeholder?: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const a = useAction();
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <span className="relative inline-flex flex-col">
      <button ref={btn} type="button" className="btn-secondary" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog">
        SMS
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label="Send an SMS" className="w-80 max-w-[92vw]">
        <div className="space-y-2 p-3">
          <textarea className="field-input w-full" rows={4} aria-label="SMS message" value={text} placeholder={placeholder ?? 'Hello {{first_name}}, …'} onChange={(e) => setText(e.target.value)} />
          <SmsCounter text={text} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" disabled={a.pending || !text.trim()} onClick={() => a.go(() => send(text), () => (setText(''), setOpen(false)))}>
              {a.pending ? 'Sending…' : 'Send'}
            </button>
          </div>
        </div>
      </Popover>
      <Msg msg={a.msg} />
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* WhatsApp composer                                                   */
/* ------------------------------------------------------------------ */

const EMOJIS = '😀 😃 😄 😁 😊 🙂 😉 😍 🤩 😎 🤔 😅 😂 🙏 👍 👌 👏 🙌 💪 🤝 ✅ ✔️ ❌ ⭐ 🌟 🔥 🎉 🎁 💰 📦 🚚 📞 📧 📅 ⏰ 📍 ❤️ 💙 🛒 🏷️ 🪔 🎊'.split(' ');

export function WhatsappComposer(p: { convoId: string; windowOpen: boolean; templates: { id: string; name: string }[]; send: (convoId: string, input: { text?: string; mediaUrl?: string; mediaKind?: string; templateId?: string; lat?: number; lng?: number }) => Promise<ActionResult> }) {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'text' | 'media' | 'location' | 'template'>(p.windowOpen ? 'text' : 'template');
  const [media, setMedia] = useState('');
  const [kind, setKind] = useState('image');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [tpl, setTpl] = useState(p.templates[0]?.id ?? '');
  const [emoji, setEmoji] = useState(false);
  const a = useAction();
  const submit = () =>
    a.go(
      () =>
        p.send(p.convoId, mode === 'template' ? { templateId: tpl } : mode === 'media' ? { text, mediaUrl: media, mediaKind: kind } : mode === 'location' ? { text, lat: Number(lat), lng: Number(lng) } : { text }),
      () => (setText(''), setMedia('')),
    );
  return (
    <div className="space-y-2 border-t border-line p-3">
      <div className="flex flex-wrap gap-1 text-xs">
        {(
          [
            ['text', 'Message'],
            ['media', 'Picture / video / document'],
            ['location', 'Location'],
            ['template', 'Template'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} type="button" disabled={k !== 'template' && !p.windowOpen} onClick={() => setMode(k)} className={`rounded px-2 py-1 disabled:opacity-40 ${mode === k ? 'bg-el text-white' : 'border border-line'}`}>
            {l}
          </button>
        ))}
      </div>
      {!p.windowOpen && <p className="text-xs text-amber-700">More than 24 hours since their last message: WhatsApp only allows an approved template until they reply.</p>}
      {mode === 'template' ? (
        <select className="field-input w-full" aria-label="Template" value={tpl} onChange={(e) => setTpl(e.target.value)}>
          {p.templates.length ? (
            p.templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))
          ) : (
            <option value="">No approved templates you may use</option>
          )}
        </select>
      ) : (
        <>
          {mode === 'media' && (
            <div className="flex gap-2">
              <select className="field-input w-32" aria-label="Kind of file" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="image">Picture</option>
                <option value="video">Video</option>
                <option value="document">Document (PDF)</option>
                <option value="audio">Audio</option>
              </select>
              <input className="field-input flex-1" aria-label="Link to the file" placeholder="https:// link to the file" value={media} onChange={(e) => setMedia(e.target.value)} />
            </div>
          )}
          {mode === 'location' && (
            <div className="flex gap-2">
              <input className="field-input w-32" aria-label="Latitude" placeholder="Latitude" value={lat} onChange={(e) => setLat(e.target.value)} />
              <input className="field-input w-32" aria-label="Longitude" placeholder="Longitude" value={lng} onChange={(e) => setLng(e.target.value)} />
            </div>
          )}
          <div className="relative">
            <textarea className="field-input w-full pr-10" rows={2} aria-label={mode === 'text' ? 'Message' : 'Caption or name'} placeholder={mode === 'text' ? 'Message' : 'Caption / name (optional)'} value={text} onChange={(e) => setText(e.target.value)} />
            <button type="button" className="absolute right-2 top-2 text-lg" aria-label="Emoji" onClick={() => setEmoji(!emoji)}>
              🙂
            </button>
            {emoji && (
              <div className="absolute bottom-full right-0 z-20 mb-1 grid w-72 grid-cols-9 gap-1 rounded-lg border border-line bg-white p-2 shadow-lg">
                {EMOJIS.map((e) => (
                  <button key={e} type="button" className="text-lg hover:bg-gray-100" onClick={() => setText((t) => t + e)}>
                    {e}
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
      <div className="flex items-center gap-2">
        <button type="button" className="btn-primary" disabled={a.pending} onClick={submit}>
          {a.pending ? 'Sending…' : 'Send'}
        </button>
        <Msg msg={a.msg} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Website visitors, reply boxes                                       */
/* ------------------------------------------------------------------ */

export function VisitorMessenger(p: { visitors: { vid: string; label: string; detail: string }[]; send: (vids: string[], text: string) => Promise<ActionResult> }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState('');
  const a = useAction();
  return (
    <div>
      <table className="w-full text-sm">
        <thead className="bg-gray-50">
          <tr>
            <th className="w-8 px-4 py-2">
              <input type="checkbox" aria-label="All" checked={picked.length === p.visitors.length && p.visitors.length > 0} onChange={(e) => setPicked(e.target.checked ? p.visitors.map((v) => v.vid) : [])} />
            </th>
            <th className="px-4 py-2 text-left text-xs font-medium text-muted">Visitor</th>
            <th className="px-4 py-2 text-left text-xs font-medium text-muted">Now on</th>
          </tr>
        </thead>
        <tbody>
          {p.visitors.map((v) => (
            <tr key={v.vid} className="border-t border-line">
              <td className="px-4 py-1.5">
                <input type="checkbox" checked={picked.includes(v.vid)} onChange={(e) => setPicked(e.target.checked ? [...picked, v.vid] : picked.filter((x) => x !== v.vid))} aria-label={`Pick ${v.label}`} />
              </td>
              <td className="px-4 py-1.5">{v.label}</td>
              <td className="px-4 py-1.5 text-xs text-muted">{v.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-center gap-2 border-t border-line p-3">
        <input className="field-input min-w-64 flex-1" aria-label="Message to the picked visitors" placeholder="Hi! Can I help you find something?" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="button" className="btn-primary" disabled={a.pending || !picked.length || !text.trim()} onClick={() => a.go(() => p.send(picked, text), () => (setText(''), setPicked([])))}>
          {a.pending ? 'Sending…' : `Chat with ${picked.length || ''} ${picked.length === 1 ? 'visitor' : 'visitors'}`}
        </button>
        <Msg msg={a.msg} />
      </div>
    </div>
  );
}

/** A one-line reply box for a bound action taking the text. */
export function ReplyBox({ send, placeholder, label = 'Reply' }: { send: (text: string) => Promise<ActionResult>; placeholder?: string; label?: string }) {
  const [text, setText] = useState('');
  const a = useAction();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input className="field-input min-w-48 flex-1" aria-label={label} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" className="btn-secondary" disabled={a.pending || !text.trim()} onClick={() => a.go(() => send(text), () => setText(''))}>
        {a.pending ? 'Sending…' : label}
      </button>
      <Msg msg={a.msg} />
    </div>
  );
}

/** A big textarea (pasting a list) for a bound action. */
export function PasteBox({ send, placeholder, label }: { send: (text: string) => Promise<ActionResult>; placeholder: string; label: string }) {
  const [text, setText] = useState('');
  const a = useAction();
  return (
    <div className="space-y-2 p-3">
      <textarea className="field-input w-full font-mono text-xs" rows={6} aria-label={label} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex items-center gap-2">
        <button type="button" className="btn-primary" disabled={a.pending || !text.trim()} onClick={() => a.go(() => send(text), () => setText(''))}>
          {a.pending ? 'Adding…' : label}
        </button>
        <Msg msg={a.msg} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Survey question editor                                              */
/* ------------------------------------------------------------------ */

export interface QuestionValues {
  name: string;
  questionType: string;
  choices: string;
  required: boolean;
  description: string;
  imageUrl: string;
  showIfQuestion: string;
  showIfAnswer: string;
  mapTo: string;
  isScore: boolean;
}

export function QuestionEditor(p: { surveyId: string; id: string | null; initial: QuestionValues; types: string[]; mappings: string[]; others: { id: string; title: string; choices: string[] }[]; save: (surveyId: string, id: string | null, input: Record<string, unknown>) => Promise<ActionResult>; onDone?: () => void }) {
  const [v, setV] = useState<QuestionValues>(p.initial);
  const [open, setOpen] = useState(!p.id);
  const a = useAction();
  const set = (patch: Partial<QuestionValues>) => setV({ ...v, ...patch });
  const choice = ['Single choice', 'Multiple choice', 'Dropdown'].includes(v.questionType);
  const parent = p.others.find((o) => o.id === v.showIfQuestion);
  if (!open)
    return (
      <button type="button" className="text-xs text-el underline" onClick={() => setOpen(true)}>
        Edit
      </button>
    );
  return (
    <div className="space-y-2 rounded border border-line bg-gray-50 p-3">
      <input className="field-input w-full" aria-label="The question" placeholder="The question" value={v.name} onChange={(e) => set({ name: e.target.value })} />
      <div className="flex flex-wrap gap-2">
        <select className="field-input w-44" aria-label="Kind of question" value={v.questionType} onChange={(e) => set({ questionType: e.target.value })}>
          {p.types.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={v.required} onChange={(e) => set({ required: e.target.checked })} /> Must answer
        </label>
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={v.isScore} onChange={(e) => set({ isScore: e.target.checked })} /> Is the score
        </label>
        <select className="field-input w-44" value={v.mapTo} onChange={(e) => set({ mapTo: e.target.value })} aria-label="Save answer as">
          <option value="">Not saved on the contact</option>
          {p.mappings.map((m) => (
            <option key={m} value={m}>
              Saves the {m.toLowerCase()}
            </option>
          ))}
        </select>
      </div>
      {choice && <textarea className="field-input w-full" rows={4} aria-label="Answers to choose from" placeholder={'One answer per line. Add =N for a score:\nExcellent=10\nGood=7'} value={v.choices} onChange={(e) => set({ choices: e.target.value })} />}
      <input className="field-input w-full" aria-label="Help text" placeholder="Help text (optional)" value={v.description} onChange={(e) => set({ description: e.target.value })} />
      <input className="field-input w-full" aria-label="Picture link" placeholder="Picture link https:// (optional)" value={v.imageUrl} onChange={(e) => set({ imageUrl: e.target.value })} />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted">Only show if</span>
        <select className="field-input w-56" aria-label="Only show if this question" value={v.showIfQuestion} onChange={(e) => set({ showIfQuestion: e.target.value, showIfAnswer: '' })}>
          <option value="">Always shown</option>
          {p.others.map((o) => (
            <option key={o.id} value={o.id}>
              {o.title}
            </option>
          ))}
        </select>
        {v.showIfQuestion &&
          (parent?.choices.length ? (
            <select className="field-input w-48" aria-label="Has this answer" value={v.showIfAnswer} onChange={(e) => set({ showIfAnswer: e.target.value })}>
              <option value="">is answered</option>
              {parent.choices.map((c) => (
                <option key={c} value={c}>
                  is “{c}”
                </option>
              ))}
            </select>
          ) : (
            <input className="field-input w-48" aria-label="Has this answer" placeholder="answer (or a|b)" value={v.showIfAnswer} onChange={(e) => set({ showIfAnswer: e.target.value })} />
          ))}
      </div>
      <div className="flex items-center gap-2">
        <button type="button" className="btn-primary" disabled={a.pending} onClick={() => a.go(() => p.save(p.surveyId, p.id, { ...v, showIfQuestion: v.showIfQuestion || null }), () => (p.id ? setOpen(false) : setV({ ...p.initial })))}>
          {a.pending ? 'Saving…' : p.id ? 'Save' : 'Add question'}
        </button>
        {p.id && (
          <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
            Close
          </button>
        )}
        <Msg msg={a.msg} />
      </div>
    </div>
  );
}

/** Reloads a page's data every few seconds (live sessions, the inbox). */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}
