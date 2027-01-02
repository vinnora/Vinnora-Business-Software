/**
 * Emails to a subscriber's administrators about their plan: 14, 7 and 1 days before a trial or a paid term
 * ends, once when it has ended, and when a payment did not go through. Server-only.
 */
import { and, eq, isNull, isNotNull, sql } from 'drizzle-orm';
import { emailConfigured, sendEmail } from '@/lib/automation/senders';
import { billingState, formatDay, GRACE_DAYS, READ_DAYS } from '@/lib/billing';
import { getDb } from '@/lib/db';
import { billingCounters, billingOrders, orgs, profiles, users, type Subscription } from '@/lib/db/schema';
import { appUrl } from '@/lib/env';
import { formatINR } from '@/lib/india';
import { reportError } from '@/lib/ops/report';
import { vinnoraOrgId } from '@/lib/platform/access';
import { CONTACT_EMAIL } from '@/lib/pricing';
import { changeSubscription } from './activate';

const MAX_TO = 5;
const DAY = 86400_000;
const STAGES = [1, 7, 14];
/** An end longer ago than this is not news any more. */
const LATE_DAYS = 7;

/** The active administrators of a workspace. */
export async function adminEmails(orgId: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db
    .select({ email: users.email })
    .from(users)
    .innerJoin(profiles, eq(profiles.id, users.profileId))
    .where(and(eq(users.orgId, orgId), eq(users.isActive, true), sql`${profiles.systemPermissions} ->> 'customizeApplication' = 'true'`))
    .orderBy(users.createdAt)
    .limit(MAX_TO);
  return rows.map((r) => r.email);
}

const payLink = () => (appUrl() ? `${appUrl()}/profile/plan/checkout` : 'Profile → Subscription Plan');
const send = (to: string[], subject: string, lines: string[], key: string) =>
  sendEmail({ org: null, fromName: 'Vinnora', replyTo: CONTACT_EMAIL, to, subject, text: ['Hello,', '', ...lines, '', `Questions? Reply to this email.`].join('\n'), key }).catch((e) => ({ status: 'failed' as const, message: String(e) }));

/** The reminder a subscription should get now, or null. Each stage is sent once for each end. */
export function reminderFor(sub: Subscription | null, now = Date.now()): { end: string; stage: number; subject: string; lines: string[] } | null {
  if (!sub) return null;
  const s = billingState(sub, now);
  const trial = sub.status === 'trial';
  const end = s.kind === 'trial' ? s.trialEnds : s.kind === 'active' || s.kind === 'due' ? s.paidUntil : s.kind === 'unpaid' && s.reason !== 'new' ? (trial ? new Date(sub.trialEnds ?? 0) : s.paidUntil) : undefined;
  if (!end) return null;
  const left = (end.getTime() - now) / DAY;
  const stage = left <= 0 ? 0 : STAGES.find((d) => left <= d);
  if (stage === undefined || left < -LATE_DAYS) return null;
  // Whoever cancelled is told when it ends, and not asked to renew before.
  if (sub.cancelled && stage > 0) return null;
  const iso = end.toISOString();
  if (sub.reminded?.end === iso && sub.reminded.stage <= stage) return null;
  const what = trial ? 'free trial' : 'plan';
  const on = formatDay(end);
  if (stage > 0) {
    const days = Math.max(1, Math.round(left));
    return {
      end: iso,
      stage,
      subject: `Your Vinnora ${what} ends on ${on}`,
      lines: [
        `Your ${what} ends in ${days} day${days === 1 ? '' : 's'}, on ${on}. It does not renew by itself.`,
        '',
        `To keep your apps open, ${trial ? 'pay for' : 'renew'} your plan here: ${payLink()}`,
        '',
        `${trial ? 'After that' : `After that your apps stay open for ${GRACE_DAYS} more days. Then`} you can still open and export your data for ${READ_DAYS} days, but not change it.`,
      ],
    };
  }
  const readUntil = s.kind === 'unpaid' ? s.readUntil : undefined;
  return {
    end: iso,
    stage,
    subject: `Your Vinnora ${what} has ended`,
    lines: [
      `Your ${what} ended on ${on}${sub.cancelled ? ', as you asked' : ''}.`,
      '',
      s.kind === 'due' ? `Your apps stay open until ${formatDay(s.lockOn)}. Renew before then to carry on without a break: ${payLink()}` : `You can open and export your data until ${readUntil ? formatDay(readUntil) : 'your plan is paid'}, but not change it. To use your apps again, pay for your plan: ${payLink()}`,
    ],
  };
}

/** Sends the reminders that are due. Returns how many went out. */
export async function sendReminders(now = Date.now()): Promise<number> {
  if (!emailConfigured()) return 0;
  const db = await getDb();
  const rows = await db.select({ id: orgs.id, sub: orgs.subscription, platform: orgs.platform }).from(orgs).where(and(isNull(orgs.parentOrgId), isNotNull(orgs.subscription)));
  let sent = 0;
  for (const o of rows) {
    if (o.id === vinnoraOrgId() || o.platform?.suspended || !reminderFor(o.sub, now)) continue;
    try {
      // Claimed first, on the subscription as it is now: another server, or a payment just made, is seen.
      let due: ReturnType<typeof reminderFor> = null;
      let before: Subscription['reminded'];
      await changeSubscription(o.id, (sub) => {
        due = reminderFor(sub, now);
        before = sub?.reminded;
        return due ? { ...sub!, reminded: { end: due.end, stage: due.stage } } : sub!;
      });
      const mail = due as ReturnType<typeof reminderFor>;
      const to = mail ? await adminEmails(o.id) : [];
      if (!mail || !to.length) continue;
      const r = await send(to, mail.subject, mail.lines, `plan-end/${o.id}/${mail.end}/${mail.stage}`);
      if (r.status === 'done') sent++;
      if (r.status !== 'failed') continue;
      reportError('billing', r.message, 'plan reminder', { org: o.id });
      // Tried again at the next check.
      await changeSubscription(o.id, (sub) => ({ ...sub!, reminded: before }));
    } catch (e) {
      reportError('billing', e, 'plan reminder', { org: o.id });
    }
  }
  return sent;
}

/** A payment for one of our checkouts failed: its administrators are told once, however often they try again. */
export async function paymentFailed(p: { id: string; order_id?: string | null; amount?: number; error_description?: string | null }): Promise<boolean> {
  if (!p.order_id || !emailConfigured()) return false;
  const db = await getDb();
  const [order] = await db.select().from(billingOrders).where(eq(billingOrders.razorpayOrderId, p.order_id)).limit(1);
  if (!order || order.status === 'paid') return false;
  const [first] = await db.insert(billingCounters).values({ key: `failed/${p.order_id}`, last: 1 }).onConflictDoNothing().returning({ key: billingCounters.key });
  if (!first) return false;
  const to = await adminEmails(order.orgId);
  if (!to.length) return false;
  const why = String(p.error_description ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const r = await send(
    to,
    'Your payment to Vinnora did not go through',
    [`A payment of ${formatINR(order.amount)} for your Vinnora plan did not go through.${why ? ` The reason given: ${why}` : ''}`, '', 'Your plan has not changed. If money left your account, your bank returns it.', '', `Try again here: ${payLink()}`, '', 'If you have paid since, there is nothing to do.'],
    `pay-failed/${p.order_id}`,
  );
  if (r.status === 'failed') reportError('billing', r.message, 'payment failed email', { org: order.orgId });
  return r.status === 'done';
}
