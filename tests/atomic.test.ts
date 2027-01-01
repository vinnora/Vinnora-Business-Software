/** DAT-01: a save is complete or did not happen, whichever step fails, and nothing is sent for one that did not. */
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteRecord, RecordError, saveRecord } from '@/lib/data/records';
import { mergeRecords } from '@/lib/data/merge';
import { afterCommit, getDb, inTransaction, inTransactionNow } from '@/lib/db';
import { withLock } from '@/lib/db/lock';
import { automationRuns, automations, objects, outbox, webhooks } from '@/lib/db/schema';
import { sendWaiting } from '@/lib/automation/outbox';
import { rawRecords } from '@/lib/finance/system';
import { ledgerOf, save, stored, workspace } from './helpers';

type W = Awaited<ReturnType<typeof workspace>>;
let w: W;
let customer: string;
let product: string;
let sent: { url: string; body: string; key: string | null }[] = [];
let answer = () => new Response('{}');

const objectId = async (name: string) => (await w.db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, w.orgId), eq(objects.apiName, name))))[0].id;
const automation = async (object: string, actions: unknown[]) =>
  (await w.db.insert(automations).values({ orgId: w.orgId, objectId: await objectId(object), name: `On ${object}`, trigger: 'updated', conditions: [], actions, isActive: true } as never).returning({ id: automations.id }))[0].id;

const TABLES = ['records', 'record_history', 'automation_runs', 'outbox', 'audit_events', 'objects'];
/** Everything the workspace holds, as one fingerprint. */
const snapshot = async () => {
  const out: Record<string, unknown> = {};
  for (const t of TABLES) out[t] = (await w.db.execute(sql.raw(`select count(*)::int n, md5(coalesce(string_agg(x::text, '|' order by x.id), '')) h from ${t} x`)) as unknown as { rows: unknown[] }).rows[0];
  return out;
};
/** From now on the n-th write to the database fails; 0 turns that off. */
const failAt = async (n: number) => {
  await w.db.execute(sql`select setval('test_writes', 1, false)`);
  await w.db.execute(sql`update test_fail set at = ${n}`);
};
const writes = async () => Number((await w.db.execute(sql`select case when is_called then last_value else 0 end n from test_writes`) as unknown as { rows: { n: number }[] }).rows[0].n);

/** Makes each write of the change fail in turn and checks that nothing is left of it, until it gets through. */
async function everyStep(prepare: () => Promise<() => Promise<unknown>>, complete: () => Promise<void>) {
  let failed = 0;
  for (let n = 1; n < 400; n++) {
    const change = await prepare();
    const before = await snapshot();
    await failAt(n);
    const error = await change().then(() => null, (e) => e as Error);
    const count = await writes();
    await failAt(0);
    if (error) {
      failed++;
      expect(error).toBeInstanceOf(RecordError);
      expect(error.message).toMatch(/nothing was saved/);
      expect(await snapshot()).toEqual(before);
    } else await complete();
    if (count < n) return { steps: n - 1, failed };
  }
  throw new Error('Never got through');
}

beforeAll(async () => {
  Object.assign(process.env, { RESEND_API_KEY: 'not-a-real-key', EMAIL_FROM: 'test@example.test' });
  w = await workspace();
  customer = await save(w.admin, 'Customer', null, { name: 'Asha Traders', email: 'asha@example.test', billingState: 'Karnataka' });
  product = await save(w.admin, 'Product', null, { name: 'Pump', unitPrice: 1000, gstRate: '18', productType: 'Goods' });
  await w.db.insert(webhooks).values({ orgId: w.orgId, name: 'Hook', url: 'https://hooks.example.test/in', secret: 's', events: ['created', 'updated', 'deleted'], objects: [], isActive: true } as never);
  await w.db.execute(sql`create sequence test_writes`);
  await w.db.execute(sql`create table test_fail (at int not null)`);
  await w.db.execute(sql`insert into test_fail values (0)`);
  await w.db.execute(sql`create function test_fail_write() returns trigger language plpgsql as $$ begin
    if (select at from test_fail) > 0 and nextval('test_writes') = (select at from test_fail) then raise exception 'the disk is full'; end if;
    return coalesce(new, old); end $$`);
  for (const t of TABLES) await w.db.execute(sql.raw(`create trigger test_fail_${t} before insert or update or delete on ${t} for each row execute function test_fail_write()`));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string, init: { body: string; headers: Record<string, string> }) => {
    if (inTransactionNow()) throw new Error('A message was sent before the change was saved');
    sent.push({ url, body: init.body, key: init.headers['Idempotency-Key'] ?? init.headers['X-Vinnora-Delivery'] ?? null });
    return answer();
  });
});
beforeEach(async () => {
  await w.db.delete(outbox);
  sent = [];
  answer = () => new Response('{}');
});

