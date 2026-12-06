import { NextResponse, type NextRequest } from 'next/server';

const SESSION_COOKIE = 'vinnora_session';
const PUBLIC = ['/login', '/signup', '/pricing', '/f', '/d', '/api/v1', '/manifest.webmanifest', '/pwa'];

/**
 * Optimistic check only: no session cookie → sign-in page. Pages still verify the session itself
 * (requireUser), since the cookie may be expired or forged.
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return NextResponse.next();
  if (!req.cookies.get(SESSION_COOKIE)?.value) {
    const url = new URL('/login', req.url);
    if (pathname !== '/') url.searchParams.set('next', pathname + search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Everything except static assets and Next internals.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
