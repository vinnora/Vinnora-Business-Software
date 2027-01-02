'use server';

/**
 * What Vinnora's staff can do to a subscriber's workspace from the subscriber console: suspend and
 * reactivate it, set its plan without a payment (a trial, an offline payment, a goodwill extension)
 * and keep notes. Every action checks the caller is an administrator of Vinnora's own workspace and
 * is written to the workspace's log. Suspension and plan changes also go to the subscriber's own audit
 * trail, as "Vinnora staff" (the staffer's name is in the details, never their email).
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { APP_KEYS, isAppKey, type AppKey } from '@/lib/app-catalog';
import { audit, type AuditEntry } from '@/lib/audit/log';
import { billingState } from '@/lib/billing';
import { createRefund, fetchPayment, razorpayConfigured, type RazorpayRefund } from '@/lib/billing/razorpay';
import { reconcile, takeRefund } from '@/lib/billing/settle';
import { getDb } from '@/lib/db';
import { withLock } from '@/lib/db/lock';
import { clearLimit, limitKey } from '@/lib/auth/limits';
import { endSessions } from '@/lib/auth/session';
import { removeTwoStep, tellUser } from '@/lib/auth/two-step';
import { billingPayments, billingRefunds, orgs, users, type PlatformEvent, type PlatformState, type Subscription } from '@/lib/db/schema';
import { formatDateIN } from '@/lib/india';
import { appsLabel, isPlanKey, planOf, quote, subscribedApps, TERM_MONTHS, TERMS } from '@/lib/pricing';
import { reportError } from '@/lib/ops/report';
import { resumeEmail } from '@/lib/ops/usage';
import { platformAdmin, vinnoraOrgId } from './access';

export type Result = { ok: true; message: string } | { ok: false; error: string };

type Admin = Awaited<ReturnType<typeof platformAdmin>>;
type OrgRow = typeof orgs.$inferSelect;
const LOG_KEPT = 50;
const IST = 'Asia/Kolkata';

class ConsoleError extends Error {}

const logged = (platform: PlatformState | null, cu: Admin, action: PlatformEvent['action'], detail: string): PlatformEvent[] =>
  [...(platform?.log ?? []), { at: new Date().toISOString(), by: `${cu.user.name} (${cu.user.email})`, action, detail }].slice(-LOG_KEPT);

/** "Growth · CRM + Finance · Yearly · paid until 31/03/2027" */
function describe(sub: Subscription | null): string {
  if (!sub) return 'no plan (from before plans)';
  const term = TERMS.find((t) => t.months === sub.months)?.label ?? `${sub.months} months`;
  const until = sub.paidUntil ? ` · paid until ${formatDateIN(sub.paidUntil, IST)}` : '';
  const plan = planOf(sub);
  const logins = plan.key === 'standard' && plan.limits.users !== null ? ` · ${plan.limits.users} login${plan.limits.users === 1 ? '' : 's'}` : '';
  const trial = sub.status === 'trial' && sub.trialEnds ? ` · free trial until ${formatDateIN(sub.trialEnds, IST)}` : '';
  return `${plan.name} · ${appsLabel(subscribedApps(sub))}${logins} · ${term}${until}${trial}${sub.status === 'pending' ? ' · not paid yet' : ''}`;
}

type Made = { set: Partial<Pick<OrgRow, 'platform' | 'subscription'>>; message: string; audit?: Omit<AuditEntry, 'category'> };

/**
 * Loads the live workspace under a row lock, applies `change` and saves what it returns. `audit`, when
 * given, is written to the subscriber's audit trail once saved.
 */
