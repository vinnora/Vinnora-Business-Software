import Link from 'next/link';
import { Suspense } from 'react';
import { Building2, Search } from 'lucide-react';
import { StatusBadge } from '@/components/platform/status-badge';
import { CheckPaymentsButton, FoundingOfferSwitch, ResolvePayment } from '@/components/platform/subscriber-actions';
import { foundingOfferState } from '@/lib/platform/offer';
import { APP_CATALOG } from '@/lib/app-catalog';
import { withinDays } from '@/lib/billing';
import { paymentsToCheck } from '@/lib/billing/activate';
import { documentsMissing, sellerProblems } from '@/lib/billing/invoices';
import { formatDateIN, formatDateTimeIN, formatINR } from '@/lib/india';
import { requirePlatformAdmin } from '@/lib/platform/access';
import { listSubscribers } from '@/lib/platform/queries';
import { isStatusKey, STATUS_INFO, STATUS_KEYS, type SubscriberStatus } from '@/lib/platform/status';
import { rupees } from '@/lib/pricing';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Subscribers' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function SubscribersPage(props: Props) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Subscribers {...props} />
    </Suspense>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

/**
 * Vinnora's back office: every subscriber's workspace with its plan, payment state and people.
 * Sandboxes are not listed; they are counted on their live workspace.
 */
