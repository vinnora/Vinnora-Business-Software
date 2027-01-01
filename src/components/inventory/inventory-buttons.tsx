'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { PackageOpen, Printer, Scissors } from 'lucide-react';
import type { ActionResult } from '@/lib/sales/actions';
import { Popover } from '@/components/ui/popover';
import { useOnce } from '@/components/ui/use-once';

function Result({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <span role="status" className={`mt-1 block max-w-80 text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {msg.text}
    </span>
  );
}

export interface QtyLine {
  id: string;
  name: string;
  unit: string;
  left: number;
  hint?: string;
  /** Asks for lot or serial numbers on this line. */
  lots?: 'Lot' | 'Serial Number';
}

/** A dropdown form with a quantity per line (receive, split a package…). */
export function QuantityDialog({
  action,
  lines,
  warehouses,
  defaultWarehouse,
  label,
  title,
  submit,
  busy,
  icon = 'receive',
  leftLabel = 'Left',
  qtyLabel = 'Now',
}: {
  action: (input: { warehouse: string; quantities: Record<string, number>; lots: Record<string, string> }, requestKey: string) => Promise<ActionResult>;
  lines: QtyLine[];
  warehouses?: { id: string; name: string }[];
  defaultWarehouse?: string;
  label: string;
  title: string;
  submit: string;
  busy: string;
  icon?: 'receive' | 'split';
  leftLabel?: string;
  qtyLabel?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [warehouse, setWarehouse] = useState(defaultWarehouse || warehouses?.[0]?.id || '');
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.id, icon === 'split' ? '' : String(l.left)])));
  const [lots, setLots] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const once = useOnce();
  const Icon = icon === 'split' ? Scissors : PackageOpen;
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <span className="relative inline-flex flex-col">
      <button ref={btn} type="button" className="btn-secondary" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog" title={title}>
        <Icon className="h-4 w-4" /> {label}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} align="right" label={label} className="w-[30rem] max-w-[92vw]">
        <form
          className="space-y-3 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const quantities = Object.fromEntries(Object.entries(qty).map(([k, q]) => [k, Number(q) || 0]));
              const r = await once((key) => action({ warehouse, quantities, lots }, key));
              setMsg(r.ok ? { ok: true, text: r.message ?? 'Done' } : { ok: false, text: r.error });
              if (r.ok) {
                setOpen(false);
                if (r.href) router.push(r.href);
                else router.refresh();
              }
            });
          }}
        >
          {warehouses &&
            (warehouses.length === 0 ? (
              <p className="text-sm text-muted">Add a warehouse first.</p>
            ) : (
              <label className="block text-sm">
                <span className="font-medium">Warehouse</span>
                <select className="field-input mt-1 w-full" value={warehouse} onChange={(e) => setWarehouse(e.target.value)}>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="font-medium">Line</th>
                <th className="text-right font-medium">{leftLabel}</th>
                <th className="text-right font-medium">{qtyLabel}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} className="align-top">
                  <td className="py-1 pr-2">
                    {l.name}
                    {l.hint && <span className="block text-xs text-muted">{l.hint}</span>}
                    {l.lots && (
                      <input
                        className="field-input mt-1 w-full text-xs"
                        placeholder={l.lots === 'Serial Number' ? 'Serial numbers, comma separated (blank: numbered for you)' : 'Lot no. (blank: numbered for you)'}
                        value={lots[l.id] ?? ''}
                        onChange={(e) => setLots({ ...lots, [l.id]: e.target.value })}
                        aria-label={`${l.lots === 'Serial Number' ? 'Serial numbers' : 'Lot number'} for ${l.name}`}
                      />
                    )}
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {l.left} {l.unit}
                  </td>
                  <td className="py-1 pl-2 text-right">
                    <input type="number" min={0} step="any" className="field-input w-24 text-right" value={qty[l.id] ?? ''} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} aria-label={`${qtyLabel} of ${l.name}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="btn-primary" disabled={pending || (Boolean(warehouses) && !warehouse)}>
            {pending ? busy : submit}
          </button>
          <Result msg={msg} />
        </form>
      </Popover>
      {!open && <Result msg={msg} />}
    </span>
  );
}

export interface CountLine {
  id: string;
  product: string;
  location: string;
  lot: string;
  expected: number;
  counted: number | null;
  unit: string;
}

/** The count sheet: book quantity and the counted quantity of each line. */
export function CountSheet({ lines, action, editable }: { lines: CountLine[]; action: (counted: Record<string, number | null>, finish: boolean) => Promise<ActionResult>; editable: boolean }) {
  const router = useRouter();
  const [counted, setCounted] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.id, l.counted === null ? '' : String(l.counted)])));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const go = (finish: boolean) =>
    start(async () => {
      const values = Object.fromEntries(Object.entries(counted).map(([k, v]) => [k, v.trim() === '' ? null : Number(v)]));
      const r = await action(values, finish);
      setMsg(r.ok ? { ok: true, text: r.message ?? 'Saved' } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="px-3 py-2 font-medium">Product</th>
              <th className="px-3 py-2 font-medium">Location</th>
              <th className="px-3 py-2 font-medium">Lot / serial</th>
              <th className="px-3 py-2 text-right font-medium">Book</th>
              <th className="px-3 py-2 text-right font-medium">Counted</th>
              <th className="px-3 py-2 text-right font-medium">Difference</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const c = counted[l.id] ?? '';
              const diff = c.trim() === '' ? null : Number(c) - l.expected;
              return (
                <tr key={l.id} className="border-b border-line/60">
                  <td className="px-3 py-1.5">{l.product}</td>
                  <td className="px-3 py-1.5">{l.location || '—'}</td>
                  <td className="px-3 py-1.5">{l.lot || '—'}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {l.expected} {l.unit}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    {editable ? (
                      <input type="number" min={0} step="any" className="field-input w-24 text-right" value={c} onChange={(e) => setCounted({ ...counted, [l.id]: e.target.value })} aria-label={`Counted ${l.product} ${l.location}`} />
                    ) : (
                      <span className="tabular-nums">{c || '—'}</span>
                    )}
                  </td>
                  <td className={`px-3 py-1.5 text-right tabular-nums ${diff ? (diff > 0 ? 'text-emerald-700' : 'text-red-700') : ''}`}>{diff === null ? '' : diff > 0 ? `+${Math.round(diff * 1000) / 1000}` : Math.round(diff * 1000) / 1000}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary" disabled={pending} onClick={() => go(false)}>
            {pending ? 'Saving…' : 'Save counts'}
          </button>
          <button type="button" className="btn-primary" disabled={pending} onClick={() => go(true)} title="Post the differences as stock adjustments and close the count">
            Apply count
          </button>
          <Result msg={msg} />
        </div>
      )}
    </div>
  );
}

