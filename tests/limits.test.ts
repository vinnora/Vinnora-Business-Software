/** SEC-05, SEC-15, SEC-18, SEC-20, APP-11: AI within a budget, public forms, addresses customers type in, settings. */
import { deflateSync } from 'node:zlib';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { webhookUrlProblem } from '@/lib/crm/webhooks';
import { orgs, rateLimits, usageCounters } from '@/lib/db/schema';
import { readWithAi } from '@/lib/finance/capture/ai';
import { pdfPages } from '@/lib/finance/capture/embedded';
import { privateAddress, safeFetch } from '@/lib/net/safe-fetch';
import { forgetOldLimits, publicLimit, uncount, within } from '@/lib/ops/rate-limit';
import { AiLimit, USAGE_LIMITS, usageOf, withAi } from '@/lib/ops/usage';
import { submitRating } from '@/lib/service/public-actions';
import { rateToken } from '@/lib/service/common';
import { changeSettings } from '@/lib/settings-store';
import { save, stored, workspace } from './helpers';

const now = vi.hoisted(() => ({ ip: '203.0.113.5', cu: null as unknown }));
vi.mock('@/lib/auth/current', async (original) => ({ ...(await original<object>()), requireUser: async () => now.cu }));
vi.mock('next/server', async () => (await import('../node_modules/next/server.js')).default);
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers({ 'x-forwarded-for': now.ip }) }));

