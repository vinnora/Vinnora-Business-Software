/**
 * SEC-04, APP-08, APP-09, APP-10: what a workspace may send, campaigns that are sent once and tried again,
 * reminders, and WhatsApp from the workspace's own number. Resend and Meta are stand-ins.
 */
import { eq, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { outbox, orgs, rateLimits, usageCounters, users } from '@/lib/db/schema';
import { sendWaiting } from '@/lib/automation/outbox';
import { sendEmail } from '@/lib/automation/senders';
import { runDaily } from '@/lib/finance/daily';
import { adminContext, patchData, rawRecord, rawRecords } from '@/lib/finance/system';
import { insertRows, seal } from '@/lib/marketing/common';
import { processQueue, sendTrace } from '@/lib/marketing/mailing';
import { runMarketingIfDue } from '@/lib/marketing/runner';
import { sendMessage } from '@/lib/marketing/whatsapp';
import { allowMessage, noteBadEmail, resumeEmail, USAGE_LIMITS, usageOf } from '@/lib/ops/usage';
import { bookingReminders } from '@/lib/service/appointments';
import { runServiceIfDue } from '@/lib/service/runner';
import { issuedInvoice, save, stored, workspace } from './helpers';

vi.mock('next/server', async () => (await import('../node_modules/next/server.js')).default);

type W = Awaited<ReturnType<typeof workspace>>;
let w: W;
let calls: { url: string; body: Record<string, never> & { to: string[] | string }; key: string | null }[] = [];
let answer: () => Response = () => new Response('{"id":"m1"}');

const PAID = { plan: 'standard', apps: ['crm', 'finance', 'marketing'], months: 12, users: 50, status: 'active', paidUntil: '2099-01-01T00:00:00Z', startedAt: '2026-01-01T00:00:00Z' };
const FREE = { plan: 'free', apps: ['crm'], months: 1, users: 1, status: 'active', startedAt: '2026-01-01T00:00:00Z' };
const plan = (orgId: string, subscription: unknown) => w.db.update(orgs).set({ subscription: subscription as never }).where(eq(orgs.id, orgId));
const mail = (org: string | null, ...to: string[]) => sendEmail({ org, fromName: 'A', to, subject: 'Hi', text: 'Hi' });
const used = async () => (await usageOf((await w.db.select().from(orgs).where(eq(orgs.id, w.orgId)))[0])).emailToday;

beforeAll(async () => {
  Object.assign(process.env, { RESEND_API_KEY: 'not-a-real-key', EMAIL_FROM: 'hello@example.test' });
  w = await workspace();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string, init: { body: string; headers: Record<string, string> }) => {
    calls.push({ url: String(url), body: JSON.parse(init.body), key: init.headers['Idempotency-Key'] ?? null });
    return answer();
  });
});
beforeEach(async () => {
  calls = [];
  answer = () => new Response('{"id":"m1","messages":[{"id":"wa1"}]}');
  await w.db.delete(usageCounters);
  await w.db.delete(rateLimits);
  await w.db.delete(outbox);
  await plan(w.orgId, PAID);
  await w.db.update(orgs).set({ platform: null }).where(eq(orgs.id, w.orgId));
});

