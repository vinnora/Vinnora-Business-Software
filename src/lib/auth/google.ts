/**
 * Sign in and sign up with Google (OAuth 2.0 authorization code flow). Server-only.
 *
 * Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (Google Cloud console → APIs & Services → Credentials →
 * OAuth client ID, type "Web application"), with the authorised redirect URI
 * {APP_URL}/api/auth/google/callback. Without them the Google buttons are hidden.
 *
 * A Google account whose email already has a user signs straight in. A new one is remembered in a
 * short-lived signed cookie while the person fills in their business details at sign-up.
 */
import { cookies } from 'next/headers';
import { jwtVerify, SignJWT } from 'jose';
import { siteOrigin } from '@/lib/crm/share-link';
import { getSecret } from './session';

export const GOOGLE_STATE_COOKIE = 'vinnora_google_state';
export const GOOGLE_SIGNUP_COOKIE = 'vinnora_google_signup';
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

export async function forgetGoogleSignup() {
  (await cookies()).delete(GOOGLE_SIGNUP_COOKIE);
}
