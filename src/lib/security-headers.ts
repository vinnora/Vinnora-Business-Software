/**
 * The security headers every response carries (next.config.ts). Plain strings only: it is read when the app
 * is built. Next.js drops a header a route sets itself when it is also set here, so a path with its own
 * Content-Security-Policy or Referrer-Policy must be left out of the rule below.
 */
type Header = { key: string; value: string };

/**
 * What pages may load. Only reported in the browser's console for now, not enforced: once nothing shows
 * up in real use, move it to the enforced policy below. Next.js puts its own scripts in the page, hence
 * 'unsafe-inline'; pictures and worksheets can be on a customer's own https address.
 */
const CONTENT = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://checkout.razorpay.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.razorpay.com",
  "frame-src 'self' https:",
  "worker-src 'self' blob:",
  "form-action 'self' https://accounts.google.com https://*.razorpay.com",
].join('; ');

export function securityHeaders(production: boolean): { source: string; headers: Header[] }[] {
  const base: Header[] = [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    // Location is for check-ins. Photos of bills come from the phone's own camera app, which needs no permission.
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), usb=(), geolocation=(self), payment=(self "https://api.razorpay.com" "https://checkout.razorpay.com")' },
    ...(production
      ? [
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          { key: 'Content-Security-Policy-Report-Only', value: CONTENT },
        ]
      : []),
  ];
  const policy = (frames: string) => ({ key: 'Content-Security-Policy', value: `base-uri 'self'; object-src 'none'; frame-ancestors ${frames}` });
  return [
    { source: '/:path*', headers: base },
    // Tracked links (/r/…) choose their own, so the site they lead to knows where people came from.
    { source: '/((?!r/).*)', headers: [{ key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }] },
    // Nobody else's site may show Vinnora in a frame and trick people into clicking in it…
    { source: '/((?!f/).*)', headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }] },
    // (uploaded files and emails opened in the browser have a stricter policy of their own)
    { source: '/((?!f/|api/files/|m/view/).*)', headers: [policy("'self'")] },
    // …except the enquiry form, which customers put on their own website.
    { source: '/f/:path*', headers: [policy('*')] },
  ];
}