describe('what a workspace may send', () => {
  it('stops at the day’s limit, also with many at once, and says when it goes on', async () => {
    await plan(w.orgId, FREE);
    const max = USAGE_LIMITS.free.emailDay;
    await w.db.insert(usageCounters).values({ orgId: w.orgId, kind: 'email', period: (await import('@/lib/india')).istDay(), used: max - 3 });
    const all = await Promise.all(Array.from({ length: 8 }, (_, i) => mail(w.orgId, `p${i}@example.test`)));
    expect(all.filter((r) => r.status === 'done')).toHaveLength(3);
    expect(calls).toHaveLength(3);
    const no = all.find((r) => r.status === 'failed')!;
    expect(no.message).toContain(`limit of ${max} emails`);
    expect(no.later!.getTime()).toBeGreaterThan(Date.now());
    // A paid plan goes further, and Vinnora's own mail (sign-in, billing) is never held up.
    await plan(w.orgId, PAID);
    expect((await mail(w.orgId, 'x@example.test')).status).toBe('done');
    expect((await mail(null, 'y@example.test')).status).toBe('done');
  });

  it('counts each address, and nothing that did not go out', async () => {
    await mail(w.orgId, 'a@example.test', 'b@example.test');
    expect(await used()).toBe(2);
    answer = () => new Response('no', { status: 500 });
    await mail(w.orgId, 'c@example.test');
    answer = () => {
      throw new Error('no network');
    };
    await mail(w.orgId, 'c@example.test').catch(() => {});
    expect(await used()).toBe(2);
  });

  it('sends nothing for a suspended or unpaid workspace', async () => {
    await w.db.update(orgs).set({ platform: { suspended: { at: '2026-12-01T00:00:00Z', reason: 'spam' } } as never }).where(eq(orgs.id, w.orgId));
    expect(await mail(w.orgId, 'a@example.test')).toMatchObject({ status: 'skipped', message: expect.stringContaining('suspended') });
    expect(await runMarketingIfDue(w.orgId, '', true)).toBeNull();
    expect(await runServiceIfDue(w.orgId, true)).toEqual([]);
    await w.db.update(orgs).set({ platform: null }).where(eq(orgs.id, w.orgId));
    await plan(w.orgId, { ...PAID, paidUntil: '2026-01-01T00:00:00Z' });
    expect((await mail(w.orgId, 'a@example.test')).status).toBe('skipped');
    expect(calls).toHaveLength(0);
  });

  it('lets a sandbox email its own team only, within the limit of the live workspace', async () => {
    const [sb] = await w.db.insert(orgs).values({ name: 'Box', legalName: 'Box', stateCode: '29', industry: 'other', parentOrgId: w.orgId, sandboxName: 'uat' } as never).returning({ id: orgs.id });
    const me = w.admin.user.email;
    expect((await mail(sb.id, `${me}.uat`, 'customer@example.test')).status).toBe('done');
    expect(calls[0].body.to).toEqual([me]);
    expect((await mail(sb.id, 'customer@example.test')).status).toBe('skipped');
    expect(await allowMessage(sb.id, { channel: 'whatsapp', to: ['919876543210'] })).toMatchObject({ ok: false, skip: true });
    expect(await runMarketingIfDue(sb.id, '', true)).toBeNull();
    expect(await used()).toBe(1);
  });

  it('pauses after too many bounces or spam reports, until staff allow it', async () => {
    await w.db.insert(usageCounters).values({ orgId: w.orgId, kind: 'email', period: (await import('@/lib/india')).istDay(), used: 100 });
    for (let i = 0; i < 9; i++) await noteBadEmail(w.orgId, 'bounced');
    expect((await mail(w.orgId, 'a@example.test')).status).toBe('done');
    await noteBadEmail(w.orgId, 'bounced');
    expect(await mail(w.orgId, 'a@example.test')).toMatchObject({ status: 'failed', message: expect.stringContaining('paused'), later: expect.any(Date) });
    await resumeEmail(w.orgId);
    expect((await mail(w.orgId, 'a@example.test')).status).toBe('done');
    for (let i = 0; i < 3; i++) await noteBadEmail(w.orgId, 'complained');
    expect((await mail(w.orgId, 'a@example.test')).message).toContain('marked as spam');
  });

  it('hears of bounces from Resend, for the workspace it was sent for', async () => {
    process.env.RESEND_WEBHOOK_SECRET = `whsec_${Buffer.from('a test secret').toString('base64')}`;
    await mail(w.orgId, 'gone@example.test');
    const tags = calls[0].body.tags as { name: string; value: string }[];
    expect(tags).toContainEqual({ name: 'workspace', value: w.orgId });
    const { POST } = await import('@/app/api/m/resend/route');
    const { createHmac } = await import('node:crypto');
    const body = JSON.stringify({ type: 'email.bounced', data: { email_id: 'x1', to: ['gone@example.test'], bounce: { type: 'Permanent' }, tags: Object.fromEntries(tags.map((t) => [t.name, t.value])) } });
    const at = String(Math.floor(Date.now() / 1000));
    const sig = createHmac('sha256', Buffer.from('a test secret')).update(`id1.${at}.${body}`).digest('base64');
    const post = (s: string) => POST(new Request('http://x/api/m/resend', { method: 'POST', body, headers: { 'svix-id': 'id1', 'svix-timestamp': at, 'svix-signature': `v1,${s}` } }) as never);
    expect((await post('bad')).status).toBeGreaterThanOrEqual(400);
    expect((await post(sig)).status).toBe(200);
    expect((await usageOf({ id: w.orgId, subscription: null })).week.bounced).toBe(1);
  });

  it('puts an automation’s email off to the next day, without giving it up', async () => {
    await plan(w.orgId, FREE);
    await w.db.insert(usageCounters).values({ orgId: w.orgId, kind: 'email', period: (await import('@/lib/india')).istDay(), used: USAGE_LIMITS.free.emailDay });
    await w.db.insert(outbox).values({ orgId: w.orgId, kind: 'email', payload: { fromName: 'A', to: ['later@example.test'], subject: 'S', text: 'T' } } as never);
    await sendWaiting();
    const [row] = await w.db.select().from(outbox);
    expect(row).toMatchObject({ attempts: 0, failedAt: null });
    expect(row.nextAt.getTime()).toBeGreaterThan(Date.now());
    await w.db.delete(usageCounters);
    await w.db.update(outbox).set({ nextAt: new Date(0) });
    await sendWaiting();
    expect(calls.map((c) => c.body.to)).toEqual([['later@example.test']]);
  });
});

