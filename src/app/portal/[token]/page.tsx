import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { openPortalToken, sharePath } from '@/lib/crm/share-link';
import { listAllRecords, RecordError, type RecordView } from '@/lib/data/records';
import { financeOf } from '@/lib/finance/settings';
import { adminContext, num, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatINR, formatMoney } from '@/lib/india';
import { RETURNABLE_STATUSES } from '@/lib/inventory/portal-returns';
import { portalNewTicket, portalTicketReply } from '@/lib/service/public-actions';
import { PortalWork } from '@/components/service/portal-work';

export const metadata: Metadata = { title: 'Your account', robots: { index: false, follow: false } };

/** A customer's own page: quotations, orders, invoices with pay links, credit notes and documents to sign. */
export default function PortalPage(props: PageProps<'/portal/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-96 w-full max-w-3xl animate-pulse rounded-xl bg-gray-100" />}>
      <Portal {...props} />
    </Suspense>
  );
}

const OPEN_INVOICE = (r: RecordView) => r.values.status !== 'Draft' && r.values.status !== 'Cancelled';

async function Portal({ params }: PageProps<'/portal/[token]'>) {
  const { token } = await params;
  await connection();
  const opened = await openPortalToken(token);
  if (!opened || !financeOf(opened.cu.org.settings).portal.enabled) notFound();
  const org = opened.cu.org;
  // Read as an administrator so every document of this customer shows, whoever owns it.
  const cu = (await adminContext(org.id)) ?? opened.cu;
  const of = async (object: string, extra: { field: string; operator: 'notEquals'; value: string }[] = []) => {
    try {
      return (await listAllRecords(cu, object, { filters: [{ field: 'customer', operator: 'equals', value: opened.customerId }, ...extra], sortField: 'createdAt', sortDir: 'desc' }, 200)).records;
    } catch (e) {
      if (e instanceof RecordError) return [];
      throw e;
    }
  };
  const notDraft = [{ field: 'status', operator: 'notEquals' as const, value: 'Draft' }];
  const [invoices, orders, quotes, credits, signs, returns] = await Promise.all([of('Invoice', notDraft), of('SalesOrder', notDraft), of('Quotation', notDraft), of('CreditNote', notDraft), of('SignRequest', notDraft), of('ReturnOrder', [{ field: 'status', operator: 'notEquals' as const, value: 'Cancelled' }])]);
  const open = invoices.filter(OPEN_INVOICE);
  const outstanding = open.reduce((s, r) => s + Math.max(0, num(r.values.balanceDue)) * (num(r.values.exchangeRate) || 1), 0);
  const codes = new Map((await rawRecords(org.id, 'Currency')).map((c) => [c.id, str(c.data.code)]));
  const money = (r: RecordView, n: unknown) => formatMoney(n, codes.get(str(r.values.currency)) || 'INR');

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto w-full max-w-3xl space-y-4">
        <header className="card p-5">
          <p className="text-sm text-muted">{org.legalName || org.name}</p>
          <h1 className="text-xl font-semibold">{opened.customerName}</h1>
          <p className="mt-2 text-sm">
            Outstanding: <b className="tabular-nums">{formatINR(outstanding)}</b>
          </p>
        </header>

        <Section title="Invoices" empty="No invoices yet.">
          {open.map((r) => {
            const due = Math.max(0, num(r.values.balanceDue));
            return (
              <Row
                key={r.id}
                href={sharePath('Invoice', r.id)}
                name={str(r.values.name)}
                date={r.values.invoiceDate}
                amount={money(r, r.values.grandTotal)}
                status={due > 0 ? `${money(r, due)} due${r.values.dueDate ? ` by ${formatDateIN(r.values.dueDate)}` : ''}` : 'Paid'}
                action={due > 0 ? { href: `${sharePath('Invoice', r.id)}/pay`, label: 'Pay now' } : undefined}
              />
            );
          })}
        </Section>
        <Section title="Orders" empty="No orders yet.">
          {orders.map((r) => (
            <Row
              key={r.id}
              href={sharePath('SalesOrder', r.id)}
              name={str(r.values.name)}
              date={r.values.orderDate}
              amount={money(r, r.values.grandTotal)}
              status={str(r.values.status)}
              action={/^https:\/\//.test(str(r.values.trackingLink)) ? { href: str(r.values.trackingLink), label: 'Track' } : undefined}
              extra={RETURNABLE_STATUSES.includes(str(r.values.status)) ? { href: `/portal/${token}/return/${r.id}`, label: 'Return items' } : undefined}
            />
          ))}
        </Section>
        <Section title="Quotations" empty="No quotations yet.">
          {quotes.map((r) => (
            <Row
              key={r.id}
              href={sharePath('Quotation', r.id)}
              name={str(r.values.name)}
              date={r.values.quoteDate}
              amount={money(r, r.values.grandTotal)}
              status={str(r.values.status)}
              action={r.values.status === 'Sent' ? { href: sharePath('Quotation', r.id), label: 'Review & accept' } : undefined}
            />
          ))}
        </Section>
        <PortalWork token={token} orgId={org.id} customerId={opened.customerId} newTicket={portalNewTicket.bind(null, token)} reply={portalTicketReply.bind(null, token)} />
        {returns.length > 0 && (
          <Section title="Returns" empty="">
            {returns.map((r) => (
              <Row key={r.id} href={`/portal/${token}/returns/${r.id}`} name={str(r.values.name)} date={r.values.requestDate} status={`${str(r.values.reason)} · ${str(r.values.status)}`} action={['Requested', 'Approved'].includes(str(r.values.status)) ? { href: `/portal/${token}/returns/${r.id}`, label: 'Return label' } : undefined} />
            ))}
          </Section>
        )}
        {credits.length > 0 && (
          <Section title="Credit notes" empty="">
            {credits.map((r) => (
              <Row key={r.id} name={str(r.values.name)} date={r.values.noteDate} amount={money(r, r.values.total)} status={`${str(r.values.reason)} · ${str(r.values.status)}`} />
            ))}
          </Section>
        )}
        {signs.length > 0 && (
          <Section title="Documents to sign" empty="">
            {signs.map((r) => (
              <Row
                key={r.id}
                name={str(r.values.name)}
                date={r.values.sentOn ?? r.values.createdAt}
                status={str(r.values.status)}
                action={str(r.values.documentUrl).startsWith('https://') && r.values.status !== 'Signed' ? { href: str(r.values.documentUrl), label: 'Open to sign' } : undefined}
              />
            ))}
          </Section>
        )}
        <p className="text-center text-xs text-muted">This page is private to you. Please don’t share its address.</p>
      </div>
    </main>
  );
}

function Section({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section className="card overflow-hidden">
      <h2 className="border-b border-line px-5 py-3 font-semibold">{title}</h2>
      {children.length ? <ul className="divide-y divide-line">{children}</ul> : <p className="px-5 py-4 text-sm text-muted">{empty}</p>}
    </section>
  );
}

function Row({ href, name, date, amount, status, action, extra }: { href?: string; name: string; date?: unknown; amount?: string; status: string; action?: { href: string; label: string }; extra?: { href: string; label: string } }) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
      <div className="min-w-0 flex-1">
        {href ? (
          <a href={href} className="font-medium text-el hover:underline">
            {name}
          </a>
        ) : (
          <span className="font-medium">{name}</span>
        )}
        <p className="text-xs text-muted">{[date ? formatDateIN(date) : '', status].filter(Boolean).join(' · ')}</p>
      </div>
      {amount && <span className="tabular-nums">{amount}</span>}
      {extra && (
        <a href={extra.href} className="btn-secondary !py-1">
          {extra.label}
        </a>
      )}
      {action && (
        <a href={action.href} className="btn-primary !py-1" rel="noreferrer">
          {action.label}
        </a>
      )}
    </li>
  );
}
