/** Two-step sign-in: each user's authenticator secret and recovery codes. Server-only. */
import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { sendEmail } from '@/lib/automation/senders';
import { decryptValue, encryptValue } from '@/lib/data/crypto';
import { getDb } from '@/lib/db';
import { userTwoStep } from '@/lib/db/schema';
import { reportError } from '@/lib/ops/report';
import { clearLimit, CODE_TRIES, limitKey, take, waitText } from './limits';
import { getSecret } from './session';
import { matchStep, newRecoveryCodes } from './totp';

const hash = (code: string) => createHmac('sha256', `vinnora-recovery:${getSecret()}`).update(code).digest('base64url');
const plain = (code: unknown) => String(code ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);

/** Recovery codes left when two-step sign-in is on, else null. */
export async function twoStepOf(userId: string): Promise<{ recoveryLeft: number; since: Date } | null> {
  const [row] = await (await getDb()).select({ recovery: userTwoStep.recovery, since: userTwoStep.createdAt }).from(userTwoStep).where(eq(userTwoStep.userId, userId)).limit(1);
  return row ? { recoveryLeft: row.recovery.length, since: row.since } : null;
}

export type CodeResult = { ok: true; recovery: boolean; left: number } | { ok: false; error: string };

const tooMany = (wait: number): CodeResult => ({ ok: false, error: `Too many wrong codes. Wait ${waitText(wait)} and try again.` });

/** Checks a code from the app or a recovery code. Each works once. */
export async function checkCode(userId: string, input: unknown): Promise<CodeResult> {
  const key = limitKey('code', userId);
  const wait = await take(key, CODE_TRIES);
  if (wait) return tooMany(wait);
  const code = plain(input);
  const db = await getDb();
  const r = await db.transaction(async (tx): Promise<CodeResult> => {
    const wrong: CodeResult = { ok: false, error: 'That code is not right. Use the newest one in your authenticator app.' };
    const [row] = await tx.select().from(userTwoStep).where(eq(userTwoStep.userId, userId)).for('update').limit(1);
    if (!row) return wrong;
    const step = matchStep(decryptValue(row.secret), code, row.lastStep);
    if (step !== null) {
      await tx.update(userTwoStep).set({ lastStep: step }).where(eq(userTwoStep.userId, userId));
      return { ok: true, recovery: false, left: row.recovery.length };
    }
    const used = hash(code);
    if (!row.recovery.includes(used)) return wrong;
    const recovery = row.recovery.filter((h) => h !== used);
    await tx.update(userTwoStep).set({ recovery }).where(eq(userTwoStep.userId, userId));
    return { ok: true, recovery: true, left: recovery.length };
  });
  if (r.ok) await clearLimit(key);
  return r;
}

/** Turns two-step sign-in on once the app shows the right code. Returns the recovery codes, shown once. */
export async function enrol(user: { id: string; orgId: string }, secret: string, input: unknown): Promise<{ ok: true; codes: string[] } | { ok: false; error: string }> {
  const key = limitKey('code', user.id);
  const wait = await take(key, CODE_TRIES);
  if (wait) return tooMany(wait) as { ok: false; error: string };
  const step = matchStep(secret, plain(input));
  if (step === null) return { ok: false, error: 'That code is not right. Use the newest one in your authenticator app, and check that your phone’s time is set automatically.' };
  const codes = newRecoveryCodes();
  // Never over an app that is already set up: a second one would lock the first person out.
  const [made] = await (await getDb())
    .insert(userTwoStep)
    .values({ userId: user.id, orgId: user.orgId, secret: encryptValue(secret), lastStep: step, recovery: codes.map((c) => hash(plain(c))) })
    .onConflictDoNothing()
    .returning({ id: userTwoStep.userId });
  if (!made) return { ok: false, error: 'An authenticator app is already set up for this user. Sign in again with its code.' };
  await clearLimit(key);
  return { ok: true, codes };
}

/** New recovery codes; the old ones stop working. */
export async function replaceRecoveryCodes(userId: string): Promise<string[]> {
  const codes = newRecoveryCodes();
  await (await getDb()).update(userTwoStep).set({ recovery: codes.map((c) => hash(plain(c))) }).where(eq(userTwoStep.userId, userId));
  return codes;
}

/** Turns it off. Returns whether it was on. */
export async function removeTwoStep(userId: string): Promise<boolean> {
  const gone = await (await getDb()).delete(userTwoStep).where(eq(userTwoStep.userId, userId)).returning({ id: userTwoStep.userId });
  return gone.length > 0;
}

/** Tells someone their sign-in changed, in case it wasn't them. Never stops the change. */
export async function tellUser(user: { name: string; email: string }, subject: string, what: string) {
  const r = await sendEmail({
    org: null,
    fromName: 'Vinnora',
    account: true,
    to: [user.email],
    subject,
    text: `Hello ${user.name.split(' ')[0]},\n\n${what}\n\nIf this wasn't expected, reset your password now and tell your administrator.\n\nVinnora`,
  }).catch((e: Error) => ({ status: 'failed' as const, message: e.message }));
  if (r.status === 'failed') reportError('sign-in notice', r.message);
}
