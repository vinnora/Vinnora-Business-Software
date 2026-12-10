'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

/** The customer's return request: how many of each item, why, and a note. */
export function PortalReturnForm({
  lines,
  reasons,
  action,
}: {
  lines: { id: string; name: string; unit: string; left: number }[];
  reasons: string[];
  action: (input: { quantities: Record<string, number>; reason: string; notes: string }) => Promise<{ ok: true; href: string } | { ok: false; error: string }>;
}) {
  const router = useRouter();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState(reasons[0] ?? 'Other');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError('');
        start(async () => {
          const r = await action({ quantities: Object.fromEntries(Object.entries(qty).map(([k, v]) => [k, Number(v) || 0])), reason, notes });
          if (r.ok) router.push(r.href);
          else setError(r.error);
        });
      }}
    >
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-gray-500">
            <th className="py-1 font-medium">Item</th>
            <th className="py-1 text-right font-medium">You can return</th>
            <th className="py-1 text-right font-medium">Returning</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className="border-t border-gray-200">
              <td className="py-2 pr-2">{l.name}</td>
              <td className="py-2 text-right tabular-nums">
                {l.left} {l.unit}
              </td>
              <td className="py-2 pl-2 text-right">
                <input type="number" min={0} max={l.left} step="any" className="field-input w-24 text-right" value={qty[l.id] ?? ''} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} aria-label={`How many ${l.name} you are returning`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <label className="block text-sm">
        <span className="font-medium">Why are you returning it?</span>
        <select className="field-input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)}>
          {reasons.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        <span className="font-medium">Anything we should know?</span>
        <textarea className="field-input mt-1 w-full" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <button className="btn-primary" disabled={pending}>
        {pending ? 'Sending…' : 'Request return and get the label'}
      </button>
    </form>
  );
}