/** Groups waiting orders into pick batches. */
export function PickBatchForm({ warehouses, action }: { warehouses: { id: string; name: string; method: string }[]; action: (input: { warehouse: string; groupBy: string; method: string; maxOrders: number; maxWeightKg: number; reservedOnly: boolean }) => Promise<ActionResult> }) {
  const router = useRouter();
  const [warehouse, setWarehouse] = useState(warehouses[0]?.id ?? '');
  const [groupBy, setGroupBy] = useState('Carrier');
  const [method, setMethod] = useState(warehouses[0]?.method && warehouses[0].method !== 'Single Order' ? warehouses[0].method : 'Batch');
  const [maxOrders, setMaxOrders] = useState('20');
  const [maxWeight, setMaxWeight] = useState('');
  const [reservedOnly, setReservedOnly] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await action({ warehouse, groupBy, method, maxOrders: Number(maxOrders) || 20, maxWeightKg: Number(maxWeight) || 0, reservedOnly });
          setMsg(r.ok ? { ok: true, text: r.message ?? 'Done' } : { ok: false, text: r.error });
          if (r.ok) router.refresh();
        });
      }}
    >
      <label className="text-sm">
        <span className="block text-xs text-muted">Warehouse</span>
        <select className="field-input" value={warehouse} onChange={(e) => setWarehouse(e.target.value)}>
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">Group orders by</span>
        <select className="field-input" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
          {['Carrier', 'Customer', 'Single-product Orders', 'None'].map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">Picking</span>
        <select className="field-input" value={method} onChange={(e) => setMethod(e.target.value)}>
          {['Batch', 'Cluster', 'Wave', 'Single Order'].map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">Max orders</span>
        <input type="number" min={1} className="field-input w-20" value={maxOrders} onChange={(e) => setMaxOrders(e.target.value)} />
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">Max weight (kg)</span>
        <input type="number" min={0} step="any" className="field-input w-24" value={maxWeight} onChange={(e) => setMaxWeight(e.target.value)} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={reservedOnly} onChange={(e) => setReservedOnly(e.target.checked)} /> Reserved orders only
      </label>
      <button className="btn-primary" disabled={pending || !warehouse}>
        {pending ? 'Grouping…' : 'Make pick batches'}
      </button>
      <Result msg={msg} />
    </form>
  );
}

