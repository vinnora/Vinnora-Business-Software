/** Signed session cookie (HS256 JWT). Server-only. */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cookies } from 'next/headers';
import { jwtVerify, SignJWT } from 'jose';

export const SESSION_COOKIE = 'vinnora_session';
/** Longest a session can last; Settings → Security can shorten it (sessionHours). */
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export interface Session {
  userId: string;
  orgId: string;
  /** When the user signed in (seconds since epoch). */
  issuedAt?: number;
}

let cachedKey: Uint8Array | null = null;

/** The workspace secret (AUTH_SECRET, or the generated dev secret). Also used to derive field encryption keys. */
export function getSecret(): string {
  return new TextDecoder().decode(key());
}

/**
 * Signing key from AUTH_SECRET. In development without one, a random key is generated once and kept
 * in ./data/.auth-secret so sessions survive restarts.
 */
function key(): Uint8Array {
  if (cachedKey) return cachedKey;
  let secret = process.env.AUTH_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') throw new Error('AUTH_SECRET must be set in production');
    const dir = path.join(process.cwd(), 'data');
    const file = path.join(dir, '.auth-secret');
    if (existsSync(file)) secret = readFileSync(file, 'utf8').trim();
    else {
      mkdirSync(dir, { recursive: true });
      secret = randomBytes(32).toString('hex');
      writeFileSync(file, secret, { mode: 0o600 });
    }
  }
  cachedKey = new TextEncoder().encode(secret);
  return cachedKey;
}

export async function createSession(s: Session) {
  const token = await new SignJWT({ org: s.orgId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(s.userId)
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(key());
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: MAX_AGE,
  });
}

export async function readSession(): Promise<Session | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ['HS256'] });
    if (!payload.sub || typeof payload.org !== 'string') return null;
    return { userId: payload.sub, orgId: payload.org, issuedAt: payload.iat };
  } catch {
    return null;
  }
}

export async function destroySession() {
  (await cookies()).delete(SESSION_COOKIE);
}
