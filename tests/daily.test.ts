/** The daily jobs run by themselves, once a day, and go on where a crash left them (OPS-07). */
import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/lib/db';
import { jobRuns, objects, orgs, serviceErrors } from '@/lib/db/schema';
import { runDaily } from '@/lib/finance/daily';
import { patchData, rawRecords } from '@/lib/finance/system';
import { recurringCounts } from '@/lib/inventory/operations';
import { dailyProblems, localTime, runDailyJobs } from '@/lib/ops/daily';
import { checkService } from '@/lib/ops/health';
import { tasks, withRecord } from '@/lib/ops/tasks';
import { save, stored, workspace } from './helpers';

/** Saving this object fails `times` more times. */
const broken = vi.hoisted(() => ({ object: '', times: 0 }));
vi.mock('@/lib/data/records', async (original) => {
  const real = await original<typeof import('@/lib/data/records')>();
  return {
    ...real,
    saveRecord: async (...a: Parameters<typeof real.saveRecord>) => {
      if (a[1] === broken.object && broken.times > 0) {
        broken.times--;
        throw new Error('The connection was lost');
      }
      return real.saveRecord(...a);
    },
  };
});

type Space = Awaited<ReturnType<typeof workspace>>;
let w: Space;
let subscription = '';
let customer = '';
/** A moment in India. */
const at = (day: string, time = '09:00') => vi.setSystemTime(new Date(`${day}T${time}:00+05:30`));
const runs = async (orgId = w.orgId) => (await (await getDb()).select().from(jobRuns).where(eq(jobRuns.orgId, orgId))).sort((a, b) => `${a.job}${a.day}`.localeCompare(`${b.job}${b.day}`));
const invoices = async () => (await rawRecords(w.orgId, 'Invoice')).filter((i) => i.data.subscription === subscription);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2026-12-01');
  w = await workspace();
  customer = await save(w.admin, 'Customer', null, { name: 'Sundaram Textiles', billingState: 'Karnataka' });
  const product = await save(w.admin, 'Product', null, { name: 'Support plan', type: 'Service', gstRate: '18' });
  subscription = await save(w.admin, 'Subscription', null, { name: 'Support', customer, product, quantity: 1, unitPrice: 1000, billingPeriod: 'Monthly', startDate: '2026-12-01', nextInvoiceDate: '2026-12-10', status: 'Active' });
});
beforeEach(async () => {
  broken.times = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const db = await getDb();
  await db.delete(jobRuns);
  await db.delete(serviceErrors);
});
afterEach(() => vi.restoreAllMocks());