async function Subscribers({ searchParams }: Props) {
  await requirePlatformAdmin();
  const sp = await searchParams;
  const q = one(sp.q).trim().toLowerCase();
  const filter = isStatusKey(one(sp.status)) ? (one(sp.status) as SubscriberStatus) : null;
  const [all, offer, toCheck, missing, seller] = await Promise.all([listSubscribers(), foundingOfferState(), paymentsToCheck(), documentsMissing(), sellerProblems()]);
  const waiting = missing.payments.length + missing.refunds.length;
  const count = (s: SubscriberStatus) => all.filter((o) => o.status === s).length;
  const rows = all.filter((o) => (!filter || o.status === filter) && (!q || `${o.name} ${o.legalName ?? ''} ${o.gstin ?? ''} ${o.city ?? ''} ${o.id}`.toLowerCase().includes(q)));
  const tiles = [
    { label: 'Workspaces', value: String(all.length), tone: 'text-gray-900' },
    { label: 'Paying', value: String(count('active') + count('due')), tone: 'text-emerald-700' },
    { label: 'Monthly value', value: rupees(all.reduce((s, o) => s + o.monthly, 0)), tone: 'text-emerald-700', hint: 'Before GST' },
    { label: 'Free', value: String(count('free')), tone: 'text-sky-700' },
    { label: 'On trial', value: String(count('trial')), tone: 'text-violet-700' },
    { label: 'Need attention', value: String(count('due') + count('awaiting') + count('expired')), tone: 'text-amber-700', hint: 'Renewal due, awaiting payment or expired' },
    { label: 'Suspended', value: String(count('suspended')), tone: 'text-red-700' },
  ];
  const href = (status: SubscriberStatus | null) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (status) p.set('status', status);
    const s = p.toString();
    return s ? `/setup/subscribers?${s}` : '/setup/subscribers';
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-el text-white">
          <Building2 className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-2xl font-semibold">Subscribers</h1>
          <p className="text-sm text-muted">Every company on Vinnora: its plan, payments and people. Only administrators of Vinnora&apos;s own workspace see this.</p>
        </div>
      </div>

      <FoundingOfferSwitch open={offer.open} closedNote={offer.open ? null : `Closed by ${offer.by} on ${formatDateIN(offer.at)}.`} />

      <section className={`card p-4 ${toCheck.length || seller.length ? 'border-amber-300 bg-amber-50' : ''}`}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Payments and invoices</h2>
            <p className="text-sm text-muted">
              {toCheck.length ? `${toCheck.length} payment${toCheck.length === 1 ? ' needs' : 's need'} a look.` : 'Every payment is matched to a plan.'}
              {waiting ? ` ${waiting} invoice${waiting === 1 ? ' or credit note is' : 's or credit notes are'} still to be issued.` : ''}
            </p>
          </div>
          <CheckPaymentsButton />
        </div>
        {seller.length > 0 && (
          <p className="mt-3 text-sm text-amber-900">
            Vinnora can&apos;t issue GST invoices yet. Missing: {seller.join(', ')}. Fill in{' '}
            <Link href="/profile/company" className="underline">
              Company Details
            </Link>
            ; invoices waiting are then issued by the hourly check.
          </p>
        )}
        {toCheck.length > 0 && (
          <ul className="mt-3 divide-y divide-amber-200 text-sm">
            {toCheck.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <span className="font-medium">{formatINR(p.amountPaise / 100)}</span>
                  {p.orgId && (
                    <>
                      {' · '}
                      <Link href={`/setup/subscribers/${p.orgId}`} className="text-el hover:underline">
                        {p.org ?? 'Deleted workspace'}
                      </Link>
                    </>
                  )}
                  <span className="text-muted"> · {formatDateTimeIN(p.createdAt)}</span> <code className="select-all font-mono text-xs text-muted">{p.paymentId}</code>
                  <span className="block text-amber-900">{p.problem}</span>
                </div>
                <ResolvePayment id={p.id} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-7">
        {tiles.map((t) => (
          <div key={t.label} className="card p-4" title={t.hint}>
            <div className="text-xs font-medium uppercase tracking-wide text-muted">{t.label}</div>
            <div className={`mt-1 text-2xl font-semibold ${t.tone}`}>{t.value}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <form action="/setup/subscribers" className="relative w-full max-w-xs">
          {filter && <input type="hidden" name="status" value={filter} />}
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input name="q" defaultValue={q} placeholder="Company, GSTIN, city or workspace ID" className="field-input pl-8" aria-label="Search subscribers" />
        </form>
        <div className="flex flex-wrap gap-1.5 text-sm">
          <Link href={href(null)} className={`rounded-full px-3 py-1 ${filter ? 'bg-gray-100 text-gray-700 hover:bg-gray-200' : 'bg-el text-white'}`}>
            All {all.length}
          </Link>
          {STATUS_KEYS.filter((s) => count(s) > 0 || s === filter).map((s) => (
            <Link key={s} href={href(s)} className={`rounded-full px-3 py-1 ${filter === s ? 'bg-el text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>
              {STATUS_INFO[s].label} {count(s)}
            </Link>
          ))}
        </div>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5">Company</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">Plan</th>
              <th className="px-4 py-2.5">Paid until</th>
              <th className="px-4 py-2.5 text-right">Users</th>
              <th className="px-4 py-2.5">Last sign-in</th>
              <th className="px-4 py-2.5">Joined</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => {
              const ending = o.paidUntil && (o.status === 'active' || o.status === 'due' || o.status === 'expired') && withinDays(o.paidUntil, 7);
              return (
                <tr key={o.id} className="border-b border-line last:border-0 hover:bg-gray-50">
                  <td className="px-4 py-2">
                    <Link href={`/setup/subscribers/${o.id}`} className="font-medium text-el hover:underline">
                      {o.name}
                    </Link>
                    <span className="block text-xs text-muted">{[o.city, o.gstin].filter(Boolean).join(' · ') || 'No GSTIN'}</span>
                  </td>
                  <td className="px-4 py-2">
                    <StatusBadge status={o.status} />
                  </td>
                  <td className="px-4 py-2">
                    {o.plan.name}
                    {o.monthly > 0 && <span className="text-muted"> · {rupees(o.monthly)}/mo</span>}
                    <span className="block text-xs text-muted">{o.apps.map((a) => APP_CATALOG[a].name).join(', ')}</span>
                  </td>
                  <td className={`px-4 py-2 ${ending ? 'font-medium text-red-700' : 'text-gray-600'}`}>{o.paidUntil ? formatDateIN(o.paidUntil) : '—'}</td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {o.activeUsers}
                    <span className="text-muted"> / {o.plan.limits.users ?? '∞'}</span>
                  </td>
                  <td className="px-4 py-2 text-gray-600">{o.lastLoginAt ? formatDateTimeIN(o.lastLoginAt) : 'Never'}</td>
                  <td className="px-4 py-2 text-gray-600">{formatDateIN(o.createdAt)}</td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-muted">
                  {all.length ? 'No subscriber matches.' : 'No subscribers yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">Paid-until dates in red end within 7 days or have already ended.</p>
    </div>
  );
}
