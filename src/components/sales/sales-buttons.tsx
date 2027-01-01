'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { Bell, BellOff, Grid3x3, Mail, Star, Truck } from 'lucide-react';
import type { ActionResult } from '@/lib/sales/actions';
import { previewTemplate, sendRecordEmail, templateChoices } from '@/lib/sales/actions';
import { mascotReact } from '@/lib/mascot-events';
import { Popover } from '@/components/ui/popover';
import { useOnce } from '@/components/ui/use-once';

function Result({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <span role="status" className={`mt-1 max-w-64 text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {msg.text}
    </span>
  );
}

/** A button for a bound server action; goes to the record it returns, else shows its message. */
export function ActionButton({ action, label, busy, title, primary, icon }: { action: () => Promise<ActionResult>; label: string; busy: string; title?: string; primary?: boolean; icon?: React.ReactNode }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        className={primary ? 'btn-primary' : 'btn-secondary'}
        disabled={pending}
        title={title}
        aria-label={label ? undefined : title}
        onClick={() =>
          start(async () => {
            setMsg(null);
            const r = await action();
            if (!r.ok) {
              mascotReact({ mood: 'sad' });
              return setMsg({ ok: false, text: r.error });
            }
            mascotReact({ mood: 'happy' });
            if (r.href) router.push(r.href);
            else {
              setMsg({ ok: true, text: r.message ?? 'Done' });
              router.refresh();
            }
          })
        }
      >
        {icon} {pending ? busy : label}
      </button>
      <Result msg={msg} />
    </span>
  );
}

export function FollowButton({ action, following }: { action: () => Promise<ActionResult>; following: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(following);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-col">
    <button
      type="button"
      className="btn-secondary"
      disabled={pending}
      aria-pressed={on}
      title={on ? 'Stop getting emails when this record changes stage or status' : 'Get an email when this record changes stage or status'}
      onClick={() =>
        start(async () => {
          setError('');
          const r = await action();
          if (r.ok) {
            setOn(!on);
            router.refresh();
          } else setError(r.error);
        })
      }
    >
      {on ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />} {on ? 'Following' : 'Follow'}
    </button>
      <Result msg={error ? { ok: false, text: error } : null} />
    </span>
  );
}

/** Pick a template, check the filled-in email, edit it and send. Logged on the record. */
export function TemplateEmailButton({ appHref, object, id }: { appHref: string; object: string; id: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const [templates, setTemplates] = useState<{ id: string; name: string }[] | null>(null);
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [from, setFrom] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const toggle = () => {
    setMsg(null);
    if (open) return setOpen(false);
    setOpen(true);
    if (!templates)
      start(async () => {
        const c = await templateChoices(object, id);
        setTemplates(c.templates);
        setTo((t) => t || c.to);
      });
  };

  return (
    <span className="relative inline-flex">
      <button ref={btn} type="button" className="btn-secondary" onClick={toggle} aria-expanded={open} aria-haspopup="dialog" title="Write an email from a template; it is logged on this record">
        <Mail className="h-4 w-4" /> Send email
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} align="right" label="Send email" className="w-[26rem] max-w-[92vw]">
        <form
          className="space-y-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await sendRecordEmail(appHref, object, id, { to, cc, bcc, subject, body, templateId: templateId || undefined });
              setMsg(r.ok ? { ok: true, text: r.message ?? 'Sent' } : { ok: false, text: r.error });
              if (r.ok) router.refresh();
            });
          }}
        >
          <label className="block text-sm">
            <span className="font-medium">Template</span>
            <select
              className="field-input mt-1 w-full"
              defaultValue=""
              onChange={(e) => {
                const t = e.target.value;
                setTemplateId(t);
                if (!t) return setFrom('');
                start(async () => {
                  const p = await previewTemplate(object, id, t);
                  if (p) {
                    setSubject(p.subject);
                    setBody(p.body);
                    // The template's recipients and sender (Settings → object → Templates).
                    if (p.to) setTo(p.to);
                    setCc(p.cc);
                    setBcc(p.bcc);
                    setFrom(p.fromName);
                  }
                });
              }}
            >
              <option value="">{templates === null ? 'Loading…' : templates.length ? 'Choose a template (or write below)' : 'No templates yet (Email Templates)'}</option>
              {templates?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium">To</span>
            <input className="field-input mt-1 w-full" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@customer.in" />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-sm">
              <span className="font-medium">CC</span>
              <input className="field-input mt-1 w-full" value={cc} onChange={(e) => setCc(e.target.value)} />
            </label>
            <label className="block text-sm">
              <span className="font-medium">BCC</span>
              <input className="field-input mt-1 w-full" value={bcc} onChange={(e) => setBcc(e.target.value)} />
            </label>
          </div>
          {from && <p className="text-xs text-muted">From: {from}</p>}
          <label className="block text-sm">
            <span className="font-medium">Subject</span>
            <input className="field-input mt-1 w-full" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="font-medium">Message</span>
            <textarea className="field-input mt-1 w-full" rows={8} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <div className="flex items-center gap-2">
            <button className="btn-primary" disabled={pending}>
              {pending ? 'Working…' : 'Send'}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          <Result msg={msg} />
        </form>
      </Popover>
    </span>
  );
}

export function RedeemPointsButton({ action, points, pointValue }: { action: (points: number) => Promise<ActionResult>; points: number; pointValue: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(String(points));
  const btn = useRef<HTMLButtonElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="relative inline-flex">
      <button ref={btn} type="button" className="btn-secondary" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog" title="Turn loyalty points into eWallet credit">
        <Star className="h-4 w-4" /> {points} points
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} align="right" label="Redeem points" className="w-72 max-w-[92vw]">
        <form
          className="space-y-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await action(Number(n));
              if (r.ok && r.href) return router.push(r.href);
              setMsg(r.ok ? { ok: true, text: r.message ?? 'Done' } : { ok: false, text: r.error });
            });
          }}
        >
          <label className="block text-sm">
            <span className="font-medium">Points to redeem</span>
            <input type="number" min={1} max={points} step={1} className="field-input mt-1 w-full" value={n} onChange={(e) => setN(e.target.value)} />
          </label>
          <p className="text-xs text-muted">Worth ₹{Math.round(Number(n) * pointValue * 100) / 100} as eWallet credit, used like a gift card on payments.</p>
          <button className="btn-primary" disabled={pending || points <= 0}>
            {pending ? 'Redeeming…' : 'Redeem'}
          </button>
          <Result msg={msg} />
        </form>
      </Popover>
    </span>
  );
}

export interface DispatchLine {
  id: string;
  name: string;
  unit: string;
  left: number;
  kit: boolean;
}

/** Dispatch all or part of an order from a warehouse, with the tracking number and packages. */
export function DispatchButton({
  action,
  lines,
  warehouses,
  defaultWarehouse,
}: {
  action: (input: { warehouse: string; quantities: Record<string, number>; trackingNumber?: string; packages?: number }, requestKey: string) => Promise<ActionResult>;
  lines: DispatchLine[];
  warehouses: { id: string; name: string }[];
  defaultWarehouse: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [warehouse, setWarehouse] = useState(defaultWarehouse || warehouses[0]?.id || '');
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.id, String(l.left)])));
  const [tracking, setTracking] = useState('');
  const [packages, setPackages] = useState('');
  const once = useOnce();
  const btn = useRef<HTMLButtonElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="relative inline-flex">
      <button ref={btn} type="button" className="btn-secondary" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog" title="Send all or part of this order from a warehouse">
        <Truck className="h-4 w-4" /> Dispatch
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} align="right" label="Dispatch" className="w-[26rem] max-w-[92vw]">
        <form
          className="space-y-3 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const quantities = Object.fromEntries(Object.entries(qty).map(([k, q]) => [k, Number(q) || 0]));
              const r = await once((key) => action({ warehouse, quantities, trackingNumber: tracking || undefined, packages: Number(packages) || undefined }, key));
              setMsg(r.ok ? { ok: true, text: r.message ?? 'Dispatched' } : { ok: false, text: r.error });
              if (r.ok) {
                setOpen(false);
                router.refresh();
              }
            });
          }}
        >
          {warehouses.length === 0 ? (
            <p className="text-sm text-muted">Add a warehouse first.</p>
          ) : (
            <label className="block text-sm">
              <span className="font-medium">From warehouse</span>
              <select className="field-input mt-1 w-full" value={warehouse} onChange={(e) => setWarehouse(e.target.value)}>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="font-medium">Line</th>
                <th className="text-right font-medium">Left</th>
                <th className="text-right font-medium">Send now</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="py-1 pr-2">
                    {l.name}
                    {l.kit && <span className="ml-1 text-xs text-muted">(kit: its components go out)</span>}
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {l.left} {l.unit}
                  </td>
                  <td className="py-1 pl-2 text-right">
                    <input type="number" min={0} max={l.left} step="any" className="field-input w-24 text-right" value={qty[l.id] ?? ''} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} aria-label={`Quantity to send of ${l.name}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-sm">
              <span className="font-medium">Tracking no.</span>
              <input className="field-input mt-1 w-full" value={tracking} onChange={(e) => setTracking(e.target.value)} />
            </label>
            <label className="text-sm">
              <span className="font-medium">Packages</span>
              <input type="number" min={1} step={1} className="field-input mt-1 w-full" value={packages} onChange={(e) => setPackages(e.target.value)} />
            </label>
          </div>
          <button className="btn-primary" disabled={pending || !warehouse}>
            {pending ? 'Dispatching…' : 'Dispatch'}
          </button>
          <Result msg={msg} />
        </form>
      </Popover>
      {!open && <Result msg={msg} />}
    </span>
  );
}

export interface VariantFamily {
  id: string;
  name: string;
  attributes: [string, string[]][];
  variants: { id: string; values: Record<string, string> }[];
}

/** Size × colour (or any two options) grid: quantities for many variants in one go. */
export function VariantGrid({ families, action }: { families: VariantFamily[]; action: (quantities: Record<string, number>) => Promise<ActionResult> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [famId, setFamId] = useState(families[0]?.id ?? '');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const fam = families.find((f) => f.id === famId);
  const [rows, cols] = fam ? [fam.attributes[0], fam.attributes[1] ?? ['', ['Qty']]] : [null, null];
  const find = (r: string, c: string) => fam?.variants.find((v) => v.values[rows![0]] === r && (!fam.attributes[1] || v.values[cols![0]] === c));

  return (
    <div className="card">
      <button type="button" className="flex w-full items-center gap-2 px-5 py-2.5 text-left text-sm font-semibold" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Grid3x3 className="h-4 w-4 text-el" /> Add variants by grid
      </button>
      {open && fam && rows && cols && (
        <form
          className="space-y-3 border-t border-line px-5 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await action(Object.fromEntries(Object.entries(qty).map(([k, v]) => [k, Number(v)])));
              setMsg(r.ok ? { ok: true, text: r.message ?? 'Added' } : { ok: false, text: r.error });
              if (r.ok) {
                setQty({});
                router.refresh();
              }
            });
          }}
        >
          <select className="field-input" value={famId} onChange={(e) => setFamId(e.target.value)} aria-label="Product">
            {families.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <div className="overflow-x-auto">
            <table className="text-sm">
              <thead>
                <tr>
                  <th className="px-2 py-1 text-left text-xs text-muted">
                    {rows[0]}
                    {fam.attributes[1] ? ` × ${cols[0]}` : ''}
                  </th>
                  {cols[1].map((c) => (
                    <th key={c} className="px-2 py-1 text-xs font-medium">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows[1].map((r) => (
                  <tr key={r}>
                    <th className="px-2 py-1 text-left text-xs font-medium">{r}</th>
                    {cols[1].map((c) => {
                      const v = find(r, c);
                      return (
                        <td key={c} className="px-1 py-1">
                          {v ? (
                            <input
                              type="number"
                              min={0}
                              step="any"
                              className="field-input w-20 text-right"
                              aria-label={`${r} ${c}`}
                              value={qty[v.id] ?? ''}
                              onChange={(e) => setQty((q) => ({ ...q, [v.id]: e.target.value }))}
                            />
                          ) : (
                            <span className="block w-20 text-center text-xs text-muted">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-2">
            <button className="btn-primary" disabled={pending}>
              {pending ? 'Adding…' : 'Add lines'}
            </button>
            <Result msg={msg} />
          </div>
        </form>
      )}
    </div>
  );
}