describe('campaigns', () => {
  const campaign = async (n: number) => {
    const [id] = await insertRows(w.orgId, 'EmailCampaign', [{ name: 'Diwali', data: { subject: 'Offer', body: '<p>Hello {{name}}</p>', status: 'Sending', audience: 'All Customers' } }]);
    const traces = await insertRows(w.orgId, 'MailingTrace', Array.from({ length: n }, (_, i) => ({ name: `Email ${i}`, data: { channel: 'Email', status: 'Queued', emailCampaign: id, variant: id, recipient: `P${i}`, email: `c${i}@example.test`, personObject: 'Customer' } })));
    return { id, traces, c: (await rawRecord(w.orgId, 'EmailCampaign', id))! };
  };
  const queued = (id: string) => rawRecords(w.orgId, 'MailingTrace', sql`data->>'emailCampaign' = ${id} and data->>'status' = 'Queued'`);

  it('send each message once, though several servers work on them', async () => {
    const { id } = await campaign(12);
    await Promise.all([processQueue(w.orgId, 'https://x.test'), processQueue(w.orgId, 'https://x.test'), processQueue(w.orgId, 'https://x.test')]);
    expect(calls.map((c) => String(c.body.to)).sort()).toEqual([...new Set(calls.map((c) => String(c.body.to)))].sort());
    expect(calls).toHaveLength(12);
    expect(await stored(w.orgId, 'EmailCampaign', id)).toMatchObject({ status: 'Sent', sentCount: 12 });
  });

  it('try a message again after a passing fault, with the same key, and then give up', async () => {
    const { id, traces, c } = await campaign(1);
    answer = () => new Response('busy', { status: 429 });
    for (let i = 0; i < 6; i++) {
      await processQueue(w.orgId, 'https://x.test');
      if (i < 3) expect(await stored(w.orgId, 'MailingTrace', traces[0])).toMatchObject({ status: 'Queued', _tries: i + 1 });
      // Not before its time.
      const before = calls.length;
      await processQueue(w.orgId, 'https://x.test');
      expect(calls).toHaveLength(before);
      if ((await queued(id)).length) await patchData(w.orgId, traces[0], { _nextTry: null });
    }
    expect(calls).toHaveLength(4);
    expect(new Set(calls.map((x) => x.key))).toEqual(new Set([traces[0]]));
    expect(await stored(w.orgId, 'MailingTrace', traces[0])).toMatchObject({ status: 'Failed', error: expect.stringContaining('429') });
    expect(await stored(w.orgId, 'EmailCampaign', c.id)).toMatchObject({ failedCount: 1 });
  });

  it('don’t try again what was refused for good', async () => {
    const { traces } = await campaign(1);
    answer = () => new Response('bad address', { status: 422 });
    await processQueue(w.orgId, 'https://x.test');
    expect(await stored(w.orgId, 'MailingTrace', traces[0])).toMatchObject({ status: 'Failed' });
  });

  it('go on the next day when the day’s limit is reached', async () => {
    await plan(w.orgId, FREE);
    const { id } = await campaign(USAGE_LIMITS.free.bulkDay + 5);
    await processQueue(w.orgId, 'https://x.test');
    expect(calls).toHaveLength(USAGE_LIMITS.free.bulkDay);
    const left = await queued(id);
    expect(left).toHaveLength(5);
    expect(left.every((t) => String(t.data._nextTry) > new Date().toISOString() && String(t.data.error).includes('tomorrow'))).toBe(true);
    expect((await stored(w.orgId, 'EmailCampaign', id)).status).toBe('Sending');
    await processQueue(w.orgId, 'https://x.test');
    expect(calls).toHaveLength(USAGE_LIMITS.free.bulkDay);
    // Other email still goes out: campaigns can't use up the whole day.
    expect((await mail(w.orgId, 'invoice@example.test')).status).toBe('done');
    await w.db.delete(usageCounters);
    for (const t of left) await patchData(w.orgId, t.id, { _nextTry: null });
    await processQueue(w.orgId, 'https://x.test');
    expect(await queued(id)).toHaveLength(0);
  });

  it('take over an email whose server stopped, but not an SMS that may have gone out', async () => {
    const { traces, c } = await campaign(1);
    await patchData(w.orgId, traces[0], { _claimed: true, _tries: 1, _nextTry: '2026-01-01T00:00:00Z' });
    expect((await sendTrace(w.orgId, 'https://x.test', (await rawRecord(w.orgId, 'MailingTrace', traces[0]))!, c)).status).toBe('done');
    const [sms] = await insertRows(w.orgId, 'MailingTrace', [{ name: 'SMS', data: { channel: 'SMS', status: 'Queued', mobile: '919876543210', isTest: true, _claimed: true, _tries: 1, _nextTry: '2026-01-01T00:00:00Z' } }]);
    await sendTrace(w.orgId, 'https://x.test', (await rawRecord(w.orgId, 'MailingTrace', sms))!, c);
    expect(await stored(w.orgId, 'MailingTrace', sms)).toMatchObject({ status: 'Failed', error: expect.stringContaining('may have gone out') });
  });
});

