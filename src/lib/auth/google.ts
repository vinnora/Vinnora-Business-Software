/**
 * Sign in and sign up with Google (OAuth 2.0 authorization code flow). Server-only.
 *
 * Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (Google Cloud console → APIs & Services → Credentials →
 * OAuth client ID, type "Web application"), with the authorised redirect URI
 * {APP_URL}/api/auth/google/callback. Without them the Google buttons are hidden.
 *
 * A Google account is known by its own id, not its email: an address can pass to someone else. One that
 * isn't connected to a user yet, but has the email of one, is connected once they sign in with their
 * password. A new one is remembered in a short-lived cookie while the person fills in their business
 * details at sign-up.
 */
import { cookies } from 'next/headers';
import { jwtVerify, SignJWT } from 'jose';
import { and, eq, inArray } from 'drizzle-orm';
import { siteOrigin } from '@/lib/crm/share-link';
import { getDb } from '@/lib/db';
import { auditEvents, users } from '@/lib/db/schema';
import { seal, unseal } from './seal';
import { getSecret } from './session';

export const GOOGLE_STATE_COOKIE = 'vinnora_google_state';
export const GOOGLE_SIGNUP_COOKIE = 'vinnora_google_signup';
const LINK_COOKIE = 'vinnora_google_link';
const SIGNUP_MAX_AGE = 60 * 30; // 30 minutes to finish sign-up

export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

export async function googleRedirectUri() {
  return `${await siteOrigin()}/api/auth/google/callback`;
}

export function googleAuthUrl(state: string, redirectUri: string) {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string;
}

/** Trades the code for the person's verified Google email and name, or null. */
export async function googleProfile(code: string, redirectUri: string): Promise<GoogleProfile | null> {
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!tokenRes.ok) return null;
  const { access_token } = (await tokenRes.json()) as { access_token?: string };
  if (!access_token) return null;
  const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${access_token}` }, signal: AbortSignal.timeout(10_000) });
  if (!infoRes.ok) return null;
  const info = (await infoRes.json()) as { sub?: string; email?: string; email_verified?: boolean; name?: string };
  if (!info.sub || !info.email || info.email_verified !== true) return null;
  return { sub: info.sub, email: info.email.trim().toLowerCase(), name: (info.name || info.email.split('@')[0]).slice(0, 80) };
}

const signingKey = () => new TextEncoder().encode(getSecret());

/** Remembers a verified Google account that has no user yet, for the sign-up form. */
export async function rememberGoogleSignup(p: GoogleProfile) {
  const token = await new SignJWT({ email: p.email, name: p.name, purpose: 'google-signup' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(p.sub)
    .setIssuedAt()
    .setExpirationTime(`${SIGNUP_MAX_AGE}s`)
    .sign(signingKey());
  (await cookies()).set(GOOGLE_SIGNUP_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: SIGNUP_MAX_AGE });
}

/** The Google account waiting to finish sign-up, if any. */
export async function pendingGoogleSignup(): Promise<GoogleProfile | null> {
  const token = (await cookies()).get(GOOGLE_SIGNUP_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, signingKey(), { algorithms: ['HS256'] });
    if (payload.purpose !== 'google-signup' || !payload.sub || typeof payload.email !== 'string') return null;
    return { sub: payload.sub, email: payload.email, name: typeof payload.name === 'string' ? payload.name : '' };
  } catch {
    return null;
  }
}

type User = typeof users.$inferSelect;

export async function userByGoogle(sub: string): Promise<User | null> {
  const [u] = await (await getDb()).select().from(users).where(eq(users.googleSub, sub)).limit(1);
  return u ?? null;
}

/** Before Google accounts were kept by id, people signed in with Google by email alone. They carry on without being asked. */
export async function usedGoogleBefore(u: User): Promise<boolean> {
  if (u.googleSub || u.emailUnconfirmed) return false;
  const rows = await (await getDb())
    .select({ details: auditEvents.details })
    .from(auditEvents)
    .where(and(eq(auditEvents.orgId, u.orgId), eq(auditEvents.category, 'sign-in'), eq(auditEvents.actorId, u.id), eq(auditEvents.actorEmail, u.email), inArray(auditEvents.action, ['sign-in.succeeded', 'workspace.created'])));
  return rows.some((r) => r.details?.method === 'google');
}

export async function connectGoogle(userId: string, sub: string) {
  await (await getDb()).update(users).set({ googleSub: sub }).where(eq(users.id, userId));
}

/** Keeps the Google account until its owner has signed in with their password. */
export async function rememberGoogleLink(p: GoogleProfile) {
  const token = await seal('google-link', { sub: p.sub, email: p.email }, SIGNUP_MAX_AGE);
  (await cookies()).set(LINK_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/login', maxAge: SIGNUP_MAX_AGE });
}

/** The password was right: connects the Google account that was waiting, if it has the same email. */
export async function connectWaitingGoogle(u: User): Promise<boolean> {
  const jar = await cookies();
  const p = await unseal<{ sub: string; email: string }>('google-link', jar.get(LINK_COOKIE)?.value);
  if (!p) return false;
  jar.delete({ name: LINK_COOKIE, path: '/login' });
  if (p.email !== u.email.toLowerCase() || (await userByGoogle(p.sub))) return false;
  await connectGoogle(u.id, p.sub);
  return true;
}

export async function forgetGoogleSignup() {
  (await cookies()).delete(GOOGLE_SIGNUP_COOKIE);
}
