/**
 * Proving an email address is the person's own: the link sent at sign-up, and the one sent to a new
 * address before it replaces the old. Nothing is stored: the link carries a sealed note naming the user
 * and a mark of their present email and password, so it stops working once either changes. Server-only.
 */
import { createHash } from 'node:crypto';
import { and, eq, ne, sql } from 'drizzle-orm';
import { audit } from '@/lib/audit/log';
import { sendEmail } from '@/lib/automation/senders';
import { siteOrigin } from '@/lib/crm/share-link';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { reportError } from '@/lib/ops/report';
import { limitKey, RESET_TRIES, take, waitText } from './limits';
import { seal, unseal } from './seal';
import { endSessions } from './session';
import { tellUser } from './two-step';

const MAX_AGE = 24 * 60 * 60;

interface Note {
  userId: string;
  mark: string;
  /** The new address, when it is a change. */
  to?: string;
}
type Person = { id: string; name: string; email: string; passwordHash: string };

const markOf = (u: Person) => createHash('sha256').update(`${u.email.toLowerCase()}\n${u.passwordHash}`).digest('base64url').slice(0, 22);

export const confirmToken = (u: Person, to?: string) => seal('confirm-email', { userId: u.id, mark: markOf(u), ...(to ? { to } : {}) }, MAX_AGE);

/** Emails the link: to the address itself, or to the new one (`to`). Returns why it couldn't, or null. */
export async function sendConfirmLink(u: Person, to?: string): Promise<string | null> {
  const wait = await take(limitKey('confirm', u.id), RESET_TRIES);
  if (wait) return `We have sent several links already. Look in your inbox and spam folder, or wait ${waitText(wait)} for another.`;
  const link = `${await siteOrigin()}/confirm-email?token=${encodeURIComponent(await confirmToken(u, to))}`;
  const hello = `Hello ${u.name.split(' ')[0]},`;
  const r = await sendEmail({
    org: null,
    fromName: 'Vinnora',
    account: true,
    to: [to ?? u.email],
    subject: to ? 'Confirm your new email for Vinnora' : 'Confirm your email to start using Vinnora',
    text: to
      ? `${hello}\n\nYou asked to sign in to Vinnora with this address instead of ${u.email}. Confirm it here:\n${link}\n\nThe link works for one day. Until you open it, nothing changes. If you didn't ask for this, ignore this email.\n\nVinnora`
      : `${hello}\n\nYour Vinnora workspace is ready. Confirm that this is your email to sign in:\n${link}\n\nThe link works for one day. If you didn't create a workspace, ignore this email: nobody can use it without this link.\n\nVinnora`,
  }).catch((e: Error) => ({ status: 'failed' as const, message: e.message }));
  if (r.status === 'done') return null;
  // Without an email service in development, the link goes to the server log instead.
  if (process.env.NODE_ENV !== 'production') {
    console.info(`[confirm email] ${to ?? u.email}: ${link}`);
    return null;
  }
  reportError('confirm email', r.message);
  return 'The email with the link could not be sent. Try again later, or contact support.';
}

/** The person pressed Confirm on the page the link opens. */
export async function acceptConfirmToken(token: unknown): Promise<{ ok: true; changed: boolean } | { ok: false; error: string }> {
  const gone = { ok: false as const, error: 'This link has expired or was already used. Sign in to get a new one.' };
  const note = await unseal<Note>('confirm-email', token);
  if (!note) return gone;
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.id, note.userId)).limit(1);
  if (!u?.isActive || markOf(u) !== note.mark) return gone;
  const who = { orgId: u.orgId, userId: u.id, name: u.name, email: u.email };
  if (!note.to) {
    if (!u.emailUnconfirmed) return { ok: true, changed: false };
    await db.update(users).set({ emailUnconfirmed: false }).where(eq(users.id, u.id));
    await audit(who, { category: 'sign-in', action: 'email.confirmed', summary: `Confirmed the email ${u.email}` });
    return { ok: true, changed: false };
  }
  const taken = { ok: false as const, error: 'Another account already uses this email.' };
  const [dup] = await db.select({ id: users.id }).from(users).where(and(eq(sql`lower(${users.email})`, note.to), ne(users.id, u.id))).limit(1);
  if (dup) return taken;
  // The Google account belonged to the old address: a new one is connected at the next sign-in with Google.
  const changed = await db
    .update(users)
    .set({ email: note.to, emailUnconfirmed: false, googleSub: null })
    .where(and(eq(users.id, u.id), eq(users.email, u.email)))
    .returning({ id: users.id })
    .catch(() => null);
  if (!changed) return taken;
  if (!changed.length) return gone;
  await endSessions(u.id);
  await audit(who, { category: 'users', action: 'user.email-changed', summary: `${u.name} changed their email from ${u.email} to ${note.to}`, href: '/profile', details: { from: u.email, to: note.to } });
  await tellUser(u, 'Your Vinnora email was changed', `You now sign in to Vinnora with ${note.to}, not with this address. All your devices were signed out.`);
  return { ok: true, changed: true };
}
