/**
 * Who is signed in. The cookie is a signed token naming a row of user_sessions; the row is checked on
 * every request, so deleting it signs that browser out at once. Server-only.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { and, eq, lt, ne, or, sql } from 'drizzle-orm';
import { cookies, headers } from 'next/headers';
import { jwtVerify, SignJWT } from 'jose';
import { getDb } from '@/lib/db';
import { userSessions } from '@/lib/db/schema';
import { clientIp } from './sharing';

export const SESSION_COOKIE = 'vinnora_session';
/** Longest a session can last; Settings → Security can shorten it (sessionHours). */
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

/** "Last used" is written at most this often. */
const SEEN_EVERY = 5 * 60_000;

export interface Session {
  id: string;
  userId: string;
  orgId: string;
  /** In a sandbox opened from the live workspace: the live user who opened it. */
  liveUserId: string | null;
  /** Whether a code was given as well as the password. */
  twoStep: boolean;
  /** When the user signed in (seconds since epoch). */
  issuedAt: number;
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

/** Signs this browser in, ending the session it had. */
export async function createSession(s: { userId: string; orgId: string; twoStep: boolean; liveUserId?: string | null }) {
  const db = await getDb();
  const h = await headers();
  const old = await cookieSession();
  if (old) await db.delete(userSessions).where(eq(userSessions.id, old.sid));
  await db.delete(userSessions).where(and(eq(userSessions.userId, s.userId), lt(userSessions.createdAt, sql`now() - ${`${MAX_AGE} seconds`}::interval`)));
  const [row] = await db
    .insert(userSessions)
    .values({ userId: s.userId, orgId: s.orgId, liveUserId: s.liveUserId ?? null, twoStep: s.twoStep, ip: clientIp(h), device: (h.get('user-agent') ?? '').slice(0, 300) })
    .returning({ id: userSessions.id });
  const token = await new SignJWT({ org: s.orgId, sid: row.id })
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

/** What the cookie says, before the row is checked. Cookies from before sessions had rows don't count. */
async function cookieSession() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ['HS256'] });
    if (!payload.sub || typeof payload.org !== 'string' || typeof payload.sid !== 'string') return null;
    return { sid: payload.sid, userId: payload.sub, orgId: payload.org };
  } catch {
    return null;
  }
}

export async function readSession(): Promise<Session | null> {
  const c = await cookieSession();
  if (!c) return null;
  const db = await getDb();
  const [row] = await db
    .select()
    .from(userSessions)
    .where(and(eq(userSessions.id, c.sid), eq(userSessions.userId, c.userId), eq(userSessions.orgId, c.orgId)))
    .limit(1);
  if (!row) return null;
  if (Date.now() - row.lastSeenAt.getTime() > SEEN_EVERY) await db.update(userSessions).set({ lastSeenAt: new Date(), ip: clientIp(await headers()) }).where(eq(userSessions.id, row.id));
  return { id: row.id, userId: row.userId, orgId: row.orgId, liveUserId: row.liveUserId, twoStep: row.twoStep, issuedAt: row.createdAt.getTime() / 1000 };
}

/** Signs this browser out. */
export async function destroySession() {
  const c = await cookieSession();
  if (c) await (await getDb()).delete(userSessions).where(eq(userSessions.id, c.sid));
  (await cookies()).delete(SESSION_COOKIE);
}

/** Signs a user out everywhere, sandboxes they opened included; `except` keeps one session. Returns how many ended. */
export async function endSessions(userId: string, except?: string): Promise<number> {
  const gone = await (await getDb())
    .delete(userSessions)
    .where(and(or(eq(userSessions.userId, userId), eq(userSessions.liveUserId, userId)), except ? ne(userSessions.id, except) : undefined))
    .returning({ id: userSessions.id });
  return gone.length;
}