async function change(orgId: string, make: (org: OrgRow, cu: Admin) => Made): Promise<Result> {
  try {
    const cu = await platformAdmin();
    const db = await getDb();
    const out = await db.transaction(async (tx) => {
      const [org] = await tx.select().from(orgs).where(and(eq(orgs.id, orgId), isNull(orgs.parentOrgId))).for('update').limit(1);
      if (!org) throw new ConsoleError('Workspace not found');
      const made = make(org, cu);
      await tx.update(orgs).set(made.set).where(eq(orgs.id, org.id));
      return made;
    });
    if (out.audit) await audit({ orgId, userId: null, name: 'Vinnora staff', email: null }, { ...out.audit, category: 'platform', details: { ...out.audit.details, staff: cu.user.name } });
    revalidatePath('/setup/subscribers', 'layout');
    return { ok: true, message: out.message };
  } catch (e) {
    // Only our own messages reach the screen; anything else is logged on the server.
    if (e instanceof ConsoleError || (e instanceof Error && e.message.startsWith('Only administrators'))) return { ok: false, error: e.message };
    reportError('subscriber console', e);
    return { ok: false, error: 'Something went wrong. Nothing was changed.' };
  }
}

export async function suspendWorkspace(orgId: string, reason: string): Promise<Result> {
  const why = String(reason ?? '').trim().slice(0, 300);
  return change(orgId, (org, cu) => {
    if (org.id === vinnoraOrgId()) throw new ConsoleError("Vinnora's own workspace can't be suspended.");
    if (org.platform?.suspended) throw new ConsoleError('This workspace is already suspended.');
    if (why.length < 3) throw new ConsoleError('Give a reason, so the next person knows why.');
    const at = new Date().toISOString();
    return {
      set: { platform: { ...org.platform, suspended: { at, by: cu.user.name, reason: why }, log: logged(org.platform, cu, 'suspended', why) } },
      message: `${org.name} is suspended. Its users are signed out on their next click.`,
      audit: { action: 'workspace.suspended', summary: `Suspended the workspace: ${why}`, details: { reason: why } },
    };
  });
}

export async function reactivateWorkspace(orgId: string): Promise<Result> {
  return change(orgId, (org, cu) => {
    if (!org.platform?.suspended) throw new ConsoleError('This workspace is not suspended.');
    const { suspended: was, ...rest } = org.platform;
    return {
      set: { platform: { ...rest, log: logged(org.platform, cu, 'reactivated', `Was suspended: ${was.reason}`) } },
      message: `${org.name} can sign in again.`,
      audit: { action: 'workspace.reactivated', summary: 'Reactivated the workspace', details: { wasSuspendedFor: was.reason, suspendedAt: was.at } },
    };
  });
}

export interface PlanInput {
  plan: string;
  apps: string[];
  months: number;
  /** Logins paid for (paid plan). */
  users: number;
  /** YYYY-MM-DD: the last day the plan is paid for. Needed on a paid plan. */
  paidUntil: string;
  /** Why the plan is set by hand (trial, paid by bank transfer…). */
  note: string;
}

/**
 * Sets a workspace's plan, apps, term and paid-until date without a payment. An open checkout stays:
 * if the subscriber pays it later, that payment's plan applies as usual.
 */