describe('a save that fails part-way', () => {
  it('issues an invoice with its ledger entry, history and messages, or not at all', async () => {
    let id = '';
    const r = await everyStep(
      async () => {
        id = await save(w.admin, 'Invoice', null, { customer, invoiceDate: '2026-12-01', status: 'Draft', placeOfSupply: 'Karnataka' });
        await save(w.admin, 'InvoiceLine', null, { invoice: id, product, quantity: 1, unitPrice: 1000, gstRate: '18' });
        await w.db.delete(outbox);
        return () => saveRecord(w.admin, 'Invoice', id, { status: 'Issued' });
      },
      async () => {
        expect((await stored(w.orgId, 'Invoice', id)).status).toBe('Issued');
        expect(await ledgerOf(w.orgId, 'Invoice', id)).toMatchObject({ entries: 1, total: 1180 });
      },
    );
    expect(r.failed).toBeGreaterThan(5);
    expect((await w.db.select().from(outbox)).length).toBeGreaterThan(0);
  }, 180_000);

  it('moves stock, its cost and its balance together, or not at all', async () => {
    const warehouse = await save(w.admin, 'Warehouse', null, { name: 'Main', code: 'MN' });
    const r = await everyStep(
      async () => () => saveRecord(w.admin, 'StockMove', null, { product, warehouse, moveType: 'Goods Receipt', quantity: 5, unitCost: 100, moveDate: '2026-12-01', status: 'Done' }, { skipDuplicateCheck: true }),
      async () => {
        const moves = (await rawRecords(w.orgId, 'StockMove')).filter((m) => m.data.status === 'Done').length;
        expect(moves).toBeGreaterThan(0);
      },
    );
    expect(r.failed).toBeGreaterThan(1);
    // Only the tries that got through are in stock.
    const moves = (await rawRecords(w.orgId, 'StockMove')).length;
    expect(moves).toBe(r.steps + 1 - r.failed);
  }, 180_000);

  it('deletes and merges as a whole', async () => {
    let id = '';
    await everyStep(
      async () => {
        id = await save(w.admin, 'Customer', null, { name: 'Temp', billingState: 'Karnataka' });
        await w.db.delete(outbox);
        return () => deleteRecord(w.admin, 'Customer', id);
      },
      async () => void expect((await rawRecords(w.orgId, 'Customer')).some((c) => c.id === id)).toBe(false),
    );
    const [a, b] = [await save(w.admin, 'Customer', null, { name: 'A' }), await save(w.admin, 'Customer', null, { name: 'B', phone: '9876543210' })];
    const before = await snapshot();
    await failAt(3);
    await expect(mergeRecords(w.admin, 'Customer', a, [b], { phone: b })).rejects.toThrow();
    await failAt(0);
    expect(await snapshot()).toEqual(before);
    await mergeRecords(w.admin, 'Customer', a, [b], { phone: b });
    expect((await stored(w.orgId, 'Customer', a)).phone).toBeTruthy();
  }, 180_000);

  it('keeps the save when only an automation fails, and says so in its log', async () => {
    const auto = await automation('Customer', [{ type: 'followUp', subject: 'Call', dueInDays: 1, assignTo: 'owner', priority: 'High' }, { type: 'email', to: ['email'], subject: 'Hello {{name}}', body: 'Hi' }]);
    const followUps = await objectId('FollowUp');
    await w.db.execute(sql.raw(`create function test_no_follow() returns trigger language plpgsql as $$ begin if new.object_id = '${followUps}' then raise exception 'no'; end if; return new; end $$`));
    await w.db.execute(sql`create trigger test_no_follow before insert on records for each row execute function test_no_follow()`);
    await save(w.admin, 'Customer', customer, { website: 'https://asha.example' });
    await w.db.execute(sql`drop trigger test_no_follow on records`);
    expect((await stored(w.orgId, 'Customer', customer)).website).toContain('asha');
    const run = async () => (await w.db.select().from(automationRuns).where(eq(automationRuns.automationId, auto)))[0];
    expect((await run()).steps.map((s) => s.status)).toEqual(['failed', 'sending']);
    await sendWaiting();
    expect(await run()).toMatchObject({ status: 'partial', steps: [{ status: 'failed' }, { status: 'done', message: 'Emailed asha@example.test' }] });
    await w.db.delete(automations).where(eq(automations.id, auto));
  });
});

describe('messages', () => {
  it('go out after the save, once', async () => {
    await save(w.admin, 'Customer', null, { name: 'New one' });
    expect(sent).toHaveLength(0);
    await Promise.all([sendWaiting(), sendWaiting(), sendWaiting()]);
    expect(sent.filter((s) => s.body.includes('New one'))).toHaveLength(1);
    expect(await w.db.select().from(outbox)).toHaveLength(0);
  });

  it('are tried again with the same key, then given up', async () => {
    answer = () => new Response('down', { status: 503 });
    await save(w.admin, 'Customer', null, { name: 'Retry me' });
    for (let i = 0; i < 6; i++) {
      await sendWaiting();
      await w.db.update(outbox).set({ nextAt: new Date(0) });
    }
    expect(sent).toHaveLength(4);
    expect(new Set(sent.map((s) => s.key)).size).toBe(1);
    expect((await w.db.select().from(outbox))[0]).toMatchObject({ attempts: 4, error: expect.stringContaining('503'), failedAt: expect.any(Date) });
  });
});

describe('transactions', () => {
  it('undo one step without the rest, and run what waits only when saved', async () => {
    const ran: string[] = [];
    await inTransaction(async () => {
      await afterCommit(() => ran.push('outer'));
      await inTransaction(async () => {
        await afterCommit(() => ran.push('inner'));
        await (await getDb()).execute(sql`select 1/0`);
      }).catch(() => {});
      await (await getDb()).execute(sql`select 1`);
      expect(ran).toEqual([]);
    });
    expect(ran).toEqual(['outer']);
    await inTransaction(async () => {
      await afterCommit(() => ran.push('never'));
      throw new Error('stop');
    }).catch(() => {});
    expect(ran).toEqual(['outer']);
  });

  it('let work with the same lock take turns', async () => {
    let inside = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        withLock('one', () =>
          withLock('one', async () => {
            expect(++inside).toBe(1);
            await new Promise((r) => setTimeout(r, 5));
            inside--;
          }),
        ),
      ),
    );
  });
});
