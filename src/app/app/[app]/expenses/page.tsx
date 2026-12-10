import { ViewSwitch } from '@/components/shell/view-switch';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { after } from 'next/server';
import { Suspense } from 'react';
import { sql } from 'drizzle-orm';
import { Plus } from 'lucide-react';
import { BillCapture } from '@/components/finance/bill-capture';
import { InvoiceReport, ReimburseReport, ReportBuilder, ReviewReport, SubmitReport } from '@/components/finance/expense-review';
import { requireUser } from '@/lib/auth/current';
import { siteOrigin } from '@/lib/crm/share-link';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { aiConfigured } from '@/lib/finance/capture/ai';
import { inboundPath } from '@/lib/finance/capture/inbound';
import { kickBillQueue } from '@/lib/finance/capture/process';
import { claimTotals, managesExpenses, receiptFiles, type ReceiptFile } from '@/lib/finance/expenses';
import { employeeOf } from '@/lib/finance/rules';
import { isId, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Expense Review' };

export default function ExpensesPage(props: PageProps<'/app/[app]/expenses'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Expenses {...props} />
    </Suspense>
  );
}

const STATUS_STYLE: Record<string, string> = {
  Draft: 'bg-gray-100 text-gray-700',
  Submitted: 'bg-blue-100 text-blue-800',
  Approved: 'bg-emerald-100 text-emerald-800',
  Rejected: 'bg-red-100 text-red-700',
  Reimbursed: 'bg-violet-100 text-violet-800',
};
const STATUSES = ['Draft', 'Submitted', 'Approved', 'Rejected', 'Reimbursed'];

const inList = (field: string, ids: string[]) => (ids.length ? sql`${records.data}->>${field} in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})` : sql`false`);