describe('the daily jobs', () => {
  it('run once a day for three days with nobody signed in', async () => {
    for (const day of ['2026-12-02', '2026-12-03', '2026-12-04']) {
      for (const time of ['05:30', '08:05', '08:10', '13:00']) {
        at(day, time);
        await runDailyJobs();
      }
    }
    const all = await runs();
    for (const job of ['finance', 'sales', 'inventory', 'people', 'fleet']) expect(all.filter((r) => r.job === job).map((r) => [r.day, r.status, r.attempts]), job).toEqual(['2026-12-02', '2026-12-03', '2026-12-04'].map((d) => [d, 'done', 1]));
    const [org] = await w.db.select().from(orgs).where(eq(orgs.id, w.orgId));
    expect(org.settings.finance?.lastDailyRun).toBe('2026-12-04');
  });

  it('keep to the morning of the workspace, and send customers nothing at night', async () => {
    at('2026-12-05', '05:59');
    expect(await runDailyJobs()).toEqual({ done: 0, failed: 0 });
    at('2026-12-05', '06:01');
    await runDailyJobs();
    expect((await runs()).map((r) => r.job)).toEqual(['fleet', 'inventory', 'people', 'sales']);
    at('2026-12-05', '22:00');
    await runDailyJobs();
    expect((await runs()).some((r) => r.job === 'finance')).toBe(false);
    expect(localTime('America/New_York', new Date('2026-12-05T02:00:00Z'))).toEqual({ day: '2026-12-04', hour: 21 });
    expect(localTime('Not/AZone', new Date('2026-12-05T20:00:00Z'))).toEqual({ day: '2026-12-06', hour: 1 });
  });

  it('leave suspended, unpaid and sandbox workspaces alone', async () => {
    at('2026-12-06');
    const [sandbox, unpaid, suspended] = [await workspace(), await workspace(), await workspace()];
    await w.db.update(orgs).set({ parentOrgId: w.orgId, sandboxName: 'uat' }).where(eq(orgs.id, sandbox.orgId));
    await w.db.update(orgs).set({ platform: { suspended: { at: '2026-12-01', by: 'Staff', reason: 'Test' } } as never }).where(eq(orgs.id, suspended.orgId));
    const [o] = await w.db.select().from(orgs).where(eq(orgs.id, unpaid.orgId));
    await w.db.update(orgs).set({ subscription: { ...o.subscription, paidUntil: '2026-01-01T00:00:00Z' } as never }).where(eq(orgs.id, unpaid.orgId));
    await runDailyJobs();
    for (const x of [sandbox, unpaid, suspended]) expect(await runs(x.orgId)).toEqual([]);
    expect((await runs()).length).toBe(5);
    for (const x of [sandbox, unpaid, suspended]) await w.db.delete(orgs).where(eq(orgs.id, x.orgId));
  });

  it('bill a subscription once when the work is cut off half-way and made again', async () => {
    at('2026-12-10');
    broken.object = 'InvoiceLine';
    broken.times = 1;
    await runDailyJobs();
    // Nothing of the half-made invoice stays, and the day is not ticked off.
    expect(await invoices()).toEqual([]);
    expect((await runs()).find((r) => r.job === 'finance')).toMatchObject({ status: 'failed', attempts: 1, error: 'Not finished: Subscriptions' });
    at('2026-12-10', '09:10');
    await runDailyJobs();
    expect(await invoices()).toEqual([]);
    at('2026-12-10', '09:16');
    await runDailyJobs();
    await runDailyJobs();
    expect(await invoices()).toHaveLength(1);
    expect((await runs()).find((r) => r.job === 'finance')).toMatchObject({ status: 'done', attempts: 2, error: null });
    expect((await stored(w.orgId, 'Subscription', subscription)).nextInvoiceDate).toBe('2027-01-10');
    // "Run now" at the same time as the schedule.
    await patchData(w.orgId, subscription, { nextInvoiceDate: '2026-12-10' });
    await Promise.all([runDaily(w.admin, '2026-12-10'), runDaily(w.admin, '2026-12-10')]);
    expect(await invoices()).toHaveLength(2);
  });

  it('take over from a server that is gone, but not from one still at work', async () => {
    at('2026-12-11');
    const now = new Date();
    const row = (job: string, minutes: number) => ({ orgId: w.orgId, job, day: '2026-12-11', status: 'running' as const, attempts: 1, startedAt: now, beatAt: new Date(now.getTime() - minutes * 60_000) });
    await w.db.insert(jobRuns).values([row('sales', 6), row('people', 1)]);
    await runDailyJobs();
    const all = await runs();
    expect(all.find((r) => r.job === 'sales')).toMatchObject({ status: 'done', attempts: 2 });
    expect(all.find((r) => r.job === 'people')).toMatchObject({ status: 'running', attempts: 1 });
  });

  it('give up after five tries, say so, and start again the next day', async () => {
    const vehicle = await save(w.admin, 'Vehicle', null, { name: 'KA01AB1234', insuranceExpiry: '2027-01-11' });
    const { DOC_WARN_DAYS } = await import('@/lib/metadata/fleet-objects');
    const due = new Date(Date.parse('2027-01-11') - DOC_WARN_DAYS * 86_400_000).toISOString().slice(0, 10);
    const next = new Date(Date.parse(due) + 86_400_000).toISOString().slice(0, 10);
    const todos = async () => (await rawRecords(w.orgId, 'FollowUp')).filter((f) => f.data.relatedId === vehicle);
    // The database refuses every new to-do.
    const [todo] = await w.db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, w.orgId), eq(objects.apiName, 'FollowUp')));
    await w.db.execute(sql.raw(`create function refuse() returns trigger language plpgsql as $fn$ begin raise exception 'Out of order'; end $fn$`));
    await w.db.execute(sql.raw(`create trigger refuse before insert on records for each row when (new.object_id = '${todo.id}') execute function refuse()`));
    for (const t of ['06:00', '06:20', '07:00', '08:10', '10:20', '14:00', '20:00']) {
      at(due, t);
      await runDailyJobs();
    }
    expect((await runs()).find((r) => r.job === 'fleet')).toMatchObject({ status: 'failed', attempts: 5 });
    expect(await dailyProblems()).toContainEqual({ job: 'fleet', workspaces: 1 });
    expect((await checkService()).find((c) => c.name === 'daily')).toMatchObject({ ok: false });
    expect(await todos()).toEqual([]);
    // The warning was due yesterday only, and still comes.
    await w.db.execute(sql`drop trigger refuse on records`);
    await w.db.insert(jobRuns).values({ orgId: w.orgId, job: 'fleet', day: new Date(Date.parse(due) - 86_400_000).toISOString().slice(0, 10), status: 'done', attempts: 1, startedAt: new Date(), beatAt: new Date() });
    at(next, '06:05');
    await runDailyJobs();
    expect(await todos()).toHaveLength(1);
    expect(await dailyProblems()).toEqual([]);
    // Made again from the start, the same warning isn't raised twice.
    await w.db.delete(jobRuns).where(eq(jobRuns.day, next));
    await runDailyJobs();
    expect(await todos()).toHaveLength(1);
  });
});

