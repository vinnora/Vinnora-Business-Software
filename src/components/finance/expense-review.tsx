'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Check, FileText, Send, X } from 'lucide-react';
import {
  createExpenseReport,
  invoiceReportExpenses,
  reimburseExpenseReport,
  reviewExpenseReport,
  submitExpenseReport,
  type ExpenseResult,
} from '@/lib/finance/expense-actions';

function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string; href?: string } | null>(null);
  const run = (fn: () => Promise<ExpenseResult>, onOk?: () => void) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: r.message, href: r.href } : { ok: false, text: r.error });
      if (r.ok) {
        onOk?.();
        router.refresh();
      }
    });
  const note = msg && (
    <p role="status" className={`text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {msg.text}{' '}
      {msg.href && (
        <Link href={msg.href} className="underline">
          Open
        </Link>
      )}
    </p>
  );
  return { pending, run, note };
}

export interface UnreportedExpense {
  id: string;
  name: string;
  date: string;
  category: string;
  merchant: string;
  amount: string;
  href: string;
}

/** The person's expenses not yet in a report: tick some and group them into a report. */
export function ReportBuilder({ expenses, appHref }: { expenses: UnreportedExpense[]; appHref: string }) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(expenses.map((e) => e.id)));
  const [purpose, setPurpose] = useState('');
  const { pending, run, note } = useAction();
  const toggle = (id: string) => setChosen((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
  const ids = expenses.filter((e) => chosen.has(e.id)).map((e) => e.id);
  return (
    <div className="space-y-3">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-left text-xs text-muted">
          <tr>
            <th className="w-8 px-3 py-2">
              <input
                type="checkbox"
                aria-label="Choose all"
                checked={ids.length === expenses.length}
                onChange={(e) => setChosen(e.target.checked ? new Set(expenses.map((x) => x.id)) : new Set())}
              />
            </th>
            <th className="px-3 py-2">Date</th>
            <th className="px-3 py-2">Category</th>
            <th className="px-3 py-2">Paid to</th>
            <th className="px-3 py-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {expenses.map((e) => (
            <tr key={e.id}>
              <td className="px-3 py-1.5">
                <input type="checkbox" aria-label={`Include ${e.name}`} checked={chosen.has(e.id)} onChange={() => toggle(e.id)} />
              </td>
              <td className="px-3 py-1.5">
                <Link href={e.href} className="text-el hover:underline">
                  {e.date}
                </Link>
              </td>
              <td className="px-3 py-1.5">{e.category}</td>
              <td className="px-3 py-1.5">{e.merchant}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{e.amount}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-64 flex-1 text-sm">
          <span className="mb-1 block font-medium">Report purpose</span>
          <input className="field-input w-full" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Pune client visit, March" />
        </label>
        <button type="button" className="btn-primary" disabled={pending || !ids.length} onClick={() => run(() => createExpenseReport(ids, purpose, true, appHref), () => setPurpose(''))}>
          <Send className="h-4 w-4" /> Submit {ids.length} for approval
        </button>
        <button type="button" className="btn-secondary" disabled={pending || !ids.length} onClick={() => run(() => createExpenseReport(ids, purpose, false, appHref), () => setPurpose(''))}>
          Save as draft report
        </button>
      </div>
      {note}
    </div>
  );
}

export function SubmitReport({ id, appHref }: { id: string; appHref: string }) {
  const { pending, run, note } = useAction();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button type="button" className="btn-secondary !py-1 text-xs" disabled={pending} onClick={() => run(() => submitExpenseReport(id, appHref))}>
        <Send className="h-3.5 w-3.5" /> Submit
      </button>
      {note}
    </span>
  );
}

/** Approve with one click, or refuse with a comment. */
export function ReviewReport({ id, appHref }: { id: string; appHref: string }) {
  const [comment, setComment] = useState('');
  const { pending, run, note } = useAction();
  return (
    <div className="space-y-2">
      <label className="block text-xs">
        <span className="mb-1 block font-medium">Comment for the employee</span>
        <textarea className="field-input w-full" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Needed to refuse; optional to approve" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={pending} onClick={() => run(() => reviewExpenseReport(id, 'Approved', comment, appHref))}>
          <Check className="h-4 w-4" /> Approve
        </button>
        <button type="button" className="btn-secondary" disabled={pending} onClick={() => run(() => reviewExpenseReport(id, 'Rejected', comment, appHref))}>
          <X className="h-4 w-4" /> Refuse
        </button>
      </div>
      {note}
    </div>
  );
}

export function ReimburseReport({ id, appHref, canInvoice }: { id: string; appHref: string; canInvoice: boolean }) {
  const [ref, setRef] = useState('');
  const { pending, run, note } = useAction();
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <input className="field-input !py-1 w-44 text-xs" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="UTR / reference" aria-label="Payment reference" />
        <button type="button" className="btn-primary !py-1 text-xs" disabled={pending} onClick={() => run(() => reimburseExpenseReport(id, ref, appHref))}>
          Mark reimbursed
        </button>
        {canInvoice && (
          <button type="button" className="btn-secondary !py-1 text-xs" disabled={pending} onClick={() => run(() => invoiceReportExpenses(id, appHref))} title="Draft invoices for the expenses marked Re-bill to Customer">
            <FileText className="h-3.5 w-3.5" /> Invoice to customer
          </button>
        )}
      </div>
      {note}
    </div>
  );
}

export function InvoiceReport({ id, appHref }: { id: string; appHref: string }) {
  const { pending, run, note } = useAction();
  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" className="btn-secondary !py-1 text-xs" disabled={pending} onClick={() => run(() => invoiceReportExpenses(id, appHref))} title="Draft invoices for the expenses marked Re-bill to Customer">
        <FileText className="h-3.5 w-3.5" /> Invoice to customer
      </button>
      {note}
    </span>
  );
}
