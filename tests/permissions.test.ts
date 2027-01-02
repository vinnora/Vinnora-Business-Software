/** What people may do and see: system permissions (SEC-10), hidden fields (SEC-11) and sharing inside actions (SEC-12). */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userContext } from '@/lib/auth/current';
import { renderTemplate } from '@/lib/automation/engine';
import { canQueryField, listRecords } from '@/lib/data/records';
import { objects, profiles } from '@/lib/db/schema';
import { documentRecipient } from '@/lib/finance/email-document';
import type { CU } from '@/lib/finance/system';
import { parseImportFile, runImportBatch } from '@/lib/import/actions';
import * as marketing from '@/lib/marketing/actions';
import { describeObject } from '@/lib/metadata/describe';
import { SYSTEM_PERMISSIONS } from '@/lib/metadata/seed';
import { previewTemplate } from '@/lib/sales/actions';
import * as service from '@/lib/service/actions';
import { errorsOf, save, stored, workspace } from './helpers';

/** Who is signed in. */
const now = vi.hoisted(() => ({ cu: null as unknown }));
vi.mock('@/lib/auth/current', async (original) => ({ ...(await original<typeof import('@/lib/auth/current')>()), requireUser: async () => now.cu, getCurrentUser: async () => now.cu }));
vi.mock('next/server', async () => (await import('../node_modules/next/server.js')).default);
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));

let w: Awaited<ReturnType<typeof workspace>>;
const as = (cu: CU) => void (now.cu = cu);
const fresh = async (cu: CU) => (await userContext(cu.user.id, w.orgId))!;
type Profile = typeof profiles.$inferSelect;
/** Someone whose profile has these changes. */
async function personWith(name: string, change: (p: Profile) => Partial<Profile>): Promise<CU> {
  const [p] = await w.db.select().from(profiles).where(and(eq(profiles.orgId, w.orgId), eq(profiles.name, name)));
  const label = `${name} ${crypto.randomUUID().slice(0, 8)}`;
  await w.db.insert(profiles).values({ ...p, ...change(p), id: crypto.randomUUID(), name: label });
  return w.person(label);
}
const without = (...keys: string[]) => (p: Profile) => ({ systemPermissions: Object.fromEntries(Object.entries(p.systemPermissions).filter(([k]) => !keys.includes(k))) });
const tomorrow = () => new Date(Date.now() + 86400_000).toISOString();

beforeAll(async () => {
  w = await workspace();
});