describe('the parts of a job', () => {
  it('go on when one record fails, and only ask for another try when that can help', async () => {
    const rows = (await rawRecords(w.orgId, 'Invoice')).slice(0, 2);
    const seen: string[] = [];
    const work = tasks('test daily', w.orgId);
    await work.each('things', rows, async (r) => {
      seen.push(r.id);
      await patchData(w.orgId, r.id, { notes: 'half' });
      if (seen.length === 1) throw new Error('Broken');
    });
    expect(seen).toHaveLength(2);
    expect((await stored(w.orgId, 'Invoice', rows[0].id)).notes).toBeUndefined();
    expect((await stored(w.orgId, 'Invoice', rows[1].id)).notes).toBe('half');
    expect(() => work.end()).toThrow('Not finished: things');
    const person = tasks('test daily', w.orgId);
    await person.step('closed period', async () => Promise.reject(Object.assign(new Error('The period is closed'), { status: 400 })));
    expect(() => person.end()).not.toThrow();
  });

  it('repeat a stock count once, also when two servers try', async () => {
    at('2026-12-20');
    const warehouse = await save(w.admin, 'Warehouse', null, { name: 'Main store' });
    const count = await save(w.admin, 'StockCount', null, { warehouse, countDate: '2026-12-13', status: 'Draft', recurrence: 'Weekly' });
    await patchData(w.orgId, count, { status: 'Done', nextCountDate: '2026-12-20' });
    const go = () => recurringCounts(tasks('inventory daily', w.orgId), w.admin, '2026-12-20');
    await Promise.all([go(), go()]);
    expect((await rawRecords(w.orgId, 'StockCount')).filter((c) => c.data.status === 'Draft')).toHaveLength(1);
  });

  it('skip a record that is gone', async () => {
    const fn = vi.fn();
    await withRecord(w.orgId, crypto.randomUUID(), fn);
    expect(fn).not.toHaveBeenCalled();
  });
});
