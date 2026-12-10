'use client';

import { useState, useTransition } from 'react';
import { reportPayment } from '@/lib/finance/actions';

/** The customer's "I have paid" form: UTR, amount and the app they paid with. */
export function ReportPaymentForm({ token, due, apps }: { token: string; due: number; apps: string[] }) {
  const [utr, setUtr] = useState('');
  const [amount, setAmount] = useState(due.toFixed(2));
  const [app, setApp] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (msg?.ok) return <p className="text-sm text-emerald-700">{msg.text}</p>;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await reportPayment(token, { utr, amount: Number(amount), upiApp: app || undefined });
          setMsg(r.ok ? { ok: true, text: r.message || 'Thank you.' } : { ok: false, text: r.error });
        });
      }}
    >
      <label className="block">
        <span className="mb-1 block text-xs font-medium">UTR / transaction ID</span>
        <input className="field-input font-mono" required value={utr} maxLength={30} autoComplete="off" onChange={(e) => setUtr(e.target.value.toUpperCase().replace(/\s/g, ''))} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Amount paid (₹)</span>
          <input className="field-input tabular-nums" type="number" min={1} step="0.01" max={due} required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Paid with</span>
          <select className="field-input" value={app} onChange={(e) => setApp(e.target.value)}>
            <option value="">UPI app / bank</option>
            {apps.map((a) => (
              <option key={a}>{a}</option>
            ))}
            <option value="Bank UPI App">Bank UPI app</option>
          </select>
        </label>
      </div>
      <button className="btn-primary w-full justify-center" disabled={pending}>
        {pending ? 'Sending…' : 'I have paid'}
      </button>
      {msg && !msg.ok && (
        <p role="alert" className="text-sm text-red-700">
          {msg.text}
        </p>
      )}
    </form>
  );
}
