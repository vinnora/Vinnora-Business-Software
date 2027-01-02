import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { listAllRecords } from '@/lib/data/records';
import { financeOf } from '@/lib/finance/settings';
import { gstSummary, ledgerMovements, type AccountRow, type GstLine } from '@/lib/finance/statements';
import { round2 } from '@/lib/finance/system';
import { dateFromToday, formatDateIN, formatINR } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Statements' };

export default function StatementsPage(props: PageProps<'/app/[app]/statements'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Statements {...props} />
    </Suspense>
  );
}

const VIEWS = [
  { key: 'pl', label: 'Profit & Loss' },
  { key: 'bs', label: 'Balance Sheet' },
  { key: 'tb', label: 'Trial Balance' },
  { key: 'gst', label: 'GST Summary' },
  { key: 'sales', label: 'Invoice Analysis' },
] as const;
type View = (typeof VIEWS)[number]['key'];

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const money = (n: number) => formatINR(n);
/** Start of the Indian financial year (1 April) that contains `day`. */
const fyStart = (day: string) => {
  const [y, m] = day.split('-').map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
};

async function Statements({ params, searchParams }: PageProps<'/app/[app]/statements'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'LedgerAccount').read || !objectAccess(cu, 'JournalLine').read) notFound();
  const today = dateFromToday(cu.org.timezone);
  const view: View = VIEWS.some((v) => v.key === sp.view) ? (sp.view as View) : 'pl';
  const to = isDay(sp.to) ? sp.to : today;
  const from = isDay(sp.from) ? sp.from : fyStart(to);
  const basis = sp.basis === 'cash' || sp.basis === 'accrual' ? sp.basis : financeOf(cu.org.settings).taxBasis;
  const base = `/app/${app}`;
  const q = (o: Record<string, string>) => `${base}/statements?${new URLSearchParams({ view, from, to, ...(view === 'gst' ? { basis } : {}), ...o })}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Financial Statements</h1>
          <p className="text-sm text-muted">From posted journal entries. Click an account to see its entries.</p>
        </div>
        <form className="flex flex-wrap items-end gap-2" action={`${base}/statements`}>
          <input type="hidden" name="view" value={view} />
          {view === 'gst' && <input type="hidden" name="basis" value={basis} />}
          {view !== 'bs' && (
            <label className="text-xs">
              <span className="mb-1 block font-medium">From</span>
              <input type="date" name="from" defaultValue={from} className="field-input !py-1" />
            </label>
          )}
          <label className="text-xs">
            <span className="mb-1 block font-medium">{view === 'bs' ? 'As of' : 'To'}</span>
            <input type="date" name="to" defaultValue={to} className="field-input !py-1" />
          </label>
          <button className="btn-secondary !py-1.5">Show</button>
        </form>
      </div>
      <nav aria-label="Statements" className="flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <Link key={v.key} href={`${base}/statements?${new URLSearchParams({ view: v.key, from, to })}`} className={`rounded-full px-3 py-1 text-sm ${view === v.key ? 'bg-el text-white' : 'bg-white text-gray-700 ring-1 ring-line hover:bg-gray-50'}`}>
            {v.label}
          </Link>
        ))}
      </nav>
      {view === 'gst' ? (
        <Gst cu={cu} from={from} to={to} basis={basis} base={base} q={q} />
      ) : view === 'sales' ? (
        <InvoiceAnalysis cu={cu} from={from} to={to} base={base} />
      ) : (
        <Ledgers cu={cu} view={view} from={from} to={to} base={base} />
      )}
    </div>
  );
}

type CU = Awaited<ReturnType<typeof requireUser>>;

async function Ledgers({ cu, view, from, to, base }: { cu: CU; view: Exclude<View, 'gst' | 'sales'>; from: string; to: string; base: string }) {
  const rows = await ledgerMovements(cu, view === 'bs' ? '' : from, to);
  if (!rows.length) {
    return (
      <div className="card p-6 text-sm text-muted">
        No ledger accounts yet. Load the India accounting setup from Settings → Accounting &amp; Payments, or add accounts to the Chart of Accounts.
      </div>
    );
  }
  const acc = (r: AccountRow) => (
    <Link href={`${base}/LedgerAccount/${r.id}`} className="hover:underline">
      {r.code && <span className="mr-2 font-mono text-xs text-muted">{r.code}</span>}
      {r.name}
    </Link>
  );

  if (view === 'tb') {
    const dr = round2(rows.reduce((s, r) => s + r.debit, 0));
    const cr = round2(rows.reduce((s, r) => s + r.credit, 0));
    const off = round2(rows.reduce((s, r) => s + r.opening, 0));
    return (
      <div className="card overflow-x-auto">
        {off !== 0 && (
          <p className="border-b border-line bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
            Opening balances are out by {drcr(off)}. Correct them under Settings → Accounting &amp; Payments → Opening balances.
          </p>
        )}
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-muted">
            <tr>
              <th className="px-4 py-2">Account</th>
              <th className="px-4 py-2">Group</th>
              <th className="px-4 py-2 text-right">Opening</th>
              <th className="px-4 py-2 text-right">Debit</th>
              <th className="px-4 py-2 text-right">Credit</th>
              <th className="px-4 py-2 text-right">Closing</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line tabular-nums">
            {rows
              .filter((r) => r.opening || r.debit || r.credit)
              .map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-1.5">{acc(r)}</td>
                  <td className="px-4 py-1.5 text-muted">{r.group}</td>
                  <td className="px-4 py-1.5 text-right">{drcr(r.opening)}</td>
                  <td className="px-4 py-1.5 text-right">{r.debit ? money(r.debit) : ''}</td>
                  <td className="px-4 py-1.5 text-right">{r.credit ? money(r.credit) : ''}</td>
                  <td className="px-4 py-1.5 text-right font-medium">{drcr(r.closing)}</td>
                </tr>
              ))}
          </tbody>
          <tfoot className="border-t-2 border-gray-900 font-semibold tabular-nums">
            <tr>
              <td className="px-4 py-2" colSpan={3}>
                Total {Math.abs(dr - cr) < 0.01 ? '· balanced' : `· out by ${money(Math.abs(dr - cr))}`}
              </td>
              <td className="px-4 py-2 text-right">{money(dr)}</td>
              <td className="px-4 py-2 text-right">{money(cr)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    );
  }

  const by = (g: string) => rows.filter((r) => r.group === g);
  if (view === 'pl') {
    const income = by('Income').map((r) => ({ r, v: round2(r.credit - r.debit) }));
    const expense = by('Expenses').map((r) => ({ r, v: round2(r.debit - r.credit) }));
    const ti = round2(income.reduce((s, x) => s + x.v, 0));
    const te = round2(expense.reduce((s, x) => s + x.v, 0));
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <Block title="Income" rows={income} acc={acc} total={ti} />
        <Block title="Expenses" rows={expense} acc={acc} total={te} />
        <div className="card flex items-center justify-between p-5 lg:col-span-2">
          <span className="font-semibold">{ti - te >= 0 ? 'Net profit' : 'Net loss'}</span>
          <span className={`text-xl font-semibold tabular-nums ${ti - te >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{money(Math.abs(ti - te))}</span>
        </div>
      </div>
    );
  }

  // Balance sheet as of `to`: profit not yet closed to equity shows as its own line.
  const assets = by('Assets').map((r) => ({ r, v: r.closing }));
  const liabilities = by('Liabilities').map((r) => ({ r, v: -r.closing }));
  const equity = by('Equity').map((r) => ({ r, v: -r.closing }));
  const profit = round2(-(by('Income').reduce((s, r) => s + r.closing, 0) + by('Expenses').reduce((s, r) => s + r.closing, 0)));
  const ta = round2(assets.reduce((s, x) => s + x.v, 0));
  const tl = round2(liabilities.reduce((s, x) => s + x.v, 0));
  const tq = round2(equity.reduce((s, x) => s + x.v, 0) + profit);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Block title={`Assets as of ${formatDateIN(to)}`} rows={assets} acc={acc} total={ta} />
      <div className="space-y-4">
        <Block title="Liabilities" rows={liabilities} acc={acc} total={tl} />
        <Block title="Equity" rows={equity} acc={acc} total={tq} extra={{ label: 'Profit & loss to date (not yet closed)', value: profit }} />
        <div className="card flex items-center justify-between p-4 text-sm font-semibold">
          <span>Liabilities + equity</span>
          <span className="tabular-nums">
            {money(round2(tl + tq))} {Math.abs(round2(tl + tq) - ta) < 0.01 ? '' : <span className="text-red-700">(differs by {money(Math.abs(round2(tl + tq) - ta))})</span>}
          </span>
        </div>
      </div>
    </div>
  );
}