let w: Awaited<ReturnType<typeof workspace>>;
beforeAll(async () => {
  w = await workspace();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
beforeEach(async () => {
  await w.db.delete(usageCounters);
  await w.db.delete(rateLimits);
});

describe('AI', () => {
  const call = async () => ({ usage: { input_tokens: 1000, output_tokens: 50 } });
  const org = async () => (await w.db.select().from(orgs).where(eq(orgs.id, w.orgId)))[0];

  it('stops at the month’s limit, also with many at once, and notes the tokens', async () => {
    await w.db.update(orgs).set({ subscription: { plan: 'free', apps: ['crm'], months: 1, users: 1, status: 'active' } as never }).where(eq(orgs.id, w.orgId));
    const max = USAGE_LIMITS.free.aiMonth;
    const r = await Promise.allSettled(Array.from({ length: max + 5 }, () => withAi(w.orgId, call)));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(max);
    expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(AiLimit);
    expect(await usageOf(await org())).toMatchObject({ ai: max, tokensIn: max * 1000, tokensOut: max * 50 });
  });

  it('doesn’t count one that failed', async () => {
    await expect(withAi(w.orgId, () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect((await usageOf(await org())).ai).toBe(0);
  });

  it('refuses a long PDF before it costs anything', async () => {
    const pages = '<< /Type /Page >>\n'.repeat(21);
    expect(pdfPages(Buffer.from(`%PDF-1.4\n<< /Type /Pages >>\n${pages}`))).toBe(21);
    const packed = deflateSync(Buffer.from(pages));
    const pdf = Buffer.concat([Buffer.from(`%PDF-1.5\n1 0 obj\n<< /Type /ObjStm /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`), packed, Buffer.from('\nendstream\nendobj\n')]);
    expect(pdfPages(pdf)).toBe(21);
    await expect(readWithAi(w.orgId, { bytes: pdf, contentType: 'application/pdf', fileName: 'a.pdf' } as never, {} as never, null)).rejects.toThrow('21 pages');
  });
});

describe('forms anyone can open', () => {
  it('count tries exactly, and start again when the time is over', async () => {
    const r = await Promise.all(Array.from({ length: 9 }, () => within('k', 4, 10)));
    expect(r.filter(Boolean)).toHaveLength(4);
    await w.db.update(rateLimits).set({ expiresAt: new Date(0) });
    expect(await within('k', 1, 10)).toBe(true);
    await uncount('k');
    expect(await within('k', 1, 10)).toBe(true);
    await w.db.update(rateLimits).set({ expiresAt: new Date(0) });
    await forgetOldLimits();
    expect(await w.db.select().from(rateLimits)).toHaveLength(0);
  });

  it('limit a connection, an address and a workspace, and keep no addresses', async () => {
    for (let i = 0; i < 10; i++) expect(await publicLimit('book', w.orgId)).toBeNull();
    expect(await publicLimit('book', w.orgId)).toContain('your connection');
    now.ip = '203.0.113.6';
    expect(await publicLimit('book', w.orgId)).toBeNull();
    for (let i = 0; i < 5; i++) expect(await publicLimit('apply', w.orgId, { address: 'Victim@Example.test', ip: null })).toBeNull();
    expect(await publicLimit('book', crypto.randomUUID(), { address: 'victim@example.test', ip: null })).toContain('this address');
    expect(await publicLimit('survey', w.orgId, { ip: null, perWorkspace: 1 })).toBeNull();
    expect(await publicLimit('survey', w.orgId, { ip: null, perWorkspace: 1 })).toContain('busy');
    expect(JSON.stringify(await w.db.select().from(rateLimits))).not.toMatch(/victim|203\.0/i);
  });

  it('refuse a flood of ratings', async () => {
    const ticket = await save(w.admin, 'Ticket', null, { subject: 'Broken', name: 'Broken' });
    const token = rateToken('t', ticket);
    now.ip = '203.0.113.7';
    const r: Awaited<ReturnType<typeof submitRating>>[] = [];
    for (let i = 0; i < 12; i++) r.push(await submitRating(token, { rating: '4 - Good', comment: `n${i}` }));
    expect(r.filter((x) => !x.ok && /connection/.test(x.error)).length).toBe(2);
    expect((await stored(w.orgId, 'Ticket', ticket)).ratingComment).toBe('n9');
  });
});

describe('addresses customers type in', () => {
  it('must be public, whatever they look like', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::ffff:10.0.0.1', '::ffff:a00:1', 'fd00::1', 'fe80::1', '64:ff9b::a00:1', 'nonsense']) expect(privateAddress(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '172.15.0.1', '2606:4700::1111']) expect(privateAddress(ip), ip).toBe(false);
    for (const url of ['http://127.0.0.1/', 'http://[::ffff:10.0.0.1]/', 'http://2130706433/', 'file:///etc/passwd']) await expect(safeFetch(url), url).rejects.toThrow('public');
    expect(webhookUrlProblem('http://shop.example')).toBeTruthy();
  });

  it('are checked where the name leads, before anything is sent', async () => {
    let hits = 0;
    const server = createServer((_, res) => (hits++, res.end('secret'))).listen(0);
    await new Promise((r) => server.once('listening', r));
    await expect(safeFetch(`http://localhost:${(server.address() as AddressInfo).port}/`)).rejects.toThrow('public');
    server.close();
    expect(hits).toBe(0);
  });
});

it('counts variants before making them', async () => {
  now.cu = w.admin;
  const { makeVariants } = await import('@/lib/sales/actions');
  const letters = [...'abcdefghijklmnopqrstuvwx'].join(',');
  const id = await save(w.admin, 'Product', null, { name: 'Shirt', unitPrice: 100, gstRate: '5', productType: 'Goods', variantAttributes: ['A', 'B', 'C', 'D'].map((k) => `${k}: ${letters}`).join('; ') });
  expect(await makeVariants('/app/crm', id)).toMatchObject({ ok: false, error: expect.stringContaining('3,31,776 variants') });
  await save(w.admin, 'Product', id, { variantAttributes: 'Size: S, M; Colour: Red' });
  expect(await makeVariants('/app/crm', id)).toMatchObject({ ok: true, message: 'Made 2 variants' });
});

it('keeps both of two settings changed at the same moment', async () => {
  await Promise.all(Array.from({ length: 6 }, (_, i) => changeSettings(w.orgId, (s) => ({ ...s, marketing: { ...s.marketing, smsCredits: (s.marketing?.smsCredits ?? 0) + 1 }, [`k${i}`]: i }) as never)));
  const [o] = await w.db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, w.orgId));
  expect(o.settings).toMatchObject({ k0: 0, k5: 5, marketing: { smsCredits: 6 } });
});
