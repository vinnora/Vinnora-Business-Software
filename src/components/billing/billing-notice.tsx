import Link from 'next/link';
import { billingState, formatDay, GRACE_DAYS, withinDays } from '@/lib/billing';
import type { Subscription } from '@/lib/db/schema';

/**
 * A week before a paid term or trial ends and after cancelling (administrators), and while it has ended but
 * the apps are still open, or open to read only (everyone).
 */
export function BillingNotice({ subscription, isAdmin }: { subscription: Subscription | null | undefined; isAdmin: boolean }) {
  const s = billingState(subscription);
  if (s.kind === 'unpaid' && s.readUntil) {
    return (
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900" role="status">
        <p className="min-w-0 flex-1">
          Your plan has ended. You can open and export your data until {formatDay(s.readUntil)}, but not change it. {isAdmin ? '' : 'Ask your administrator to pay for the plan.'}
        </p>
        {isAdmin && (
          <Link href="/profile/plan/checkout" className="btn-primary !bg-red-700">
            Pay for your plan
          </Link>
        )}
      </div>
    );
  }
  const ends = s.kind === 'active' ? s.paidUntil : s.kind === 'trial' ? s.trialEnds : null;
  if (ends && subscription?.cancelled) {
    if (!isAdmin) return null;
    return (
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white px-4 py-3 text-sm" role="status">
        <p className="min-w-0 flex-1">Your plan is cancelled and ends on {formatDay(ends)}.</p>
        <Link href="/profile/plan#cancel" className="btn-secondary">
          Keep my plan
        </Link>
      </div>
    );
  }
  if (ends && s.kind === 'trial' && isAdmin && withinDays(ends, GRACE_DAYS)) {
    return (
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white px-4 py-3 text-sm" role="status">
        <p className="min-w-0 flex-1">Your free trial ends on {formatDay(ends)}. Pay for your plan to keep your apps open.</p>
        <Link href="/profile/plan/checkout" className="btn-secondary">
          Pay for your plan
        </Link>
      </div>
    );
  }
  if (s.kind === 'active' && isAdmin && withinDays(s.paidUntil, GRACE_DAYS)) {
    return (
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white px-4 py-3 text-sm" role="status">
        <p className="min-w-0 flex-1">Your plan runs until {formatDay(s.paidUntil)}. Renew it to keep your apps open; it doesn&apos;t renew by itself.</p>
        <Link href="/profile/plan/checkout" className="btn-secondary">
          Renew
        </Link>
      </div>
    );
  }
  if (s.kind !== 'due') return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
      <p className="min-w-0 flex-1">
        Your plan ended on {formatDay(s.paidUntil)}. {isAdmin ? `Renew by ${formatDay(s.lockOn)} to keep using your apps.` : `Ask your administrator to renew it by ${formatDay(s.lockOn)}.`}
      </p>
      {isAdmin && (
        <Link href="/profile/plan/checkout" className="btn-primary !bg-amber-700">
          Renew now
        </Link>
      )}
    </div>
  );
}