describe('reminders', () => {
  it('of a booking are noted and queued together, once', async () => {
    const [type] = await insertRows(w.orgId, 'AppointmentType', [{ name: 'Demo', data: { slug: 'demo', durationMinutes: 30, reminderHours: 24, timezone: 'Asia/Kolkata' } }]);
    const [a] = await insertRows(w.orgId, 'Appointment', [{ name: 'APT-1', data: { appointmentType: type, bookedBy: 'Asha', email: 'asha@example.test', startAt: new Date(Date.now() + 3600_000).toISOString(), status: 'Booked' } }]);
    const admin = (await adminContext(w.orgId))!;
    const n = await Promise.all([bookingReminders(admin), bookingReminders(admin)]);
    expect(n[0] + n[1]).toBe(1);
    await sendWaiting();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect((await stored(w.orgId, 'Appointment', a)).reminderSentAt).toBeTruthy();
    expect(await bookingReminders(admin)).toBe(0);
  });

  it('of an overdue invoice go out once, and stay due while there is no way to send them', async () => {
    const customer = await save(w.admin, 'Customer', null, { name: 'Late Payer', email: 'late@example.test', billingState: 'Karnataka' });
    const product = await save(w.admin, 'Product', null, { name: 'Pump', unitPrice: 10000, gstRate: '18', productType: 'Service' });
    const inv = await issuedInvoice(w.admin, customer, product, { dueDate: '2026-12-05' });
    for (const l of await rawRecords(w.orgId, 'DunningLevel')) await patchData(w.orgId, l.id, { isActive: false });
    const level = await save(w.admin, 'DunningLevel', null, { name: 'First', daysOverdue: 1, channels: ['Email'] });
    await w.db.delete(outbox);
    await new Promise((r) => setTimeout(r, 50));
    calls = [];
    const cu = { ...w.admin, org: { ...w.admin.org, settings: { ...w.admin.org.settings, finance: { reminders: { enabled: true } } } } } as never;
    delete process.env.RESEND_API_KEY;
    await runDaily(cu, '2026-12-20', 'https://x.test');
    expect((await stored(w.orgId, 'Invoice', inv)).dunningLevel).toBeUndefined();
    process.env.RESEND_API_KEY = 'not-a-real-key';
    await runDaily(cu, '2026-12-21', 'https://x.test');
    await runDaily(cu, '2026-12-22', 'https://x.test');
    await sendWaiting();
    await vi.waitFor(() => expect(calls.filter((c) => String(c.body.subject).startsWith('Payment reminder'))).toHaveLength(1));
    expect((await stored(w.orgId, 'Invoice', inv)).dunningLevel).toBe(level);
  });
});

