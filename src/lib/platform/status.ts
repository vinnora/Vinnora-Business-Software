/**
 * Where a subscriber's workspace stands, as Vinnora's staff see it in the subscriber console:
 * suspension first, then what its plan and payments say (src/lib/billing.ts). Client-safe.
 */
import { billingState } from '@/lib/billing';
import type { PlatformState, Subscription } from '@/lib/db/schema';

export type SubscriberStatus = 'suspended' | 'active' | 'trial' | 'due' | 'awaiting' | 'expired' | 'free' | 'legacy';

export const STATUS_KEYS: SubscriberStatus[] = ['active', 'trial', 'due', 'awaiting', 'expired', 'free', 'legacy', 'suspended'];
export const isStatusKey = (k: unknown): k is SubscriberStatus => typeof k === 'string' && (STATUS_KEYS as string[]).includes(k);

/** Universal colour codes: green is fine, amber needs a look, red is stopped, grey is free or old. */
export const STATUS_INFO: Record<SubscriberStatus, { label: string; hint: string; badge: string }> = {
  active: { label: 'Active', hint: 'Paid and inside its term', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  trial: { label: 'On free trial', hint: 'Chose a paid plan at sign-up; apps open until the trial ends', badge: 'bg-violet-50 text-violet-700 ring-violet-200' },
  due: { label: 'Renewal due', hint: 'Term ended; still open for the grace days', badge: 'bg-amber-50 text-amber-800 ring-amber-200' },
  awaiting: { label: 'Awaiting payment', hint: 'Chose a paid plan before free trials existed, or the trial ended, and has not paid', badge: 'bg-amber-50 text-amber-800 ring-amber-200' },
  expired: { label: 'Expired', hint: 'Term and grace days are over, or it was cancelled; apps are locked', badge: 'bg-red-50 text-red-700 ring-red-200' },
  free: { label: 'Free', hint: 'On the free plan', badge: 'bg-sky-50 text-sky-700 ring-sky-200' },
  legacy: { label: 'No end date', hint: 'From before online payment: never locks', badge: 'bg-gray-100 text-gray-700 ring-gray-200' },
  suspended: { label: 'Suspended', hint: 'Stopped by Vinnora: nobody can sign in', badge: 'bg-red-600 text-white ring-red-600' },
};

export function subscriberStatus(sub: Subscription | null | undefined, platform: PlatformState | null | undefined, now = Date.now()): SubscriberStatus {
  if (platform?.suspended) return 'suspended';
  const s = billingState(sub, now);
  if (s.kind === 'unpaid') return s.reason === 'expired' || s.reason === 'cancelled' ? 'expired' : 'awaiting';
  return s.kind;
}

/** Statuses that bring in money now: counted in the monthly value. */
export const isPaying = (s: SubscriberStatus) => s === 'active' || s === 'due';