export async function setSubscriberPlan(orgId: string, input: PlanInput): Promise<Result> {
  return change(orgId, (org, cu) => {
    if (!isPlanKey(input.plan)) throw new ConsoleError('Choose a plan.');
    const apps: AppKey[] = APP_KEYS.filter((k) => (input.apps ?? []).filter(isAppKey).includes(k));
    if (!apps.length) throw new ConsoleError('Choose at least one app.');
    if (!TERM_MONTHS.includes(input.months)) throw new ConsoleError('Choose monthly or yearly.');
    const note = String(input.note ?? '').trim().slice(0, 300);
    if (note.length < 3) throw new ConsoleError('Say why the plan is being set by hand (trial, paid by bank transfer…).');
    const logins = Math.floor(Number(input.users));
    if (input.plan === 'standard' && !(logins >= 1 && logins <= 500)) throw new ConsoleError('Enter the number of logins (1 to 500).');
    if (input.plan === 'starter' && apps.length > 1) throw new ConsoleError('The free plan has one app.');
    const q = quote({ plan: input.plan, apps, months: input.months, users: input.plan === 'starter' ? 2 : logins });
    let paidUntil: string | undefined;
    if (q.list > 0) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidUntil ?? '')) throw new ConsoleError('A paid plan needs a paid-until date.');
      // The whole of that day, in India.
      const end = new Date(`${input.paidUntil}T23:59:59+05:30`);
      if (Number.isNaN(end.getTime())) throw new ConsoleError('The paid-until date is not a real date.');
      if (end.getTime() > Date.now() + 5 * 366 * 86400_000) throw new ConsoleError('The paid-until date is more than five years away.');
      paidUntil = end.toISOString();
    }
    const { paidUntil: _was, status: _status, trialEnds: _trial, cancelled: _cancelled, reminded: _reminded, ...kept } = org.subscription ?? { months: q.months, startedAt: new Date().toISOString() };
    void _was;
    void _status;
    void _trial;
    void _cancelled;
    void _reminded;
    const subscription: Subscription = { ...kept, plan: input.plan, apps: q.apps, users: q.users, months: q.months, pricePerMonth: q.perMonth, status: 'active', ...(paidUntil ? { paidUntil } : {}) };
    const detail = `${describe(subscription)} (was: ${describe(org.subscription)}). ${note}`;
    return {
      set: { subscription, platform: { ...org.platform, log: logged(org.platform, cu, 'plan', detail) } },
      message: `Plan saved: ${describe(subscription)}.`,
      audit: { action: 'plan.set-by-vinnora', summary: `Set the plan to ${describe(subscription)}`, details: { from: describe(org.subscription), to: describe(subscription) } },
    };
  });
}

export interface RefundInput {
  /** Rupees to give back, with GST. */
  amount: number;
  /** What the screen showed as refunded already: a second click, or a colleague's refund, is caught by it. */
  refunded: number;
  reason: string;
  /** Stop the plan this payment bought now. */
  endPlan: boolean;
}

/** Gives a subscriber back all or part of a payment through Razorpay, and issues the credit note for it. */
export async function refundPayment(orgId: string, paymentId: string, input: RefundInput): Promise<Result> {
  const why = String(input?.reason ?? '').trim().slice(0, 300);
  const paise = Math.round(Number(input?.amount) * 100);
  let refund: RazorpayRefund;
  try {
    await platformAdmin();
    if (why.length < 3) throw new ConsoleError('Say why the money is given back.');
    if (!(paise > 0)) throw new ConsoleError('Enter the amount to give back.');
    if (!razorpayConfigured()) throw new ConsoleError('Razorpay is not set up on this server.');
    refund = await withLock(`refund:${paymentId}`, async () => {
      const db = await getDb();
      const [p] = await db.select().from(billingPayments).where(and(eq(billingPayments.razorpayPaymentId, String(paymentId)), eq(billingPayments.orgId, orgId))).limit(1);
      if (!p || p.status !== 'applied') throw new ConsoleError('This payment was not found for this workspace.');
      const [{ back }] = await db.select({ back: sql<number>`coalesce(sum(${billingRefunds.amountPaise}), 0)::int` }).from(billingRefunds).where(eq(billingRefunds.razorpayPaymentId, p.razorpayPaymentId));
      // Razorpay also knows the refunds made on its own dashboard, and those still under way.
      const done = Math.max(Number(back), (await fetchPayment(p.razorpayPaymentId)).amount_refunded ?? 0);
      if (done !== Math.round(Number(input.refunded) * 100)) throw new ConsoleError(`₹${(done / 100).toLocaleString('en-IN')} of this payment has been refunded by now. Refresh the page and check before giving back more.`);
      if (paise > p.amountPaise - done) throw new ConsoleError(`At most ₹${((p.amountPaise - done) / 100).toLocaleString('en-IN')} of this payment can be given back.`);
      const r = await createRefund(p.razorpayPaymentId, paise, { reason: why.slice(0, 250) });
      if (r.status === 'failed') throw new ConsoleError('Razorpay could not make this refund. Nothing was given back.');
      if (r.status !== 'pending') await db.insert(billingRefunds).values({ razorpayRefundId: r.id, razorpayPaymentId: p.razorpayPaymentId, amountPaise: r.amount }).onConflictDoNothing();
      return r;
    });
  } catch (e) {
    if (e instanceof ConsoleError || (e instanceof Error && e.message.startsWith('Only administrators'))) return { ok: false, error: e.message };
    reportError('subscriber console', e, 'refund');
    return { ok: false, error: 'Razorpay did not confirm the refund. Check the payment on the Razorpay dashboard before trying again.' };
  }
  const waiting = refund.status === 'pending';
  // The credit note can wait for the hourly check; the money has gone.
  if (!waiting) await takeRefund(refund).catch((e) => reportError('billing', e, `refund ${refund.id}`));
  const sum = `₹${(paise / 100).toLocaleString('en-IN')}`;
  const r = await change(orgId, (org, cu) => {
    const state = billingState(org.subscription);
    const end = input.endPlan === true && (state.kind === 'active' || state.kind === 'due') && org.subscription?.payments?.at(-1)?.paymentId === paymentId;
    const detail = `${sum} of ${paymentId}: ${why}${end ? '. The plan was ended.' : ''}`;
    const at = new Date().toISOString();
    return {
      set: { platform: { ...org.platform, log: logged(org.platform, cu, 'refund', detail) }, ...(end ? { subscription: { ...org.subscription!, paidUntil: at, cancelled: { at, by: 'Vinnora', reason: why } } } : {}) },
      message: `${sum} ${waiting ? 'is being given back. The credit note follows once Razorpay has finished.' : 'given back, and the credit note issued.'}${end ? ' Their plan has ended; they can read and export their data.' : ''}`,
      audit: { action: 'payment.refunded', summary: `Refunded ${sum}${end ? ' and ended the plan' : ''}`, details: { paymentId, refundId: refund.id, amount: paise / 100, reason: why, planEnded: end } },
    };
  });
  return r.ok ? r : { ok: false, error: `${sum} was given back, but it could not be written to the log: ${r.error}` };
}

