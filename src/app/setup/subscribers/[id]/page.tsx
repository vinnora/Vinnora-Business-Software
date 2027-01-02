import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { NotesForm, PlanForm, RefundCard, ResumeEmail, SuspendCard, TwoStepCard } from '@/components/platform/subscriber-actions';
import { StatusBadge } from '@/components/platform/status-badge';
import { APP_CATALOG } from '@/lib/app-catalog';
import { GRACE_DAYS, offerOf, selectionOf } from '@/lib/billing';
import { invoicesOf, refundsOf } from '@/lib/billing/invoices';
import { razorpayConfigured } from '@/lib/billing/razorpay';
import { formatDateIN, formatDateTimeIN, formatINR } from '@/lib/india';
import { industryOf } from '@/lib/industries';
import { requirePlatformAdmin, vinnoraOrgId } from '@/lib/platform/access';
import { getSubscriber } from '@/lib/platform/queries';
import { STATUS_INFO } from '@/lib/platform/status';
import { OFFERS, rupees, TERMS } from '@/lib/pricing';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Subscriber' };

type Props = { params: Promise<{ id: string }> };

export default function SubscriberPage(props: Props) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Subscriber {...props} />
    </Suspense>
  );
}

const IST = 'Asia/Kolkata';
/** YYYY-MM-DD in India, for the date field. */
const dateInput = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children || '—'}</dd>
    </div>
  );
}

const ACTION_LABEL: Record<string, string> = { suspended: 'Suspended', reactivated: 'Reactivated', plan: 'Plan set by hand', notes: 'Notes', 'founding-offer': 'Founding offer', 'two-step': 'Two-step sign-in reset', refund: 'Refund', email: 'Email' };
const count = (n: number) => n.toLocaleString('en-IN');