describe('WhatsApp by itself', () => {
  const to = '+91 98765 43210';
  let account: string;

  it('needs the workspace’s own number', async () => {
    expect(await sendMessage(w.orgId, to, 'Hi')).toMatchObject({ status: 'skipped', message: expect.stringContaining('not connected') });
    [account] = await insertRows(w.orgId, 'WhatsappAccount', [{ name: 'Shop', data: { phoneNumberId: '12345', isDefault: true, status: 'Connected', _secret: seal('a-test-token-not-a-real-one') } }]);
  });

  it('uses an approved template outside the 24 hours, and plain text within them', async () => {
    expect(await sendMessage(w.orgId, to, 'Hi')).toMatchObject({ status: 'skipped', message: expect.stringContaining('Use for Automatic Messages') });
    await insertRows(w.orgId, 'WhatsappTemplate', [
      { name: 'Two', data: { account, templateName: 'two', language: 'en', body: '{{1}} and {{2}}', status: 'Approved', forAutomations: true } },
      { name: 'Update', data: { account, templateName: 'update', language: 'en', body: 'News: {{1}} Reply for help.', status: 'Approved', forAutomations: true } },
    ]);
    expect((await sendMessage(w.orgId, to, 'Your order\n\nis ready')).status).toBe('done');
    expect(calls[0].url).toContain('/12345/messages');
    expect(calls[0].body).toMatchObject({ type: 'template', template: { name: 'update', components: [{ type: 'body', parameters: [{ type: 'text', text: 'Your order is ready' }] }] } });
    const [chat] = await insertRows(w.orgId, 'ChatConversation', [{ name: 'Asha', data: { channel: 'WhatsApp', whatsappAccount: account, mobile: to, lastInboundAt: new Date().toISOString() } }]);
    expect((await sendMessage(w.orgId, to, 'Plain')).status).toBe('done');
    expect(calls[1].body).toMatchObject({ type: 'text', text: { body: 'Plain' } });
    expect((await stored(w.orgId, 'ChatConversation', chat))._messages).toMatchObject([{ dir: 'out', text: 'Plain' }]);
  });
});

it('a sandbox can’t email someone who was deactivated', async () => {
  await w.db.update(users).set({ isActive: false }).where(eq(users.id, w.admin.user.id));
  const [sb] = await w.db.select({ id: orgs.id }).from(orgs).where(eq(orgs.parentOrgId, w.orgId));
  expect((await mail(sb.id, `${w.admin.user.email}.uat`)).status).toBe('skipped');
});