async function Expenses({ params, searchParams }: PageProps<'/app/[app]/expenses'>) {
  const { app } = await params;
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const cu = await requireUser();
  if (!objectAccess(cu, 'Expense').read) notFound();
  const orgId = cu.org.id;
  const base = `/app/${app}`;
  const finance = managesExpenses(cu);
  const me = await employeeOf(orgId, cu.user.id);

  // My expenses not yet in a report, and receipts still being read.
  const mine = me
    ? await rawRecords(orgId, 'Expense', sql`(${records.data}->>'employee' = ${me.id} or (${records.ownerId} = ${cu.user.id} and coalesce(${records.data}->>'employee', '') = '')) and coalesce(${records.data}->>'claim', '') = ''`, 300)
    : await rawRecords(orgId, 'Expense', sql`${records.ownerId} = ${cu.user.id} and coalesce(${records.data}->>'claim', '') = ''`, 300);
  const reading = await rawRecords(
    orgId,
    'CapturedDocument',
    sql`${records.ownerId} = ${cu.user.id} and ${records.data}->>'kind' = 'Expense Receipt' and ${records.data}->>'status' in ('Queued', 'Reading', 'Needs Review', 'Failed')`,
    50,
  );
  if (reading.some((d) => d.data.status === 'Queued' || d.data.status === 'Reading')) {
    const origin = await siteOrigin();
    after(() => kickBillQueue(orgId, origin));
  }

  // The people whose reports I see: everyone for finance, else me and the people reporting to me.
  const team = me ? await rawRecords(orgId, 'Employee', sql`${records.data}->>'manager' = ${me.id}`, 500) : [];
  const allEmployees = finance ? await rawRecords(orgId, 'Employee', sql`true`, 2000) : [...(me ? [me] : []), ...team];
  const empName = new Map(allEmployees.map((e) => [e.id, e.name]));
  const scopeIds = finance ? null : allEmployees.map((e) => e.id);

  // Reports in view, filtered by employee, status and period.
  const emp = isId(one('emp')) && (finance || scopeIds?.includes(one('emp'))) ? one('emp') : '';
  const status = STATUSES.includes(one('status')) ? one('status') : '';
  const from = /^\d{4}-\d{2}-\d{2}$/.test(one('from')) ? one('from') : '';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(one('to')) ? one('to') : '';
  const conds = [
    scopeIds ? inList('employee', scopeIds) : sql`true`,
    emp ? sql`${records.data}->>'employee' = ${emp}` : sql`true`,
    status ? sql`${records.data}->>'status' = ${status}` : sql`true`,
    from ? sql`coalesce(${records.data}->>'submittedOn', ${records.createdAt}::date::text) >= ${from}` : sql`true`,
    to ? sql`coalesce(${records.data}->>'submittedOn', ${records.createdAt}::date::text) <= ${to}` : sql`true`,
  ];
  const claims = await rawRecords(orgId, 'ExpenseClaim', sql.join(conds, sql` and `), 1000);
  // Waiting for me: submitted reports I approve.
  const pendingConds = finance ? sql`true` : sql`(${records.data}->>'approver' = ${cu.user.id} or ${inList('employee', team.map((t) => t.id))})`;
  const toApprove = (await rawRecords(orgId, 'ExpenseClaim', sql`${records.data}->>'status' = 'Submitted' and ${pendingConds}`, 100)).filter((c) => !me || c.data.employee !== me.id || finance);
  const toPay = finance ? await rawRecords(orgId, 'ExpenseClaim', sql`${records.data}->>'status' = 'Approved'`, 100) : [];
  const myReports = me ? claims.filter((c) => c.data.employee === me.id).slice(0, 20) : [];

  const claimIds = [...new Set([...claims, ...toApprove, ...toPay].map((c) => c.id))];
  const lines = await rawRecords(orgId, 'Expense', inList('claim', claimIds), 5000);
  const byClaim = new Map<string, RawRecord[]>();
  for (const l of lines) byClaim.set(str(l.data.claim), [...(byClaim.get(str(l.data.claim)) ?? []), l]);
  const totals = (id: string) => claimTotals(byClaim.get(id) ?? []);
  const files = await receiptFiles(orgId, toApprove.flatMap((c) => byClaim.get(c.id) ?? []));
  const canInvoice = objectAccess(cu, 'Invoice').create;

  // Overview: per employee, count and amount by status.
  const overview = new Map<string, Record<string, { n: number; amt: number }>>();
  for (const c of claims) {
    const k = str(c.data.employee);
    const row = overview.get(k) ?? {};
    const s = str(c.data.status) || 'Draft';
    row[s] = { n: (row[s]?.n ?? 0) + 1, amt: (row[s]?.amt ?? 0) + totals(c.id).total };
    overview.set(k, row);
  }
  const inbound = finance ? `${await siteOrigin()}${inboundPath(orgId, 'expenses')}` : null;
  const q = (o: Record<string, string>) => `${base}/expenses?${new URLSearchParams(Object.fromEntries(Object.entries({ emp, status, from, to, ...o }).filter(([, v]) => v)))}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2">
          <div>
          <h1 className="text-2xl font-semibold">Expense Review</h1>
          <p className="text-sm text-muted">Add receipts, group them into a report for approval, and review your team&apos;s reports with each receipt beside it.</p>
          </div>
          <ViewSwitch />
        </div>
        <div className="flex gap-2 text-sm">
          {objectAccess(cu, 'Expense').create && (
            <Link className="btn-secondary" href={`${base}/Expense/new`}>
              <Plus className="h-4 w-4" /> Expense by hand
            </Link>
          )}
          <Link className="btn-secondary" href={`${base}/ExpenseClaim`}>
            All reports
          </Link>
        </div>
      </div>

      {!me && (
        <p className="card border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Your user isn&apos;t linked to an employee record, so expenses can&apos;t be reported in your name. Ask HR to set &ldquo;Vinnora User&rdquo; on your employee record.
        </p>
      )}

      {/* Waiting for my approval */}
      {toApprove.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold">Waiting for your approval ({toApprove.length})</h2>
          {toApprove.map((c) => {
            const items = byClaim.get(c.id) ?? [];
            const t = totals(c.id);
            return (
              <article key={c.id} className="card overflow-hidden">
                <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line px-4 py-3">
                  <Link href={`${base}/ExpenseClaim/${c.id}`} className="font-semibold text-el hover:underline">
                    {c.name}
                  </Link>
                  <span className="text-sm">{empName.get(str(c.data.employee)) ?? ''}</span>
                  <span className="text-sm text-muted">{str(c.data.purpose)}</span>
                  <span className="ml-auto text-sm tabular-nums">
                    {formatINR(t.total)} · {t.count} expense{t.count === 1 ? '' : 's'}
                    {t.toReimburse !== t.total ? ` · ${formatINR(t.toReimburse)} to reimburse` : ''}
                  </span>
                </header>
                {str(c.data.reviewNotes) && <p className="border-b border-line bg-gray-50 px-4 py-2 text-sm">Note from {empName.get(str(c.data.employee)) ?? 'the employee'}: {str(c.data.reviewNotes)}</p>}
                <ul className="divide-y divide-line">
                  {items.map((e) => (
                    <li key={e.id} className="grid gap-3 p-4 md:grid-cols-[1fr_320px]">
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                        <Fact label="Date" value={formatDateIN(e.data.expenseDate)} />
                        <Fact label="Category" value={str(e.data.category)} />
                        <Fact label="Amount" value={formatINR(Number(e.data.amount) || 0)} />
                        <Fact label="Paid to" value={str(e.data.merchant)} />
                        <Fact label="Paid by" value={str(e.data.paidBy) || 'Employee (to reimburse)'} />
                        <Fact label="GST" value={Number(e.data.gstAmount) ? `${formatINR(Number(e.data.gstAmount))}${str(e.data.vendorGstin) ? ` · ${str(e.data.vendorGstin)}` : ''}` : ''} />
                        {str(e.data.description) && (
                          <div className="col-span-full">
                            <dt className="text-xs text-muted">Details</dt>
                            <dd>{str(e.data.description)}</dd>
                          </div>
                        )}
                        {e.data.rebillToCustomer === true && (
                          <div className="col-span-full text-xs text-blue-800">Re-bill to customer{isId(e.data.invoice) ? ' · invoiced' : ''}</div>
                        )}
                      </dl>
                      <Receipt file={files.get(e.id)} link={str(e.data.billCopy)} />
                    </li>
                  ))}
                  {!items.length && <li className="p-4 text-sm text-muted">This report has no expenses.</li>}
                </ul>
                <footer className="border-t border-line bg-gray-50 px-4 py-3">
                  <ReviewReport id={c.id} appHref={base} />
                </footer>
              </article>
            );
          })}
        </section>
      )}

      {/* Approved, to pay */}
      {toPay.length > 0 && (
        <section className="card overflow-x-auto">
          <h2 className="border-b border-line px-4 py-2.5 font-semibold">Approved, to reimburse ({toPay.length})</h2>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-line">
              {toPay.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2">
                    <Link href={`${base}/ExpenseClaim/${c.id}`} className="text-el hover:underline">
                      {c.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2">{empName.get(str(c.data.employee)) ?? ''}</td>
                  <td className="px-4 py-2 text-muted">{formatDateIN(c.data.approvedOn)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatINR(totals(c.id).toReimburse)}</td>
                  <td className="px-4 py-2">
                    <ReimburseReport id={c.id} appHref={base} canInvoice={canInvoice && (byClaim.get(c.id) ?? []).some((e) => e.data.rebillToCustomer === true && !isId(e.data.invoice))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Add receipts */}
      {objectAccess(cu, 'Expense').create && (
        <section className="space-y-2">
          <h2 className="font-semibold">Add receipts</h2>
          {!aiConfigured() && (
            <p className="text-xs text-muted">AI reading is not set up on this server (ANTHROPIC_API_KEY): receipts are kept, and you fill in the amount yourself.</p>
          )}
          <BillCapture kind="receipt" />
          {inbound ? (
            <details className="card p-4 text-sm">
              <summary className="cursor-pointer font-medium">Let employees email their receipts</summary>
              <p className="mt-2">
                Create an email alias such as expenses@yourcompany.in with an inbound email service (Postmark, SendGrid Inbound Parse, Mailgun) and have it post emails to this
                address. Receipts emailed from an employee&apos;s work or personal email (as on their employee record) become their expenses.
              </p>
              <code className="mt-2 block break-all rounded bg-gray-100 p-2 text-xs">{inbound}</code>
              <p className="mt-1 text-xs text-muted">Keep this address private: anyone who has it can add receipts in an employee&apos;s name.</p>
            </details>
          ) : (
            <p className="text-xs text-muted">You can also email receipts from your work email to your company&apos;s expenses address, if your admin has set one up.</p>
          )}
          {reading.length > 0 && (
            <ul className="card divide-y divide-line text-sm">
              {reading.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
                  <span className="font-medium">{str(d.data.fileName) || d.name}</span>
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs">{str(d.data.status)}</span>
                  {str(d.data.message) && <span className="text-xs text-muted">{str(d.data.message).split('\n')[0]}</span>}
                  {isId(d.data.expense) && (
                    <Link href={`${base}/Expense/${str(d.data.expense)}`} className="ml-auto text-xs text-el hover:underline">
                      Check the expense
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* My unreported expenses */}
      {me && (
        <section className="card space-y-3 p-4">
          <h2 className="font-semibold">Your expenses not in a report ({mine.length})</h2>
          {mine.length ? (
            <ReportBuilder
              appHref={base}
              expenses={mine
                .sort((a, b) => str(a.data.expenseDate).localeCompare(str(b.data.expenseDate)))
                .map((e) => ({
                  id: e.id,
                  name: e.name,
                  date: formatDateIN(e.data.expenseDate),
                  category: str(e.data.category),
                  merchant: str(e.data.merchant) || str(e.data.description),
                  amount: formatINR(Number(e.data.amount) || 0),
                  href: `${base}/Expense/${e.id}`,
                }))}
            />
          ) : (
            <p className="text-sm text-muted">Nothing to report. Add receipts above, or an expense by hand.</p>
          )}
        </section>
      )}

      {/* My reports */}
      {myReports.length > 0 && (
        <section className="card overflow-x-auto">
          <h2 className="border-b border-line px-4 py-2.5 font-semibold">Your reports</h2>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-line">
              {myReports.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2">
                    <Link href={`${base}/ExpenseClaim/${c.id}`} className="text-el hover:underline">
                      {c.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2">{str(c.data.purpose)}</td>
                  <td className="px-4 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[str(c.data.status)] ?? ''}`}>{str(c.data.status)}</span>
                    {c.data.status === 'Rejected' && str(c.data.approverComments) && <span className="ml-2 text-xs text-red-700">{str(c.data.approverComments)}</span>}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatINR(totals(c.id).total)}</td>
                  <td className="px-4 py-2 text-right">{(c.data.status === 'Draft' || c.data.status === 'Rejected') && <SubmitReport id={c.id} appHref={base} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Overview by employee, period and status */}
      <section className="card overflow-x-auto">
        <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="font-semibold">{finance ? 'All reports' : team.length ? 'Your team' : 'Overview'}</h2>
          <form className="flex flex-wrap items-end gap-2 text-xs" action={`${base}/expenses`}>
            {allEmployees.length > 1 && (
              <label>
                <span className="mb-1 block font-medium">Employee</span>
                <select name="emp" defaultValue={emp} className="field-input !py-1">
                  <option value="">Everyone</option>
                  {allEmployees
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label>
              <span className="mb-1 block font-medium">Status</span>
              <select name="status" defaultValue={status} className="field-input !py-1">
                <option value="">Any</option>
                {STATUSES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="mb-1 block font-medium">From</span>
              <input type="date" name="from" defaultValue={from} className="field-input !py-1" />
            </label>
            <label>
              <span className="mb-1 block font-medium">To</span>
              <input type="date" name="to" defaultValue={to} className="field-input !py-1" />
            </label>
            <button className="btn-secondary !py-1.5">Show</button>
          </form>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-muted">
            <tr>
              <th className="px-4 py-2">Employee</th>
              {STATUSES.map((s) => (
                <th key={s} className="px-4 py-2 text-right">
                  <Link href={q({ status: s })} className="hover:underline">
                    {s}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line tabular-nums">
            {[...overview.entries()]
              .sort((a, b) => (empName.get(a[0]) ?? '').localeCompare(empName.get(b[0]) ?? ''))
              .map(([e, row]) => (
                <tr key={e}>
                  <td className="px-4 py-1.5">
                    <Link href={q({ emp: e })} className="text-el hover:underline">
                      {empName.get(e) ?? 'Unknown'}
                    </Link>
                  </td>
                  {STATUSES.map((s) => (
                    <td key={s} className="px-4 py-1.5 text-right">
                      {row[s] ? (
                        <>
                          {formatINR(row[s].amt)} <span className="text-xs text-muted">({row[s].n})</span>
                        </>
                      ) : (
                        <span className="text-muted">–</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            {!overview.size && (
              <tr>
                <td colSpan={STATUSES.length + 1} className="px-4 py-3 text-muted">
                  No reports{emp || status || from || to ? ' match these filters' : ' yet'}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {finance && claims.some((c) => (byClaim.get(c.id) ?? []).some((e) => e.data.rebillToCustomer === true && !isId(e.data.invoice)) && c.data.status !== 'Rejected') && (
          <div className="border-t border-line px-4 py-3 text-sm">
            <p className="mb-2 font-medium">Expenses to re-bill to customers</p>
            <ul className="space-y-1">
              {claims
                .filter((c) => c.data.status !== 'Rejected' && (byClaim.get(c.id) ?? []).some((e) => e.data.rebillToCustomer === true && !isId(e.data.invoice)))
                .slice(0, 20)
                .map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2">
                    <Link href={`${base}/ExpenseClaim/${c.id}`} className="text-el hover:underline">
                      {c.name}
                    </Link>
                    <span className="text-muted">{empName.get(str(c.data.employee)) ?? ''}</span>
                    {canInvoice && <InvoiceReport id={c.id} appHref={base} />}
                  </li>
                ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="truncate">{value}</dd>
    </div>
  );
}

/** The receipt beside the expense: the image, or the PDF in a frame. */
function Receipt({ file, link }: { file?: ReceiptFile; link: string }) {
  if (!file) {
    return link ? (
      <a href={link} target="_blank" rel="noreferrer" className="grid h-40 place-items-center rounded-lg border border-dashed border-line text-sm text-el hover:underline">
        Open the receipt
      </a>
    ) : (
      <div className="grid h-40 place-items-center rounded-lg border border-dashed border-line text-sm text-red-700">No receipt attached</div>
    );
  }
  const src = `/api/files/${file.id}`;
  return (
    <a href={src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-line bg-gray-50" title={`Open ${file.fileName}`}>
      {file.contentType === 'application/pdf' ? (
        <iframe src={`${src}#toolbar=0&view=FitH`} title={file.fileName} className="pointer-events-none h-72 w-full" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={`Receipt ${file.fileName}`} className="max-h-72 w-full object-contain" />
      )}
    </a>
  );
}
