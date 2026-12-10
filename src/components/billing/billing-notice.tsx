import Link from 'next/link';
import { billingState, formatDay, GRACE_DAYS, withinDays } from '@/lib/billing';
import type { Subscription } from '@/lib/db/schema';

/** A week before a paid term ends (administrators), and while it has ended but the apps are still open (everyone). */
export function BillingNotice({ subscription, isAdmin }: { subscription: Subscription | null | undefined; isAdmin: boolean }) {
  const s = billingState(subscription);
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