async function Subscriber({ params }: Props) {
  const { id } = await params;
  await requirePlatformAdmin();
  const s = await getSubscriber(id);
  if (!s) notFound();
  const { org, plan, apps, usage, sending } = s;
  const sub = org.subscription;
  const sel = selectionOf(sub);
  const term = TERMS.find((t) => t.months === sub?.months)?.label ?? (sub ? `${sub.months} months` : '—');
  const paidUntil = sub?.paidUntil ? new Date(sub.paidUntil) : null;
  const payments = [...(sub?.payments ?? [])].reverse();
  const [invoices, refunds] = await Promise.all([invoicesOf(org.id), refundsOf(org.id)]);
  const refundable = payments.map((p) => ({ id: p.paymentId, label: `${formatDateIN(p.paidAt, IST)}, ${rupees(p.amount)}`, amount: p.amount, refunded: (refunds.get(p.paymentId) ?? 0) / 100 })).filter((p) => p.id.startsWith('pay_') && p.refunded < p.amount);
  const log = [...(org.platform?.log ?? [])].reverse();
  const lastLogin = s.people.reduce<Date | null>((m, p) => (p.lastLoginAt && (!m || p.lastLoginAt > m) ? p.lastLoginAt : m), null);
  const overUsers = plan.limits.users !== null && usage.activeUsers > plan.limits.users;
  const offer = offerOf(sub, org.createdAt);
  const overContacts = plan.limits.contacts !== null && usage.contacts > plan.limits.contacts;
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Link href="/setup/subscribers" className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> Subscribers
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{org.name}</h1>
        <StatusBadge status={s.status} />
        <span className="text-sm text-muted">{STATUS_INFO[s.status].hint}</span>
      </div>

      <section className="card p-5">
        <h2 className="mb-3 font-semibold">Company</h2>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label="Workspace ID">
            <code className="select-all font-mono text-xs">{org.id}</code>
          </Fact>
          <Fact label="Legal name">{org.legalName}</Fact>
          <Fact label="GSTIN">{org.gstin}</Fact>
          <Fact label="PAN">{org.pan}</Fact>
          <Fact label="Address">{[org.address, org.city, org.pincode].filter(Boolean).join(', ')}</Fact>
          <Fact label="Industry">{industryOf(org.industry)?.label ?? org.industry}</Fact>
          <Fact label="Joined">{formatDateTimeIN(org.createdAt, IST)}</Fact>
          <Fact label="Last sign-in">{lastLogin ? formatDateTimeIN(lastLogin, IST) : 'Never'}</Fact>
          <Fact label="Sandboxes">{s.sandboxes.length ? s.sandboxes.map((b) => b.name).join(', ') : 'None'}</Fact>
        </dl>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="mb-3 font-semibold">Plan</h2>
          <dl className="grid gap-4 sm:grid-cols-2">
            <Fact label="Plan">{sub ? plan.name : `${plan.name} (from before plans)`}</Fact>
            <Fact label="Term">{term}</Fact>
            <Fact label="Apps">{apps.map((a) => APP_CATALOG[a].name).join(', ')}</Fact>
            <Fact label="Price a month">{s.monthly > 0 ? `${rupees(s.monthly)} before GST` : 'Free'}</Fact>
            <Fact label="Started">{sub?.startedAt ? formatDateIN(sub.startedAt, IST) : ''}</Fact>
            <Fact label="Paid until">
              {paidUntil ? (
                <span className={s.status === 'due' || s.status === 'expired' ? 'font-medium text-red-700' : ''}>
                  {formatDateIN(paidUntil, IST)}
                  {s.status === 'due' && ` (locks after ${GRACE_DAYS} grace days)`}
                </span>
              ) : (
                ''
              )}
            </Fact>
          </dl>
          {sub?.cancelled && (
            <p className="mt-4 rounded-md border border-line bg-gray-50 px-3 py-2 text-sm">
              Cancelled on {formatDateIN(sub.cancelled.at, IST)} by {sub.cancelled.by}
              {sub.cancelled.reason ? `: ${sub.cancelled.reason}` : '. No reason given.'}
            </p>
          )}
          {sub?.order && (
            <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Open checkout since {formatDateTimeIN(sub.order.createdAt, IST)}: {sub.order.apps.map((a) => APP_CATALOG[a as keyof typeof APP_CATALOG]?.name ?? a).join(" + ")}{sub.order.users ? `, ${sub.order.users} logins` : ""}, {sub.order.months === 12 ? 'yearly' : 'monthly'}, {rupees(sub.order.amount)} with GST. Not paid yet.
            </p>
          )}
        </section>

        <section className="card p-5">
          <h2 className="mb-3 font-semibold">Usage</h2>
          <dl className="grid gap-4 sm:grid-cols-2">
            <Fact label="Active users">
              <span className={overUsers ? 'font-medium text-red-700' : ''}>
                {usage.activeUsers}
                {plan.limits.users !== null ? ` of ${plan.limits.users}` : ' (no limit)'}
              </span>
            </Fact>
            <Fact label="Customers and contacts">
              <span className={overContacts ? 'font-medium text-red-700' : ''}>
                {usage.contacts.toLocaleString('en-IN')}
                {plan.limits.contacts !== null ? ` of ${plan.limits.contacts.toLocaleString('en-IN')}` : ' (no limit)'}
              </span>
            </Fact>
            <Fact label="Records in all">{usage.records.toLocaleString('en-IN')}</Fact>
            <Fact label="All users">{String(s.people.length)}</Fact>
            <Fact label="First-year discount">{offer ? `${OFFERS[offer].label}, ${Math.round(OFFERS[offer].discount * 100)}%${sub?.offer?.until ? ` until ${formatDateIN(sub.offer.until, IST)}` : ' (from the first payment)'}` : 'None'}</Fact>
            <Fact label="Emails from our address">
              {`${count(sending.emailToday)} of ${count(sending.limits.emailDay)} today, ${count(sending.emailMonth)} of ${count(sending.limits.emailMonth)} this month`}
            </Fact>
            <Fact label="Bounced or spam, 7 days">{`${count(sending.week.bounced)} bounced, ${count(sending.week.complained)} marked as spam, of ${count(sending.week.sent)}`}</Fact>
            <Fact label="AI readings this month">{`${count(sending.ai)} of ${count(sending.limits.aiMonth)}`}</Fact>
            <Fact label="AI tokens this month">{`${count(sending.tokensIn)} read, ${count(sending.tokensOut)} written`}</Fact>
          </dl>
          {sending.paused && <ResumeEmail orgId={org.id} why={sending.paused} />}
          <p className="mt-4 text-xs text-muted">Counts include sample data. The subscriber&apos;s own records are not shown here.</p>
        </section>
      </div>

      <SuspendCard orgId={org.id} name={org.name} suspended={org.platform?.suspended ?? null} own={org.id === vinnoraOrgId()} />
      <PlanForm key={`${sub?.plan}-${sub?.paidUntil}-${apps.join()}-${sub?.months}`} orgId={org.id} initial={{ plan: sel.plan, apps, months: sel.months, users: sel.users, paidUntil: paidUntil ? dateInput(paidUntil) : '' }} />

      <section className="card overflow-x-auto">
        <h2 className="px-5 pt-4 font-semibold">Users</h2>
        <table className="mt-2 w-full text-sm">
          <thead className="border-y border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-5 py-2.5">Name</th>
              <th className="px-4 py-2.5">Email</th>
              <th className="px-4 py-2.5">Phone</th>
              <th className="px-4 py-2.5">Profile</th>
              <th className="px-4 py-2.5">Last sign-in</th>
            </tr>
          </thead>
          <tbody>
            {s.people.map((u) => (
              <tr key={u.id} className={`border-b border-line last:border-0 ${u.isActive ? '' : 'text-muted'}`}>
                <td className="px-5 py-2">
                  {u.name}
                  {!u.isActive && <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs">Inactive</span>}
                </td>
                <td className="px-4 py-2">{u.email}</td>
                <td className="px-4 py-2">{u.phone || '—'}</td>
                <td className="px-4 py-2">{u.profile || '—'}</td>
                <td className="px-4 py-2 text-gray-600">{u.lastLoginAt ? formatDateTimeIN(u.lastLoginAt, IST) : 'Never'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {org.id !== vinnoraOrgId() && <TwoStepCard orgId={org.id} people={s.people.filter((p) => p.twoStep).map((p) => ({ id: p.id, name: p.name, email: p.email }))} />}

      <section className="card overflow-x-auto">
        <h2 className="px-5 pt-4 font-semibold">Payments</h2>
        {payments.length ? (
          <table className="mt-2 w-full text-sm">
            <thead className="border-y border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-5 py-2.5">Paid on</th>
                <th className="px-4 py-2.5">Plan</th>
                <th className="px-4 py-2.5 text-right">Amount with GST</th>
                <th className="px-4 py-2.5">Covers until</th>
                <th className="px-4 py-2.5">Razorpay payment</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.paymentId} className="border-b border-line last:border-0">
                  <td className="px-5 py-2">{formatDateTimeIN(p.paidAt, IST)}</td>
                  <td className="px-4 py-2">
                    {p.apps.map((a) => APP_CATALOG[a as keyof typeof APP_CATALOG]?.name ?? a).join(' + ')}
                    {p.users ? ` · ${p.users} login${p.users > 1 ? 's' : ''}` : ''} · {p.months === 12 ? 'Yearly' : p.months === 1 ? 'Monthly' : `${p.months} months`}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {rupees(p.amount)}
                    {refunds.has(p.paymentId) && <span className="block text-xs text-muted">{formatINR(refunds.get(p.paymentId)! / 100)} refunded</span>}
                  </td>
                  <td className="px-4 py-2">{formatDateIN(p.periodEnd, IST)}</td>
                  <td className="px-4 py-2 font-mono text-xs">{p.paymentId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="px-5 pb-5 pt-2 text-sm text-muted">No online payments yet.</p>
        )}
      </section>

      {refundable.length > 0 && razorpayConfigured() && <RefundCard key={refundable.map((p) => `${p.id}-${p.refunded}`).join()} orgId={org.id} name={org.name} payments={refundable} lastId={payments[0]?.paymentId ?? ''} />}

      {invoices.length > 0 && (
        <section className="card p-5">
          <h2 className="font-semibold">Invoices and credit notes</h2>
          <ul className="mt-2 divide-y divide-line text-sm">
            {invoices.map((i) => (
              <li key={i.id} className="flex flex-wrap gap-3 py-2">
                <Link href={`/print/plan-invoice/${i.id}`} className="font-medium text-el hover:underline">
                  {i.number}
                </Link>
                <span className="text-muted">{formatDateIN(i.issuedOn)}</span>
                <span className="flex-1">{i.kind === 'invoice' ? 'Tax invoice' : 'Credit note'}</span>
                <span className="tabular-nums">{formatINR(i.total / 100)}</span>
                <span className="text-muted">{i.emailedAt ? 'Emailed' : 'Not emailed yet'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <NotesForm key={org.platform?.notes ?? ''} orgId={org.id} initial={org.platform?.notes ?? ''} />

      <section className="card p-5">
        <h2 className="font-semibold">What Vinnora did</h2>
        {log.length ? (
          <ul className="mt-3 space-y-3">
            {log.map((e, i) => (
              <li key={`${e.at}-${i}`} className="text-sm">
                <span className="font-medium">{ACTION_LABEL[e.action] ?? e.action}</span>
                <span className="text-muted">
                  {' '}
                  · {formatDateTimeIN(e.at, IST)} · {e.by}
                </span>
                <span className="block text-gray-700">{e.detail}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-muted">Nothing yet. Suspensions, plans set by hand and note changes are listed here.</p>
        )}
      </section>
    </div>
  );
}
