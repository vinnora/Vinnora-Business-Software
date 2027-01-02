/** Every page tells the browser what it may do with it (OPS-08). */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { securityHeaders } from '@/lib/security-headers';
import nextConfig from '../next.config';

/** The headers of a path, as Next.js applies them: later rules win. */
const at = (path: string) => {
  const out: Record<string, string> = {};
  for (const rule of securityHeaders(true)) if (new RegExp(`^${rule.source.replace('/:path*', '(?:/.*)?')}$`).test(path)) for (const h of rule.headers) out[h.key.toLowerCase()] = h.value;
  return out;
};

describe('security headers', () => {
  it('are on every page, and the server does not name its software', async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    expect(await nextConfig.headers!()).toHaveLength(securityHeaders(false).length);
    for (const p of ['/', '/login', '/app/crm', '/api/health', '/f/abc'])
      expect(at(p)).toMatchObject({
        'strict-transport-security': expect.stringContaining('max-age=31536000'),
        'x-content-type-options': 'nosniff',
        'referrer-policy': expect.any(String),
        'permissions-policy': expect.stringContaining('geolocation=(self)'),
        'content-security-policy': expect.any(String),
        'content-security-policy-report-only': expect.any(String),
      });
  });

  it('let only the enquiry form be shown inside another site', () => {
    for (const p of ['/', '/login', '/app/crm', '/portal/abc', '/fleet']) expect(at(p)).toMatchObject({ 'x-frame-options': 'SAMEORIGIN', 'content-security-policy': expect.stringContaining("frame-ancestors 'self'") });
    expect(at('/f/abc')).not.toHaveProperty('x-frame-options');
    expect(at('/f/abc')['content-security-policy']).toContain('frame-ancestors *');
  });

  it('do not replace what a route sets itself', () => {
    // Next.js keeps the one from next.config.ts when both set it.
    const own = (readdirSync('src/app', { recursive: true }) as string[]).filter((f) => f.endsWith('route.ts')).flatMap((f) => {
      const code = readFileSync(path.join('src/app', f), 'utf8').toLowerCase();
      const url = `/${f.split(path.sep).slice(0, -1).filter((s) => !s.startsWith('(')).map((s) => (s.startsWith('[') ? 'x' : s)).join('/')}`;
      return ['content-security-policy', 'referrer-policy', 'x-frame-options', 'permissions-policy'].filter((k) => code.includes(`'${k}'`)).map((k) => ({ url, k }));
    });
    expect(own.length).toBeGreaterThanOrEqual(3);
    for (const { url, k } of own) expect({ url, ...at(url) }).not.toHaveProperty(k);
    expect(at('/api/files/x')['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('leave the payment page room for Razorpay', () => {
    expect(at('/profile/plan/checkout')['content-security-policy-report-only']).toContain('https://checkout.razorpay.com');
  });
});
