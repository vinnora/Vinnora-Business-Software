/** Starts "Continue with Google": remembers where to go after, then sends the browser to Google. */
import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { GOOGLE_STATE_COOKIE, googleAuthUrl, googleConfigured, googleRedirectUri } from '@/lib/auth/google';
import { safeNext } from '@/lib/auth/sign-in';

export async function GET(req: NextRequest) {
  if (!googleConfigured()) return NextResponse.redirect(new URL('/login?error=google-off', req.url));
  const nonce = randomBytes(16).toString('hex');
  const next = safeNext(req.nextUrl.searchParams.get('next'));
  const res = NextResponse.redirect(googleAuthUrl(nonce, await googleRedirectUri()));
  res.cookies.set(GOOGLE_STATE_COOKIE, JSON.stringify({ nonce, next }), { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api/auth/google', maxAge: 600 });
  return res;
}
