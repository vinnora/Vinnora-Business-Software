/**
 * Password reset links and codes. Nothing is stored: the link carries a signed token naming the user and a
 * fingerprint of their current password hash, so it stops working once the password changes (one use)
 * and after an hour. The same email has a 6-digit code, for people who read it on another device: it works
 * for 10 minutes, and only in the browser that asked, which carries it sealed in a cookie. Server-only.
 */
import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { cookies } from 'next/headers';
import { CODE_TRIES, limitKey, take } from './limits';
import { seal, unseal } from './seal';
import { getSecret } from './session';

const MAX_AGE = 60 * 60; // 1 hour

const signingKey = () => new TextEncoder().encode(getSecret());
const fingerprint = (passwordHash: string) => createHash('sha256').update(passwordHash).digest('base64url').slice(0, 22);

const CODE_COOKIE = 'vinnora_reset_code';
const CODE_PATH = '/forgot-password';
const CODE_MAX_AGE = 10 * 60;

interface CodeNote {
  /** Of this request: wrong codes are counted against it, so nobody can use up the owner's tries. */
  id: string;
  email: string;
  userId: string;
  code: string;
  fp: string;
}

/** Makes the code for the email and keeps it in this browser. One is made for an unknown email too, so the page looks the same. */
export async function startResetCode(email: string, user: { id: string; passwordHash: string } | null): Promise<string> {
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const note: CodeNote = { id: randomUUID(), email, userId: user?.id ?? randomUUID(), code, fp: fingerprint(user?.passwordHash ?? randomUUID()) };
  (await cookies()).set(CODE_COOKIE, await seal('reset-code', { ...note }, CODE_MAX_AGE), { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: CODE_PATH, maxAge: CODE_MAX_AGE });
  return code;
}

const waiting = async () => unseal<CodeNote>('reset-code', (await cookies()).get(CODE_COOKIE)?.value);

/** The email this browser asked a code for, while it still works. */
export const resetCodeEmail = async () => (await waiting())?.email ?? null;

export const forgetResetCode = async () => void (await cookies()).delete({ name: CODE_COOKIE, path: CODE_PATH });

/** Trades the right code for a reset token: the same as opening the link. */
export async function tradeResetCode(typed: string, userOf: (id: string) => Promise<{ id: string; passwordHash: string } | null>): Promise<{ token: string } | { error: 'expired' | 'wrong' } | { wait: number }> {
  const note = await waiting();
  if (!note) return { error: 'expired' };
  const wait = await take(limitKey('reset-code', note.id), CODE_TRIES);
  if (wait) return { wait };
  const code = typed.replace(/\s/g, '');
  if (!/^\d{6}$/.test(code) || !timingSafeEqual(Buffer.from(code), Buffer.from(note.code))) return { error: 'wrong' };
  const user = await userOf(note.userId);
  await forgetResetCode();
  // The password changed since, e.g. with the link.
  if (!user || fingerprint(user.passwordHash) !== note.fp) return { error: 'expired' };
  return { token: await resetToken(user) };
}

export async function resetToken(user: { id: string; passwordHash: string }): Promise<string> {
  return new SignJWT({ purpose: 'password-reset', fp: fingerprint(user.passwordHash) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(signingKey());
}

/** The user id the token is for, when it is genuine, unexpired and the password hasn't changed since. */
export async function checkResetToken(token: string, currentHash: (userId: string) => Promise<string | null>): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, signingKey(), { algorithms: ['HS256'] });
    if (payload.purpose !== 'password-reset' || !payload.sub || typeof payload.fp !== 'string') return null;
    const hash = await currentHash(payload.sub);
    return hash && fingerprint(hash) === payload.fp ? payload.sub : null;
  } catch {
    return null;
  }
}