const drcr = (n: number) => (Math.abs(n) < 0.005 ? '' : `${formatINR(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`);

function Block({ title, rows, acc, total, extra }: { title: string; rows: { r: AccountRow; v: number }[]; acc: (r: AccountRow) => React.ReactNode; total: number; extra?: { label: string; value: number } }) {
  const shown = rows.filter((x) => Math.abs(x.v) >= 0.005);
  return (
    <section className="card overflow-hidden">
      <h2 className="border-b border-line px-4 py-2.5 font-semibold">{title}</h2>
      <table className="w-full text-sm">
        <tbody className="divide-y divide-line tabular-nums">
          {shown.map(({ r, v }) => (
            <tr key={r.id}>
              <td className="px-4 py-1.5">{acc(r)}</td>
              <td className="px-4 py-1.5 text-right">{money(v)}</td>
            </tr>
          ))}
          {extra && Math.abs(extra.value) >= 0.005 && (
            <tr>
              <td className="px-4 py-1.5 italic">{extra.label}</td>
              <td className="px-4 py-1.5 text-right">{money(extra.value)}</td>
            </tr>
          )}
          {!shown.length && !extra && (
            <tr>
              <td className="px-4 py-3 text-muted" colSpan={2}>
                Nothing posted.
              </td>
            </tr>
          )}
        </tbody>
        <tfoot className="border-t-2 border-gray-900 font-semibold tabular-nums">
          <tr>
            <td className="px-4 py-2">Total</td>
            <td className="px-4 py-2 text-right">{money(total)}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

async function Gst({ cu, from, to, basis, base, q }: { cu: CU; from: string; to: string; basis: 'accrual' | 'cash'; base: string; q: (o: Record<string, string>) => string }) {
  const g = await gstSummary(cu, from, to, basis);
  const t = g.totals;
  const tax = (l: GstLine) => l.cgst + l.sgst + l.igst;
  const table = (title: string, lines: GstLine[]) => (
    <section className="card overflow-x-auto">
      <h2 className="border-b border-line px-4 py-2.5 font-semibold">
        {title} <span className="text-sm font-normal text-muted">({lines.length})</span>
      </h2>
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-left text-xs text-muted">
          <tr>
            <th className="px-4 py-2">Document</th>
            <th className="px-4 py-2">Party</th>
            <th className="px-4 py-2">{basis === 'cash' ? 'Paid on' : 'Date'}</th>
            <th className="px-4 py-2 text-right">Taxable</th>
            <th className="px-4 py-2 text-right">CGST</th>
            <th className="px-4 py-2 text-right">SGST</th>
            <th className="px-4 py-2 text-right">IGST</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line tabular-nums">
          {lines.map((l, i) => (
            <tr key={`${l.id}-${i}`}>
              <td className="px-4 py-1.5">
                <Link href={`${base}/${l.object}/${l.id}`} className="text-el hover:underline">
                  {l.name}
                </Link>
                {l.share < 0.999 && <span className="ml-1 text-xs text-muted">({Math.round(l.share * 100)}% paid)</span>}
              </td>
              <td className="px-4 py-1.5">{l.party}</td>
              <td className="px-4 py-1.5">{formatDateIN(l.date)}</td>
              <td className="px-4 py-1.5 text-right">{money(l.taxable)}</td>
              <td className="px-4 py-1.5 text-right">{l.cgst ? money(l.cgst) : ''}</td>
              <td className="px-4 py-1.5 text-right">{l.sgst ? money(l.sgst) : ''}</td>
              <td className="px-4 py-1.5 text-right">{l.igst ? money(l.igst) : ''}</td>
            </tr>
          ))}
          {!lines.length && (
            <tr>
              <td colSpan={7} className="px-4 py-3 text-muted">
                None in this period.
              </td>
            </tr>
          )}
        </tbody>
        {lines.length > 0 && (
          <tfoot className="border-t-2 border-gray-900 font-semibold tabular-nums">
            <tr>
              <td className="px-4 py-2" colSpan={3}>
                Total tax {money(round2(lines.reduce((s, l) => s + tax(l), 0)))}
              </td>
              <td className="px-4 py-2 text-right">{money(round2(lines.reduce((s, l) => s + l.taxable, 0)))}</td>
              <td className="px-4 py-2 text-right">{money(round2(lines.reduce((s, l) => s + l.cgst, 0)))}</td>
              <td className="px-4 py-2 text-right">{money(round2(lines.reduce((s, l) => s + l.sgst, 0)))}</td>
              <td className="px-4 py-2 text-right">{money(round2(lines.reduce((s, l) => s + l.igst, 0)))}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </section>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Basis:</span>
        {(['accrual', 'cash'] as const).map((b) => (
          <Link key={b} href={q({ basis: b })} className={`rounded-full px-3 py-1 ${basis === b ? 'bg-el text-white' : 'bg-white ring-1 ring-line'}`}>
            {b === 'accrual' ? 'Invoice date (accrual)' : 'When paid (cash)'}
          </Link>
        ))}
      </div>
      <div className={`grid gap-3 ${t.rcmTax ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>
        <Kpi label="Outward taxable value" value={money(t.outTaxable)} />
        <Kpi label="Output tax" value={money(t.outTax)} hint={t.creditTax ? `less ${money(t.creditTax)} on credit notes` : undefined} />
        {t.rcmTax !== 0 && <Kpi label="Reverse charge to pay" value={money(t.rcmTax)} hint="In cash, not from credit" />}
        <Kpi label="Input tax credit" value={money(t.itc)} />
        <Kpi label={t.net >= 0 ? 'Net GST payable' : 'Net GST credit'} value={money(Math.abs(t.net))} />
      </div>
      <section className="card overflow-x-auto">
        <h2 className="border-b border-line px-4 py-2.5 font-semibold">By GSTR-3B box</h2>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-muted">
            <tr>
              <th className="px-4 py-2">Box</th>
              <th className="px-4 py-2">What goes there</th>
              <th className="px-4 py-2 text-right">Taxable</th>
              <th className="px-4 py-2 text-right">IGST</th>
              <th className="px-4 py-2 text-right">CGST</th>
              <th className="px-4 py-2 text-right">SGST</th>
              <th className="px-4 py-2 text-right">Tax</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line tabular-nums">
            {g.boxes.map((b) => (
              <tr key={b.box}>
                <td className="whitespace-nowrap px-4 py-1.5 font-medium">{b.box}</td>
                <td className="px-4 py-1.5">{b.label}</td>
                <td className="px-4 py-1.5 text-right">{money(b.taxable)}</td>
                <td className="px-4 py-1.5 text-right">{money(b.igst)}</td>
                <td className="px-4 py-1.5 text-right">{money(b.cgst)}</td>
                <td className="px-4 py-1.5 text-right">{money(b.sgst)}</td>
                <td className="px-4 py-1.5 text-right">{money(b.tax)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {g.unplaced.length > 0 && (
        <p className="card border-l-4 border-l-amber-500 p-4 text-sm">
          Shown as IGST because the other party has no GSTIN or state on record: {g.unplaced.slice(0, 10).join(', ')}
          {g.unplaced.length > 10 ? ` and ${g.unplaced.length - 10} more` : ''}. Add it to the vendor or customer to split the tax into CGST and SGST where it applies.
        </p>
      )}
      {table('Outward supplies (invoices)', g.outward)}
      {table('Credit notes', g.credits)}
      {g.reverse.length > 0 && table('Purchases under reverse charge (tax you pay)', g.reverse)}
      {table('Inward supplies (vendor bills, input tax credit)', g.inward)}
      <p className="text-xs text-muted">
        Vendor bills record GST as one amount, shown under IGST. Check figures against your GSTR-2B before filing. The return box for each tax is on the Taxes list.
      </p>
    </div>
  );
}

/** Invoices issued in the period: totals, by status, by month, top customers and what is still owed by age. */
async function InvoiceAnalysis({ cu, from, to, base }: { cu: CU; from: string; to: string; base: string }) {
  if (!objectAccess(cu, 'Invoice').read) return <p className="card p-6 text-muted">You don&apos;t have access to invoices.</p>;
  const { records } = await listAllRecords(
    cu,
    'Invoice',
    {
      filters: [
        { field: 'invoiceDate', operator: 'greaterOrEqual', value: from },
        { field: 'invoiceDate', operator: 'lessOrEqual', value: to },
      ],
      sortField: 'invoiceDate',
      sortDir: 'asc',
    },
    5000,
  );
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const rate = (v: Record<string, unknown>) => n(v.exchangeRate) || 1;
  const all = records.filter((r) => r.values.invoiceType !== 'Proforma' && String(r.values.invoiceDate ?? '') >= from && String(r.values.invoiceDate ?? '') <= to);
  const issued = all.filter((r) => r.values.status !== 'Draft' && r.values.status !== 'Cancelled');
  const inr = (r: (typeof all)[number], f: string) => n(r.values[f]) * rate(r.values);
  const invoiced = round2(issued.reduce((s, r) => s + inr(r, 'grandTotal'), 0));
  const collected = round2(issued.reduce((s, r) => s + inr(r, 'amountReceived') + inr(r, 'tdsDeducted'), 0));
  const open = issued.filter((r) => n(r.values.balanceDue) > 0.5);
  const outstanding = round2(open.reduce((s, r) => s + inr(r, 'balanceDue'), 0));
  const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1);
  const dso = invoiced > 0 ? Math.round((outstanding / invoiced) * days) : 0;

  const group = <K extends string>(list: typeof all, key: (r: (typeof all)[number]) => K, value: (r: (typeof all)[number]) => number) => {
    const m = new Map<K, { count: number; total: number }>();
    for (const r of list) {
      const k = key(r);
      const g = m.get(k) ?? { count: 0, total: 0 };
      g.count++;
      g.total = round2(g.total + value(r));
      m.set(k, g);
    }
    return m;
  };
  const byStatus = [...group(all, (r) => String(r.values.status ?? 'Draft'), (r) => inr(r, 'grandTotal'))].sort((a, b) => b[1].total - a[1].total);
  const byMonth = [...group(issued, (r) => String(r.values.invoiceDate).slice(0, 7), (r) => inr(r, 'grandTotal'))];
  const paidByMonth = group(issued, (r) => String(r.values.invoiceDate).slice(0, 7), (r) => inr(r, 'amountReceived') + inr(r, 'tdsDeducted'));
  const byCustomer = [...group(issued, (r) => (r.refNames.customer || 'No customer') as string, (r) => inr(r, 'grandTotal'))].sort((a, b) => b[1].total - a[1].total).slice(0, 10);
  const ageOf = (r: (typeof all)[number]) => {
    const due = String(r.values.dueDate || r.values.invoiceDate || '');
    const d = due ? Math.floor((Date.parse(to) - Date.parse(due)) / 86400000) : 0;
    return d <= 0 ? 'Not yet due' : d <= 30 ? '1–30 days' : d <= 60 ? '31–60 days' : d <= 90 ? '61–90 days' : 'Over 90 days';
  };
  const AGES = ['Not yet due', '1–30 days', '31–60 days', '61–90 days', 'Over 90 days'] as const;
  const aging = group(open, ageOf, (r) => inr(r, 'balanceDue'));
  const maxMonth = Math.max(1, ...byMonth.map(([, g]) => g.total));
  const maxCustomer = Math.max(1, ...byCustomer.map(([, g]) => g.total));
  const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const bar = (v: number, max: number, cls = 'bg-el') => (
    <span className="block h-2 rounded-full bg-gray-100">
      <span className={`block h-2 rounded-full ${cls}`} style={{ width: `${Math.max(1, (v / max) * 100)}%` }} />
    </span>
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Kpi label="Invoiced" value={money(invoiced)} hint={`${issued.length} invoice${issued.length === 1 ? '' : 's'} issued`} />
        <Kpi label="Collected" value={money(collected)} hint={invoiced ? `${Math.round((collected / invoiced) * 100)}% of invoiced` : undefined} />
        <Kpi label="Still owed" value={money(outstanding)} hint={`${open.length} open invoice${open.length === 1 ? '' : 's'}`} />
        <Kpi label="Days sales outstanding" value={String(dso)} hint="Outstanding ÷ invoiced × days in the period" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card overflow-x-auto">
          <h2 className="border-b border-line px-4 py-2.5 font-semibold">By status</h2>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-line tabular-nums">
              {byStatus.map(([s, g]) => (
                <tr key={s}>
                  <td className="px-4 py-1.5">
                    <Link href={`${base}/Invoice?${new URLSearchParams({ status: s })}`} className="text-el hover:underline">
                      {s}
                    </Link>
                  </td>
                  <td className="px-4 py-1.5 text-right text-muted">{g.count}</td>
                  <td className="px-4 py-1.5 text-right">{money(g.total)}</td>
                </tr>
              ))}
              {!byStatus.length && (
                <tr>
                  <td className="px-4 py-3 text-muted">No invoices in this period.</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
        <section className="card overflow-x-auto">
          <h2 className="border-b border-line px-4 py-2.5 font-semibold">Still owed, by age</h2>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-line tabular-nums">
              {AGES.map((a) => {
                const g = aging.get(a);
                return (
                  <tr key={a}>
                    <td className="w-32 px-4 py-1.5">{a}</td>
                    <td className="px-4 py-1.5">{g ? bar(g.total, Math.max(1, outstanding), a === 'Not yet due' ? 'bg-emerald-500' : 'bg-amber-500') : null}</td>
                    <td className="px-4 py-1.5 text-right text-muted">{g?.count ?? 0}</td>
                    <td className="px-4 py-1.5 text-right">{money(g?.total ?? 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
        <section className="card overflow-x-auto">
          <h2 className="border-b border-line px-4 py-2.5 font-semibold">By month</h2>
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-muted">
              <tr>
                <th className="px-4 py-2">Month</th>
                <th className="px-4 py-2" />
                <th className="px-4 py-2 text-right">Invoiced</th>
                <th className="px-4 py-2 text-right">Collected</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {byMonth.map(([m, g]) => (
                <tr key={m}>
                  <td className="w-28 px-4 py-1.5">{monthLabel(m)}</td>
                  <td className="px-4 py-1.5">{bar(g.total, maxMonth)}</td>
                  <td className="px-4 py-1.5 text-right">{money(g.total)}</td>
                  <td className="px-4 py-1.5 text-right">{money(paidByMonth.get(m)?.total ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card overflow-x-auto">
          <h2 className="border-b border-line px-4 py-2.5 font-semibold">Top customers</h2>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-line tabular-nums">
              {byCustomer.map(([c, g]) => (
                <tr key={c}>
                  <td className="max-w-48 truncate px-4 py-1.5">{c}</td>
                  <td className="px-4 py-1.5">{bar(g.total, maxCustomer)}</td>
                  <td className="px-4 py-1.5 text-right text-muted">{g.count}</td>
                  <td className="px-4 py-1.5 text-right">{money(g.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
      <p className="text-xs text-muted">Amounts in rupees at each invoice&apos;s exchange rate. Proforma, draft and cancelled invoices are left out of the totals; drafts and cancelled ones are counted under By status.</p>
    </div>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}