describe('system permissions', () => {
  it('all do something', () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
    const code = files('src').filter((f) => !f.endsWith(path.join('metadata', 'seed.ts'))).map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(SYSTEM_PERMISSIONS.map((p) => p.key).filter((k) => !new RegExp(`\\b${k}\\b`).test(code))).toEqual([]);
  });

  it('Export Data is needed for every download', async () => {
    const { GET: records } = await import('@/app/api/records/export/route');
    const { GET: register } = await import('@/app/api/exports/sales-register/route');
    const { GET: fleet } = await import('@/app/api/fleet/costs/route');
    const { GET: mailings } = await import('@/app/app/[app]/mailings/export/route');
    const get = (q: string) => new NextRequest(`http://localhost/x?${q}`);
    const all = async () => [
      (await records(get('object=EmailCampaign'))).status,
      (await register(get('month=2026-12'))).status,
      (await fleet()).status,
      (await mailings(get('object=EmailCampaign'))).status,
    ];
    as(w.admin);
    expect(await all()).toEqual([200, 200, 200, 200]);
    // May read everything, but not take it away.
    as(await personWith('Standard User', () => ({ systemPermissions: { viewAllData: true } })));
    expect(await all()).toEqual([403, 403, 403, 403]);
  });

  it('Import Data is needed to import', async () => {
    const file = () => {
      const f = new FormData();
      f.set('object', 'Contact');
      f.set('file', new File(['Last Name\nRao\n'], 'people.csv'));
      return f;
    };
    as(await w.person('Marketing Manager'));
    expect(await parseImportFile(file())).toMatchObject({ ok: true });
    as(await personWith('Marketing Manager', without('importData')));
    expect(await parseImportFile(file())).toMatchObject({ ok: false, error: expect.stringContaining('permission') });
    expect(await runImportBatch('Contact', ['lastName'], [['Rao']], 2, { mode: 'create', matchBy: '', allowDuplicates: true })).toMatchObject({ ok: false, error: expect.stringContaining('permission') });
    const list = await save(w.admin, 'MailingList', null, { name: 'Everyone' });
    expect(await marketing.pasteSubscribers(list, 'Asha, asha@example.test')).toMatchObject({ ok: false });
  });

  it('Send Bulk Email is needed to send, schedule or start, by action or by saving', async () => {
    const limited = await personWith('Marketing Manager', without('sendBulkEmail'));
    const campaign = await save(limited, 'EmailCampaign', null, { name: 'Diwali', subject: 'Hello', body: 'Hello' });
    const journey = await save(limited, 'MarketingJourney', null, { name: 'Welcome' });
    as(limited);
    for (const r of [marketing.launchCampaign('EmailCampaign', campaign), marketing.scheduleCampaign('EmailCampaign', campaign, tomorrow()), marketing.pickWinner('EmailCampaign', campaign), marketing.journeyStatus(journey, 'Active')]) expect(await r).toMatchObject({ ok: false, error: expect.stringContaining('You can’t') });
    expect(await errorsOf(save(limited, 'EmailCampaign', campaign, { status: 'Scheduled', scheduledAt: tomorrow() }))).toHaveProperty('status');
    expect(await errorsOf(save(limited, 'MarketingJourney', journey, { status: 'Active' }))).toHaveProperty('status');
    const marketer = await w.person('Marketing Manager');
    as(marketer);
    const theirs = await save(marketer, 'EmailCampaign', null, { name: 'Onam', subject: 'Hello', body: 'Hello' });
    expect(await marketing.scheduleCampaign('EmailCampaign', theirs, tomorrow())).toMatchObject({ ok: true });
  });
});

describe('a field hidden from someone', () => {
  let limited: CU;
  beforeAll(async () => {
    const hidden = { read: false, edit: false };
    limited = await personWith('Standard User', (p) => ({ systemPermissions: { exportReports: true, importData: true, viewAllData: true }, fieldPermissions: { ...p.fieldPermissions, Customer: { email: hidden, phone: hidden } } }));
    await save(w.admin, 'Customer', null, { name: 'Hidden Ltd', email: 'secret@example.test', phone: '9845012345' });
  });

  it('cannot be found out by filtering or sorting', async () => {
    const byEmail = { filters: [{ field: 'email', operator: 'startsWith' as const, value: 'secret' }] };
    expect((await listRecords(w.admin, 'Customer', byEmail)).total).toBe(1);
    await expect(listRecords(limited, 'Customer', byEmail)).rejects.toMatchObject({ status: 403 });
    await expect(listRecords(limited, 'Customer', { sortField: 'email' })).rejects.toMatchObject({ status: 403 });
    expect((await listRecords(limited, 'Customer', { sortField: 'name' })).total).toBeGreaterThan(0);
    const obj = (await describeObject(w.orgId, 'Customer'))!;
    expect([canQueryField(limited, obj, 'email'), canQueryField(limited, obj, 'name')]).toEqual([false, true]);
  });

  it('is not used to match imported rows', async () => {
    as(limited);
    const r = await runImportBatch('Customer', ['name', 'email'], [['Hidden Ltd', 'secret@example.test']], 2, { mode: 'update', matchBy: 'email', allowDuplicates: true });
    expect(r.ok && r.results.some((x) => x.status === 'updated')).toBe(false);
  });

  it('is not in a download or a message they write', async () => {
    as(limited);
    const { GET } = await import('@/app/api/records/export/route');
    const csv = await (await GET(new NextRequest('http://localhost/x?object=Customer&format=csv'))).text();
    expect(csv).toContain('Hidden Ltd');
    expect(csv).not.toContain('secret@example.test');
    const obj = (await describeObject(w.orgId, 'Customer'))!;
    const c = (await listRecords(w.admin, 'Customer', { filters: [{ field: 'name', operator: 'equals', value: 'Hidden Ltd' }] })).records[0];
    const say = (cu: CU, system = false) => renderTemplate(cu, obj, c.id, c.values, '{{name}}: {{email}}', system);
    expect(await say(limited)).not.toContain('secret');
    expect(await say(limited)).toContain('Hidden Ltd');
    expect(await say(w.admin)).toContain('secret@example.test');
    // What the workspace itself sends isn't cut to what the person who set it off can see.
    expect(await say(limited, true)).toContain('secret@example.test');
  });
});

