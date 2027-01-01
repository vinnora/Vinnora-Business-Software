import { afterEach, describe, expect, it, vi } from 'vitest';
import { envProblems } from '@/lib/env';
import { siteOrigin } from '@/lib/crm/share-link';
import { requestHeaders } from './stubs/headers';

const good = { NODE_ENV: 'production', AUTH_SECRET: 'a'.repeat(64), FIELD_ENCRYPTION_KEY: 'b'.repeat(64), DATABASE_URL: 'postgres://x', APP_URL: 'https://crm.example.com', CRON_SECRET: 'c' } as NodeJS.ProcessEnv;

describe('server settings', () => {
  it('accepts a full set', () => expect(envProblems(good)).toEqual([]));
  it('names each missing one, without showing values', () => {
    for (const k of ['AUTH_SECRET', 'FIELD_ENCRYPTION_KEY', 'DATABASE_URL', 'APP_URL', 'CRON_SECRET']) {
      const p = envProblems({ ...good, [k]: undefined });
      expect(p).toHaveLength(1);
      expect(p[0]).toMatch(new RegExp(`^${k}:`));
    }
    expect(envProblems({ ...good, AUTH_SECRET: 'short-one' }).join()).not.toContain('short-one');
  });
  it('catches a feature that is half set up', () => expect(envProblems({ ...good, RAZORPAY_KEY_ID: 'x', RAZORPAY_KEY_SECRET: 'y' })[0]).toMatch(/^RAZORPAY_WEBHOOK_SECRET:/));
});

describe('links in emails', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('ignore a forged host', async () => {
    requestHeaders.set('x-forwarded-host', 'evil.example');
    vi.stubEnv('APP_URL', 'https://crm.example.com/');
    expect(await siteOrigin()).toBe('https://crm.example.com');
    vi.stubEnv('APP_URL', '');
    vi.stubEnv('NODE_ENV', 'production');
    await expect(siteOrigin()).rejects.toThrow('APP_URL');
  });
});
