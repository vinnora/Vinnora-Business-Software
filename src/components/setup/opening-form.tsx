'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { saveOpeningBalances } from '@/lib/finance/actions';
import type { OpeningAccount } from '@/lib/finance/opening';
import { formatINR } from '@/lib/india';

const sum = (v: Record<string, string>) => Math.round(Object.values(v).reduce((s, x) => s + (Number(x) || 0) * 100, 0)) / 100;

/** A debit and a credit for every ledger account; it saves only when they are equal. */
export function OpeningForm({ accounts }: { accounts: OpeningAccount[] }) {
  const router = useRouter();
  const start = (side: 1 | -1) => Object.fromEntries(accounts.filter((a) => a.balance * side > 0).map((a) => [a.id, String(a.balance * side)]));
  const [debit, setDebit] = useState<Record<string, string>>(start(1));
  const [credit, setCredit] = useState<Record<string, string>>(start(-1));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, run] = useTransition();
  const [dr, cr] = [sum(debit), sum(credit)];
  const off = Math.round((dr - cr) * 100) / 100;
  const set = (side: 'debit' | 'credit', id: string, text: string) => {
    setMsg(null);
    (side === 'debit' ? setDebit : setCredit)((v) => ({ ...v, [id]: text }));
    // An account has one side only.
    if (text) (side === 'debit' ? setCredit : setDebit)((v) => ({ ...v, [id]: '' }));
  };
  const cell = (side: 'debit' | 'credit', a: OpeningAccount) => (
    <td className="px-3 py-1.5">
      <input type="number" min="0" step="0.01" inputMode="decimal" className="field-input w-full min-w-24 text-right tabular-nums" aria-label={`${a.name} ${side}`} value={(side === 'debit' ? debit : credit)[a.id] ?? ''} onChange={(e) => set(side, a.id, e.target.value)} />
    </td>
  );
  return (
    <form
      className="card overflow-hidden"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const r = await saveOpeningBalances(accounts.map((a) => ({ id: a.id, debit: Number(debit[a.id]) || 0, credit: Number(credit[a.id]) || 0 })));
          setMsg({ ok: r.ok, text: r.ok ? (r.message ?? 'Saved.') : r.error });
          if (r.ok) router.refresh();
        });
      }}
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50/80 text-left text-xs text-gray-500">
            <tr>
              <th scope="col" className="px-4 py-2 font-semibold">Account</th>
              <th scope="col" className="w-40 px-3 py-2 text-right font-semibold">Debit</th>
              <th scope="col" className="w-40 px-3 py-2 text-right font-semibold">Credit</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id} className="border-b border-line">
                <td className="px-4 py-1.5">
                  <span className="tabular-nums text-muted">{a.code}</span> {a.name}
                  <span className="block text-xs text-muted">{a.group}</span>
                </td>
                {cell('debit', a)}
                {cell('credit', a)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td className="px-4 py-2">Total</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatINR(dr)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatINR(cr)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3 text-sm">
        <button type="submit" className="btn-primary" disabled={pending || off !== 0}>
          {pending ? 'Saving…' : 'Save opening balances'}
        </button>
        <span role="status" className={msg ? (msg.ok ? 'text-emerald-700' : 'text-red-700') : off ? 'text-amber-700' : 'text-muted'}>
          {msg?.text ?? (off ? `${off > 0 ? 'Debits' : 'Credits'} are ${formatINR(Math.abs(off))} more. They must be equal to save.` : 'Debits and credits are equal.')}
        </span>
      </div>
    </form>
  );
}
