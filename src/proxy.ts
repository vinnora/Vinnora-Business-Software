import { NextResponse, type NextRequest } from 'next/server';

const SESSION_COOKIE = 'vinnora_session';
/** Same as SETUP_APP_COOKIE in src/lib/app-scope.ts: the app the user is working in. */
const SETUP_APP_COOKIE = 'vinnora_current_app';
const PUBLIC = ['/login', '/signup', '/pricing', '/forgot-password', '/reset-password', '/confirm-email', '/api/auth/google', '/api/billing/razorpay', '/f', '/d', '/portal', '/hr', '/api/v1', '/api/mcp', '/api/inbound', '/api/track', '/api/calendar', '/r', '/m', '/s', '/api/m', '/api/whatsapp', '/api/survey', '/api/cron', '/api/health', '/book', '/rate', '/manifest.webmanifest', '/pwa'];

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
  // The requested path, for layouts that redirect to the same page in another app (see app-scope).
  const headers = new Headers(req.headers);
  headers.set('x-vinnora-path', pathname + search);
  // Settings show the app the user is working in: the last app opened (/app/finance/…), or the one a
  // Settings link names (/setup?app=finance). Remembered in a cookie that this same request already
  // sees. Pages still check the user may open that app.
  const app = pathname.startsWith('/setup') ? req.nextUrl.searchParams.get('app') : (/^\/app\/([A-Za-z0-9_]+)/.exec(pathname)?.[1] ?? null);
  if (app && /^[A-Za-z0-9_]{1,80}$/.test(app) && req.cookies.get(SETUP_APP_COOKIE)?.value !== app) {
    const others = (req.headers.get('cookie') ?? '').split(/;\s*/).filter((c) => c && !c.startsWith(`${SETUP_APP_COOKIE}=`));
    headers.set('cookie', [...others, `${SETUP_APP_COOKIE}=${app}`].join('; '));
    const res = NextResponse.next({ request: { headers } });
    res.cookies.set(SETUP_APP_COOKIE, app, { path: '/', maxAge: 31536000, sameSite: 'lax' });
    return res;
  }
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Everything except static assets and Next internals.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
