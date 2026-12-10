'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { acceptQuotation, addOptionalExtra, applyQuoteCoupon, changeQuoteQuantity } from '@/lib/sales/portal-actions';

export interface ExtraLine {
  id: string;
  name: string;
  description: string;
  quantity: string;
  total: string;
  added: boolean;
}

/** Handwriting-like fonts for a typed signature, with fallbacks. */
const SIGN_FONT = "italic 34px 'Segoe Script', 'Brush Script MT', 'Lucida Handwriting', 'Apple Chancery', cursive, Georgia, serif";

/**
 * Signature pad: draw with a finger, pen or mouse, or type your name instead (written onto the same
 * canvas in a handwriting font). Gives a PNG data URL, or '' when blank.
 */
export function SignaturePad({ onChange }: { onChange: (dataUrl: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const drawn = useRef(false);
  const [typed, setTyped] = useState('');

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111827';
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  const wipe = () => {
    const c = ref.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    drawn.current = false;
  };

  // Write the typed name across the box, shrinking the font so it fits.
  const typeName = (text: string) => {
    setTyped(text);
    wipe();
    const c = ref.current;
    const ctx = c?.getContext('2d');
    const name = text.trim();
    if (!c || !ctx || !name) return onChange('');
    const w = c.offsetWidth;
    ctx.save();
    ctx.fillStyle = '#111827';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = SIGN_FONT;
    const width = ctx.measureText(name).width;
    if (width > w - 24) ctx.font = SIGN_FONT.replace('34px', `${Math.max(12, Math.floor((34 * (w - 24)) / width))}px`);
    ctx.fillText(name, w / 2, c.offsetHeight / 2);
    ctx.restore();
    drawn.current = true;
    onChange(c.toDataURL('image/png'));
  };

  return (
    <div>
      <canvas
        ref={ref}
        role="img"
        className="h-36 w-full touch-none rounded-lg border border-dashed border-gray-400 bg-white"
        aria-label={typed.trim() ? `Signature box showing your typed name: ${typed.trim()}` : 'Signature box: draw your signature here, or type your name below'}
        onPointerDown={(e) => {
          // Drawing replaces a typed name.
          if (typed) {
            setTyped('');
            wipe();
          }
          drawing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          const ctx = e.currentTarget.getContext('2d');
          const [x, y] = point(e);
          ctx?.beginPath();
          ctx?.moveTo(x, y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext('2d');
          const [x, y] = point(e);
          ctx?.lineTo(x, y);
          ctx?.stroke();
          drawn.current = true;
        }}
        onPointerUp={(e) => {
          drawing.current = false;
          if (drawn.current) onChange(e.currentTarget.toDataURL('image/png'));
        }}
      />
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-xs text-gray-600">
          Or type your name instead
          <input className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900" value={typed} onChange={(e) => typeName(e.target.value)} autoComplete="name" placeholder="Your full name" />
        </label>
        <button
          type="button"
          className="rounded-lg border border-gray-300 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
          onClick={() => {
            wipe();
            setTyped('');
            onChange('');
          }}
        >
          Clear signature
        </button>
      </div>
    </div>
  );
}

export interface QuoteItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
}

/** A line's quantity the customer can change. */
function QuantityRow({ item, pending, onSave }: { item: QuoteItem; pending: boolean; onSave: (q: number) => void }) {
  const [q, setQ] = useState(String(item.quantity));
  return (
    <li className="flex flex-wrap items-center gap-3 py-2 text-sm">
      <span className="min-w-0 flex-1 font-medium">{item.name}</span>
      <input type="number" min={1} step="any" className="w-24 rounded-lg border border-gray-300 px-2 py-1 text-right" value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Quantity of ${item.name}`} />
      <span className="w-12 text-gray-600">{item.unit}</span>
      <button type="button" disabled={pending || Number(q) === item.quantity} className="rounded-lg border border-gray-300 px-3 py-1 disabled:opacity-40" onClick={() => onSave(Number(q))}>
        Update
      </button>
    </li>
  );
}

/** Below a quotation link: change quantities, add optional extras, enter a coupon, and accept with a signature (and pay, when set up). */
export function QuoteAcceptance({
  token,
  extras,
  canAccept,
  accepted,
  coupon = null,
  items = [],
  validUntil = null,
  payOnAccept = false,
}: {
  token: string;
  extras: ExtraLine[];
  canAccept: boolean;
  accepted: { by: string; on: string } | null;
  coupon?: { applied: string } | null;
  items?: QuoteItem[];
  validUntil?: { on: string; days: number } | null;
  payOnAccept?: boolean;
}) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [signature, setSignature] = useState('');
  const [agree, setAgree] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="mx-auto mb-10 w-full max-w-[210mm] space-y-4 px-4 print:hidden">
      {validUntil && (
        <p className={`rounded-xl border p-3 text-sm ${validUntil.days <= 3 ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-gray-200 bg-white text-gray-700'}`}>
          {validUntil.days <= 0 ? `This offer ends today (${validUntil.on}).` : `This offer is valid until ${validUntil.on}: ${validUntil.days} day${validUntil.days === 1 ? '' : 's'} left.`}
        </p>
      )}

      {items.length > 0 && (
        <section className="rounded-xl border border-gray-200 bg-white p-5">
          <h2 className="font-semibold">Quantities</h2>
          <p className="text-sm text-gray-600">Change how many you need; prices and the total above update.</p>
          <ul className="mt-2 divide-y divide-gray-100">
            {items.map((it) => (
              <QuantityRow
                key={`${it.id}:${it.quantity}`}
                item={it}
                pending={pending}
                onSave={(q) =>
                  start(async () => {
                    const r = await changeQuoteQuantity(token, it.id, q);
                    setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
                    if (r.ok) router.refresh();
                  })
                }
              />
            ))}
          </ul>
        </section>
      )}

      {extras.length > 0 && (
        <section className="rounded-xl border border-gray-200 bg-white p-5">
          <h2 className="font-semibold">Optional extras</h2>
          <p className="text-sm text-gray-600">Add any of these to your quotation; the total above updates.</p>
          <ul className="mt-3 divide-y divide-gray-100">
            {extras.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{x.name}</p>
                  {x.description && <p className="text-gray-600">{x.description}</p>}
                  <p className="text-xs text-gray-500">
                    {x.quantity} · {x.total} incl. GST
                  </p>
                </div>
                {canAccept && (
                  <button
                    type="button"
                    disabled={pending}
                    className={x.added ? 'rounded-lg border border-gray-300 px-3 py-1.5' : 'rounded-lg bg-gray-900 px-3 py-1.5 text-white'}
                    onClick={() =>
                      start(async () => {
                        const r = await addOptionalExtra(token, x.id, !x.added);
                        setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
                        if (r.ok) router.refresh();
                      })
                    }
                  >
                    {x.added ? 'Remove' : 'Add'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {coupon && (
        <section className="rounded-xl border border-gray-200 bg-white p-5 text-sm">
          {coupon.applied ? (
            <p>
              Coupon <b>{coupon.applied}</b> is applied.
            </p>
          ) : (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                start(async () => {
                  const r = await applyQuoteCoupon(token, code);
                  setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
                  if (r.ok) router.refresh();
                });
              }}
            >
              <label className="min-w-0 flex-1">
                <span className="font-medium">Have a coupon?</span>
                <input className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 uppercase" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Coupon code" autoComplete="off" />
              </label>
              <button className="rounded-lg border border-gray-300 px-4 py-2 font-medium" disabled={pending || !code.trim()}>
                Apply
              </button>
            </form>
          )}
        </section>
      )}

      {accepted ? (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-900">
          Accepted by <b>{accepted.by}</b> on {accepted.on}. Thank you!
        </section>
      ) : (
        canAccept && (
          <form
            className="space-y-3 rounded-xl border border-gray-200 bg-white p-5"
            onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const r = await acceptQuotation(token, { name, signature, agree });
                setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
                if (r.ok && r.payUrl) router.push(r.payUrl);
                else if (r.ok) router.refresh();
              });
            }}
          >
            <h2 className="font-semibold">Accept this quotation</h2>
            <label className="block text-sm">
              <span className="font-medium">Your full name</span>
              <input className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
            </label>
            <div className="text-sm">
              <span className="font-medium">Signature</span>
              <SignaturePad onChange={setSignature} />
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>I accept this quotation, its total and its terms and conditions on behalf of my company.</span>
            </label>
            <button className="rounded-lg bg-gray-900 px-4 py-2 font-medium text-white disabled:opacity-60" disabled={pending}>
              {pending ? 'Saving…' : payOnAccept ? 'Accept, sign and pay' : 'Accept and sign'}
            </button>
          </form>
        )
      )}
      {msg && (
        <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