/** Records a movement for a scanned product. */
export function QuickMoveForm({
  product,
  unit,
  warehouses,
  locations,
  lots,
  action,
}: {
  product: string;
  unit: string;
  warehouses: { id: string; name: string }[];
  locations: { id: string; name: string; warehouse: string }[];
  lots: { id: string; name: string }[];
  action: (input: { product: string; warehouse: string; moveType: string; quantity: number; location?: string; toWarehouse?: string; toLocation?: string; lot?: string; scrapReason?: string }, requestKey: string) => Promise<ActionResult>;
}) {
  const router = useRouter();
  const [warehouse, setWarehouse] = useState(warehouses[0]?.id ?? '');
  const [moveType, setMoveType] = useState('Adjustment (+)');
  const [quantity, setQuantity] = useState('1');
  const [location, setLocation] = useState('');
  const [toWarehouse, setToWarehouse] = useState('');
  const [toLocation, setToLocation] = useState('');
  const [lot, setLot] = useState('');
  const [reason, setReason] = useState('Damaged in Storage');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const once = useOnce();
  const here = locations.filter((l) => l.warehouse === warehouse);
  const there = locations.filter((l) => l.warehouse === (toWarehouse || warehouse));
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await once((key) => action({ product, warehouse, moveType, quantity: Number(quantity), location: location || undefined, toWarehouse: toWarehouse || undefined, toLocation: toLocation || undefined, lot: lot || undefined, scrapReason: moveType === 'Scrap' ? reason : undefined }, key));
          setMsg(r.ok ? { ok: true, text: r.message ?? 'Recorded' } : { ok: false, text: r.error });
          if (r.ok) router.refresh();
        });
      }}
    >
      <label className="text-sm">
        <span className="block text-xs text-muted">What happened</span>
        <select className="field-input" value={moveType} onChange={(e) => setMoveType(e.target.value)}>
          {['Adjustment (+)', 'Adjustment (−)', 'Scrap', 'Transfer Out', 'Goods Receipt', 'Delivery'].map((t) => (
            <option key={t} value={t}>
              {t === 'Transfer Out' ? 'Move / transfer' : t}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">Quantity ({unit || 'units'})</span>
        <input type="number" min={0} step="any" className="field-input w-24" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">Warehouse</span>
        <select className="field-input" value={warehouse} onChange={(e) => setWarehouse(e.target.value)}>
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </label>
      {here.length > 0 && (
        <label className="text-sm">
          <span className="block text-xs text-muted">Location</span>
          <select className="field-input" value={location} onChange={(e) => setLocation(e.target.value)}>
            <option value="">{moveType === 'Adjustment (+)' || moveType === 'Goods Receipt' ? 'By putaway rules' : 'By removal strategy'}</option>
            {here.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {lots.length > 0 && (
        <label className="text-sm">
          <span className="block text-xs text-muted">Lot / serial</span>
          <select className="field-input" value={lot} onChange={(e) => setLot(e.target.value)}>
            <option value="">Any</option>
            {lots.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {moveType === 'Transfer Out' && (
        <>
          <label className="text-sm">
            <span className="block text-xs text-muted">To warehouse</span>
            <select className="field-input" value={toWarehouse} onChange={(e) => setToWarehouse(e.target.value)}>
              <option value="">Same warehouse</option>
              {warehouses
                .filter((w) => w.id !== warehouse)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
            </select>
          </label>
          {there.length > 0 && (
            <label className="text-sm">
              <span className="block text-xs text-muted">To location</span>
              <select className="field-input" value={toLocation} onChange={(e) => setToLocation(e.target.value)}>
                <option value="">By putaway rules</option>
                {there.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      {moveType === 'Scrap' && (
        <label className="text-sm">
          <span className="block text-xs text-muted">Reason</span>
          <select className="field-input" value={reason} onChange={(e) => setReason(e.target.value)}>
            {['Damaged in Storage', 'Damaged in Transit', 'Expired', 'Quality Rejection', 'Obsolete', 'Production Loss', 'Theft / Missing', 'Other'].map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
      )}
      <button className="btn-primary" disabled={pending || !warehouse}>
        {pending ? 'Recording…' : 'Record'}
      </button>
      <Result msg={msg} />
    </form>
  );
}

export function PrintButton({ label = 'Print' }: { label?: string }) {
  return (
    <button type="button" className="btn-secondary print:hidden" onClick={() => window.print()}>
      <Printer className="h-4 w-4" /> {label}
    </button>
  );
}