/** For a subscriber whose only administrator lost their phone and recovery codes. Check who is asking first. */
export async function resetSubscriberTwoStep(orgId: string, userId: string, reason: string): Promise<Result> {
  await platformAdmin();
  const why = String(reason ?? '').trim().slice(0, 300);
  const db = await getDb();
  const [who] = await db.select({ name: users.name, email: users.email }).from(users).where(and(eq(sql`${users.id}::text`, String(userId)), eq(sql`${users.orgId}::text`, String(orgId)))).limit(1);
  const r = await change(orgId, (org, cu) => {
    if (org.id === vinnoraOrgId()) throw new ConsoleError('For Vinnora’s own people, use Settings → Users.');
    if (!who) throw new ConsoleError('User not found');
    if (why.length < 3) throw new ConsoleError('Say how you checked who is asking.');
    return {
      set: { platform: { ...org.platform, log: logged(org.platform, cu, 'two-step', `${who.name}: ${why}`) } },
      message: `${who.name} can set up a new authenticator app the next time they sign in.`,
      audit: { action: 'user.two-step-reset', summary: `Reset two-step sign-in of ${who.name}`, href: `/setup/users/${userId}`, details: { reason: why } },
    };
  });
  if (!r.ok) return r;
  await removeTwoStep(userId);
  await endSessions(userId);
  await clearLimit(limitKey('code', userId));
  await tellUser(who, 'Your two-step sign-in was reset', 'Vinnora removed the authenticator app from your user, as you asked, and signed you out. You can set up a new one the next time you sign in.');
  return r;
}

/** Their email was paused for bounces or spam reports, and has been looked into. */
export async function allowEmailAgain(orgId: string, reason: string): Promise<Result> {
  const why = String(reason ?? '').trim().slice(0, 300);
  const r = await change(orgId, (org, cu) => {
    if (why.length < 3) throw new ConsoleError('Say what was done about it, so the next person knows.');
    return {
      set: { platform: { ...org.platform, log: logged(org.platform, cu, 'email', `Allowed again: ${why}`) } },
      message: 'Their email goes out again.',
      audit: { action: 'email.resumed', summary: 'Email allowed again', details: { reason: why } },
    };
  });
  if (r.ok) await resumeEmail(orgId);
  return r;
}

