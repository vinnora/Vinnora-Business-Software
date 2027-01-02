/**
 * Google sends the browser back here. A connected Google account signs in; one with the email of a user
 * is connected after their password; a new one goes on to sign-up, where the business details are still
 * asked for.
 */
import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { GOOGLE_STATE_COOKIE, googleConfigured, googleProfile, googleRedirectUri, connectGoogle, rememberGoogleLink, rememberGoogleSignup, usedGoogleBefore, userByGoogle } from '@/lib/auth/google';
import { safeNext, startSession, userByEmail } from '@/lib/auth/sign-in';

function sameNonce(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

export async function GET(req: NextRequest) {
  const back = (error: string) => {
    const res = NextResponse.redirect(new URL(`/login?error=${error}`, req.url));
    res.cookies.delete({ name: GOOGLE_STATE_COOKIE, path: '/api/auth/google' });
    return res;
  };
  if (!googleConfigured()) return back('google-off');
  const sp = req.nextUrl.searchParams;
  let state: { nonce?: string; next?: string } = {};
  try {
    state = JSON.parse(req.cookies.get(GOOGLE_STATE_COOKIE)?.value ?? '{}');
  } catch {
    state = {};
  }
  if (sp.get('error')) return back('google-cancelled');
  const code = sp.get('code');
  if (!code || !state.nonce || !sameNonce(state.nonce, sp.get('state') ?? '')) return back('google-failed');

  const profile = await googleProfile(code, await googleRedirectUri()).catch(() => null);
  if (!profile) return back('google-failed');

  const known = await userByGoogle(profile.sub);
  const user = known ?? (await userByEmail(profile.email));
  if (user && !known) {
    if (!(await usedGoogleBefore(user))) {
      await rememberGoogleLink(profile);
      return back('google-connect');
    }
    await connectGoogle(user.id, profile.sub);
  }
  if (user) {
    const r = await startSession(user, 'google', safeNext(state.next));
    if ('error' in r) return back(r.error.includes('network') ? 'network' : 'inactive');
    const res = NextResponse.redirect(new URL(r.go, req.url));
    res.cookies.delete({ name: GOOGLE_STATE_COOKIE, path: '/api/auth/google' });
    return res;
  }
  await rememberGoogleSignup(profile);
  const res = NextResponse.redirect(new URL('/signup?google=1', req.url));
  res.cookies.delete({ name: GOOGLE_STATE_COOKIE, path: '/api/auth/google' });
  return res;
}