describe('a record that is not shared', () => {
  let owner: CU;
  let other: CU;
  beforeEach(async () => {
    const all = await w.db.select({ a: objects.apiName }).from(objects).where(eq(objects.orgId, w.orgId));
    const can = Object.fromEntries(all.map((o) => [o.a, { read: true, create: true, edit: true, delete: true }]));
    await w.db.update(objects).set({ defaultSharing: 'private' }).where(eq(objects.orgId, w.orgId));
    owner = await personWith('Marketing Manager', () => ({ objectPermissions: can }));
    other = await personWith('Marketing Manager', () => ({ objectPermissions: can }));
  });

  it('cannot be used through an action by naming its id', async () => {
    const campaign = await save(owner, 'EmailCampaign', null, { name: 'Mine', subject: 'Hello', body: 'Hello' });
    const project = await save(owner, 'Project', null, { name: 'Mine' });
    const ticket = await save(owner, 'Ticket', null, { subject: 'Mine' });
    const list = await save(owner, 'MailingList', null, { name: 'Mine' });
    as(other);
    for (const r of [
      marketing.launchCampaign('EmailCampaign', campaign),
      marketing.scheduleCampaign('EmailCampaign', campaign, tomorrow()),
      marketing.testCampaign('EmailCampaign', campaign, 'me@example.test'),
      marketing.pasteSubscribers(list, 'Asha, asha@example.test'),
      service.quickTask(project, 'Sneak in'),
      service.postProjectUpdate(project, { status: 'On Track', summary: 'x', name: 'x' }),
      service.startTimerAction({ project }),
      service.replyToTicket(ticket, { text: 'Hello' }),
    ])
      expect(await r).toMatchObject({ ok: false });
    expect((await listRecords(w.admin, 'ProjectTask', { filters: [{ field: 'name', operator: 'contains', value: 'Sneak' }] })).total).toBe(0);
    expect((await stored(w.orgId, 'EmailCampaign', campaign)).status ?? 'Draft').toBe('Draft');
    as(owner);
    expect(await service.quickTask(project, 'My own task')).toMatchObject({ ok: true });
  });

  it('gives a message its name only, and its email to nobody', async () => {
    const customer = await save(owner, 'Customer', null, { name: 'Private Ltd', email: 'private@example.test', phone: '9845012345' });
    const contact = await save(w.admin, 'Contact', null, { firstName: 'Asha', lastName: 'Rao', customer, ownerId: other.user.id });
    const quote = await save(w.admin, 'Quotation', null, { customer, quoteDate: '2026-12-01', ownerId: other.user.id });
    const template = await save(other, 'EmailTemplate', null, { name: 'T', subject: '{{customer.name}}', body: '[{{customer.phone}}]', sendTo: 'Customer' });
    as(await fresh(other));
    const seen = (await previewTemplate('Contact', contact, template))!;
    expect(seen.subject).toBe('Private Ltd');
    expect(JSON.stringify(seen)).not.toMatch(/98450|private@example/);
    expect(await documentRecipient('Quotation', quote)).toBe('');
    as(w.admin);
    expect(await documentRecipient('Quotation', quote)).toBe('private@example.test');
    expect((await previewTemplate('Contact', contact, template))!.body).toContain('98450 12345');
  });
});