export async function saveSubscriberNotes(orgId: string, notes: string): Promise<Result> {
  const text = String(notes ?? '').trim().slice(0, 2000);
  return change(orgId, (org, cu) => {
    if ((org.platform?.notes ?? '') === text) throw new ConsoleError('Nothing changed.');
    const { notes: _old, ...rest } = org.platform ?? {};
    void _old;
    return { set: { platform: { ...rest, ...(text ? { notes: text } : {}), log: logged(org.platform, cu, 'notes', text ? 'Notes updated' : 'Notes cleared') } }, message: 'Notes saved.' };
  });
}

/** A payment listed for a look has been dealt with: matched by hand, refunded, or not ours. */
export async function resolvePayment(id: string, note: string): Promise<Result> {
  const text = String(note ?? '').trim().slice(0, 300);
  try {
    const cu = await platformAdmin();
    if (text.length < 3) throw new ConsoleError('Say what was done, so the next person knows.');
    const db = await getDb();
    const done = await db
      .update(billingPayments)
      .set({ resolvedAt: new Date(), resolution: `${text} (${cu.user.name})` })
      .where(and(eq(billingPayments.id, id), isNull(billingPayments.resolvedAt)))
      .returning({ id: billingPayments.id });
    if (!done.length) throw new ConsoleError('This payment is already dealt with.');
    revalidatePath('/setup/subscribers', 'layout');
    return { ok: true, message: 'Taken off the list.' };
  } catch (e) {
    if (e instanceof ConsoleError || (e instanceof Error && e.message.startsWith('Only administrators'))) return { ok: false, error: e.message };
    reportError('subscriber console', e);
    return { ok: false, error: 'Something went wrong. Nothing was changed.' };
  }
}

/** Compares payments with Razorpay now, and issues the invoices still missing. */
export async function checkPayments(): Promise<Result> {
  try {
    await platformAdmin();
    const r = await reconcile(30);
    revalidatePath('/setup/subscribers', 'layout');
    const made = [r.activated && `${r.activated} plan${r.activated === 1 ? '' : 's'} switched on`, r.invoices && `${r.invoices} invoice${r.invoices === 1 ? '' : 's'} issued`, r.creditNotes && `${r.creditNotes} credit note${r.creditNotes === 1 ? '' : 's'} issued`, r.unmatched && `${r.unmatched} payment${r.unmatched === 1 ? '' : 's'} to look at`].filter(Boolean);
    return { ok: true, message: !razorpayConfigured() ? 'Razorpay is not set up on this server, so only missing invoices were checked.' : made.length ? `${made.join(', ')}.` : 'Everything matches.' };
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('Only administrators')) return { ok: false, error: e.message };
    reportError('subscriber console', e);
    return { ok: false, error: 'Could not reach Razorpay. Try again in a minute.' };
  }
}

/**
 * Opens or closes the founding-customer offer for new sign-ups (close it once Vinnora reaches its
 * financial target). Workspaces that already signed up keep the offer they got.
 */
export async function setFoundingOffer(open: boolean): Promise<Result> {
  const own = vinnoraOrgId();
  if (!own) return { ok: false, error: 'VINNORA_DEVELOPER_ORG_ID is not set.' };
  return change(own, (org, cu) => {
    const closed = Boolean(org.platform?.foundingOfferClosed);
    if (closed === !open) throw new ConsoleError(open ? 'The offer is already open.' : 'The offer is already closed.');
    const { foundingOfferClosed: _c, ...rest } = org.platform ?? {};
    void _c;
    const platform: PlatformState = { ...rest, ...(open ? {} : { foundingOfferClosed: { at: new Date().toISOString(), by: cu.user.name } }), log: logged(org.platform, cu, 'founding-offer', open ? 'Founding-customer offer reopened for new sign-ups' : 'Founding-customer offer closed for new sign-ups') };
    return { set: { platform }, message: open ? 'New sign-ups get the founding-customer discount again.' : 'Closed. New sign-ups no longer get the founding-customer discount; those who already have it keep it.' };
  });
}
