/**
 * Password reset links. Nothing is stored: the link carries a signed token naming the user and a
 * fingerprint of their current password hash, so it stops working once the password changes (one use)
 * and after an hour. Server-only.
 */
import { createHash } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { getSecret } from './session';

const MAX_AGE = 60 * 60; // 1 hour

const signingKey = () => new TextEncoder().encode(getSecret());
const fingerprint = (passwordHash: string) => createHash('sha256').update(passwordHash).digest('base64url').slice(0, 22);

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
