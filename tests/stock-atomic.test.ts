/** STK-06: a stock movement and all that follows from it is there or it is not, and a repeat of one that went through changes nothing. */
import { eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/v1/objects/[object]/route';
import { userContext } from '@/lib/auth/current';
import { saveRecordAction } from '@/lib/data/actions';
import { forgetOldRequests, whole } from '@/lib/data/once';
import { saveRecord } from '@/lib/data/records';
import { orgs, requestKeys } from '@/lib/db/schema';
import { rawRecords, type CU } from '@/lib/finance/system';
import { quickMove, receivePO, saveStockCounts, splitStockPackage, startStockCount, validatePickBatch } from '@/lib/inventory/actions';
import { onHand } from '@/lib/inventory/stock';
import { produceWorkOrder, recordOperation } from '@/lib/manufacturing/actions';
import { dispatchSalesOrder } from '@/lib/sales/actions';
import { breaking } from './breaking';
import { ledgerOf, save, stored, workspace } from './helpers';

const signedIn = vi.hoisted(() => ({ cu: null as unknown }));
vi.mock('@/lib/auth/current', async (original) => ({ ...(await original<object>()), requireUser: async () => signedIn.cu, getCurrentUser: async () => signedIn.cu }));
vi.mock('@/lib/crm/api-auth', () => ({ apiUser: async () => signedIn.cu }));

let w: Awaited<ReturnType<typeof workspace>>;
let db: Awaited<ReturnType<typeof breaking>>;
let cu: CU;
let main: string;
let shop: string;
let vendor: string;
let customer: string;
let n = 0;
const DAY = '2026-12-10';
const APP = '/app/operations';

const product = (more: Record<string, unknown> = {}) => save(cu, 'Product', null, { name: `Item ${++n}`, productType: 'Goods', unitPrice: 100, gstRate: '18', ...more });
const receive = (item: string, quantity: number, unitCost = 100) => save(cu, 'StockMove', null, { product: item, warehouse: main, moveType: 'Goods Receipt', quantity, unitCost, moveDate: DAY, status: 'Done' });
const movesOf = async (...items: string[]) => (await rawRecords(w.orgId, 'StockMove')).filter((m) => items.includes(String(m.data.product)));
const order = async (...items: [string, number][]) => {
  const po = await save(cu, 'PurchaseOrder', null, { vendor, orderDate: DAY, status: 'Draft' });
  const lines: string[] = [];
  for (const [item, quantity] of items) lines.push(await save(cu, 'PurchaseOrderLine', null, { purchaseOrder: po, product: item, quantity, unitPrice: 50, gstRate: '18' }));
  await save(cu, 'PurchaseOrder', po, { status: 'Confirmed' });
  return { po, lines };
};
const sale = async (...items: [string, number][]) => {
  const so = await save(cu, 'SalesOrder', null, { customer, orderDate: DAY, status: 'Draft' });
  const lines: string[] = [];
  for (const [item, quantity] of items) lines.push(await save(cu, 'SalesOrderLine', null, { salesOrder: so, product: item, quantity, unitPrice: 100, gstRate: '18' }));
  await save(cu, 'SalesOrder', so, { status: 'Confirmed' });
  return { so, lines };
};

beforeAll(async () => {
  w = await workspace();
  const [o] = await w.db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, w.orgId));
  await w.db.update(orgs).set({ settings: { ...o.settings, inventory: { perpetual: true, perpetualFrom: '2026-12-01' } } as never }).where(eq(orgs.id, w.orgId));
  signedIn.cu = cu = (await userContext(w.admin.user.id, w.orgId))!;
  main = await save(cu, 'Warehouse', null, { name: 'Main' });
  shop = await save(cu, 'Warehouse', null, { name: 'Shop' });
  vendor = await save(cu, 'Vendor', null, { name: 'Steel Co' });
  customer = await save(cu, 'Customer', null, { name: 'Asha Traders', billingState: 'Karnataka' });
  await receive(await product(), 1); // the chart of accounts is there
  db = await breaking(w.db);
  vi.spyOn(console, 'error').mockImplementation(() => {});
}, 120_000);

describe('a movement that fails at any step', () => {
  it('leaves no half of a transfer', async () => {
    let p = '';
    const r = await db.everyStep(
      async () => {
        p = await product();
        await receive(p, 10);
        return () => saveRecord(cu, 'StockMove', null, { product: p, warehouse: main, toWarehouse: shop, moveType: 'Transfer Out', quantity: 4, moveDate: DAY, status: 'Done' });
      },
      async () => {
        const [out, into] = ['Transfer Out', 'Transfer In'].map((t) => movesOf(p).then((m) => m.filter((x) => x.data.moveType === t)));
        expect([(await out).length, (await into).length, await onHand(w.orgId, p, main), await onHand(w.orgId, p, shop)]).toEqual([1, 1, 6, 4]);
      },
    );
    expect(r.failed).toBe(r.steps);
    expect(r.failed).toBeGreaterThan(5);
  }, 300_000);

  it('leaves no receipt without its ledger entry, serial numbers and value', async () => {
    let p = '';
    const r = await db.everyStep(
      async () => {
        p = await product({ tracking: 'Serial Number' });
        return () => saveRecord(cu, 'StockMove', null, { product: p, warehouse: main, moveType: 'Goods Receipt', quantity: 2, unitCost: 100, batchNo: `${p}-1,${p}-2`, moveDate: DAY, status: 'Done' });
      },
      async () => {
        const moves = await movesOf(p);
        expect(moves).toHaveLength(2);
        for (const m of moves) expect(await ledgerOf(w.orgId, 'StockMove', m.id)).toMatchObject({ entries: 1, total: 100 });
        expect((await stored(w.orgId, 'Product', p)).stockValue).toBe(200);
      },
    );
    expect(r.failed).toBe(r.steps);
  }, 300_000);

  it('receives every line of an order, or none', async () => {
    let [a, b, po] = ['', '', ''];
    const r = await db.everyStep(
      async () => {
        [a, b] = [await product(), await product()];
        const o = await order([a, 5], [b, 3]);
        po = o.po;
        return () => receivePO(APP, po, { warehouse: main, quantities: { [o.lines[0]]: 5, [o.lines[1]]: 3 } }, crypto.randomUUID());
      },
      async () => {
        expect([await onHand(w.orgId, a), await onHand(w.orgId, b)]).toEqual([5, 3]);
        expect((await stored(w.orgId, 'PurchaseOrder', po)).status).toBe('Received');
      },
    );
    expect(r.failed).toBe(r.steps);
  }, 300_000);

  it('dispatches a whole pick batch, or none of it', async () => {
    let p = '';
    let batch = '';
    const r = await db.everyStep(
      async () => {
        p = await product();
        await receive(p, 10);
        batch = await save(cu, 'PickBatch', null, { warehouse: main, status: 'Draft', pickingMethod: 'Batch' });
        for (const q of [2, 3]) await save(cu, 'SalesOrder', (await sale([p, q])).so, { pickBatch: batch });
        return () => validatePickBatch(APP, batch);
      },
      async () => {
        expect(await onHand(w.orgId, p)).toBe(5);
        expect((await stored(w.orgId, 'PickBatch', batch)).status).toBe('Done');
      },
    );
    expect(r.failed).toBe(r.steps);
  }, 300_000);

  it('applies a whole count, or none of it', async () => {
    let p = '';
    let count = '';
    const r = await db.everyStep(
      async () => {
        p = await product();
        const place = await save(cu, 'Warehouse', null, { name: `Place ${++n}` });
        await save(cu, 'StockMove', null, { product: p, warehouse: place, moveType: 'Goods Receipt', quantity: 10, unitCost: 100, moveDate: DAY, status: 'Done' });
        count = await save(cu, 'StockCount', null, { warehouse: place, countDate: DAY, status: 'Draft' });
        expect(await startStockCount(APP, count)).toMatchObject({ ok: true });
        const [line] = (await rawRecords(w.orgId, 'StockCountLine')).filter((l) => l.data.stockCount === count);
        return () => saveStockCounts(APP, count, { [line.id]: 7 }, true);
      },
      async () => {
        expect(await onHand(w.orgId, p)).toBe(7);
        expect((await stored(w.orgId, 'StockCount', count)).status).toBe('Done');
      },
    );
    expect(r.failed).toBe(r.steps);
  }, 300_000);

  it('makes goods and uses up their parts together, or not at all', async () => {
    let [made, part] = ['', ''];
    const r = await db.everyStep(
      async () => {
        [made, part] = [await product(), await product()];
        await receive(part, 20);
        const bom = await save(cu, 'BillOfMaterials', null, { name: `BOM ${n}`, product: made, batchQty: 1, isActive: true });
        await save(cu, 'BomLine', null, { bom, component: part, product: part, quantity: 2 });
        const wo = await save(cu, 'WorkOrder', null, { product: made, bom, quantity: 5, warehouse: main, status: 'Draft', plannedStart: DAY });
        await save(cu, 'WorkOrder', wo, { status: 'Confirmed' });
        return () => produceWorkOrder(APP, wo, { qty: 5 }, crypto.randomUUID());
      },
      async () => expect([await onHand(w.orgId, made), await onHand(w.orgId, part)]).toEqual([5, 10]),
    );
    expect(r.failed).toBe(r.steps);
  }, 300_000);

  it('undoes what was saved before a refusal', async () => {
    const before = await db.snapshot();
    const r = await whole(async () => {
      await save(cu, 'Product', null, { name: 'Half' });
      return { ok: false as const, error: 'No room' };
    });
    expect(r).toEqual({ ok: false, error: 'No room' });
    expect(await db.snapshot()).toEqual(before);
  });

  it('still moves stock while an old month is closed', async () => {
    const p = await product();
    const old = await receive(p, 1);
    // An old movement that never got its entry, in a month that is closed since.
    for (const e of (await rawRecords(w.orgId, 'JournalEntry')).filter((x) => x.data.source === `StockMove:${old}`)) await w.db.execute(sql`update records set data = jsonb_set(data, '{status}', '"Cancelled"') where id = ${e.id}`);
    await w.db.execute(sql`update records set data = data - 'bookedEntry' - 'bookedValue' where id = ${old}`);
    const period = await save(cu, 'FiscalPeriod', null, { name: 'December 2026', startDate: '2026-12-01', endDate: '2026-12-31', status: 'Closed' });
    expect(await quickMove(APP, { product: p, warehouse: main, moveType: 'Adjustment (+)', quantity: 2 })).toMatchObject({ ok: true });
    expect(await onHand(w.orgId, p)).toBe(3);
    await save(cu, 'FiscalPeriod', period, { status: 'Open' });
  });
});

describe('a repeat of a request', () => {
  const key = () => crypto.randomUUID();

  it('gets the first answer and moves nothing again', async () => {
    const p = await product();
    await receive(p, 10);
    const input = { product: p, warehouse: main, toWarehouse: shop, moveType: 'Transfer Out', quantity: 4 };
    const k = key();
    const first = await quickMove(APP, input, k);
    expect(first).toMatchObject({ ok: true });
    const after = await db.snapshot();
    expect(await quickMove(APP, input, k)).toEqual(first);
    expect(await db.snapshot()).toEqual(after);
    // Another key is another movement.
    expect(await quickMove(APP, input, key())).toMatchObject({ ok: true });
    expect(await onHand(w.orgId, p, shop)).toBe(8);
  });

  it('holds when the button is pressed five times at once', async () => {
    const p = await product();
    const { po, lines } = await order([p, 100]);
    const k = key();
    const all = await Promise.all(Array.from({ length: 5 }, () => receivePO(APP, po, { warehouse: main, quantities: { [lines[0]]: 10 } }, k)));
    expect(all.every((r) => r.ok)).toBe(true);
    expect(await onHand(w.orgId, p)).toBe(10);
  });

  it('does not take other quantities for the same request, nor the key of someone else', async () => {
    const p = await product();
    await receive(p, 10);
    const { so, lines } = await sale([p, 6]);
    const k = key();
    const send = (q: number) => dispatchSalesOrder('/app/crm', so, { warehouse: main, quantities: { [lines[0]]: q } }, k);
    expect(await send(2)).toMatchObject({ ok: true });
    expect(await send(3)).toMatchObject({ ok: false, error: expect.stringContaining('already saved') });
    expect(await onHand(w.orgId, p)).toBe(8);
    signedIn.cu = await w.person('Administrator', 'Second');
    expect(await send(3)).toMatchObject({ ok: true });
    signedIn.cu = cu;
    expect(await onHand(w.orgId, p)).toBe(5);
  });

  it('may be used again after a refusal or a failure', async () => {
    const p = await product();
    await receive(p, 1);
    const k = key();
    const out = (quantity: number) => quickMove(APP, { product: p, warehouse: main, moveType: 'Delivery', quantity }, k);
    expect(await out(2)).toMatchObject({ ok: false, error: expect.stringContaining('Not enough stock') });
    await db.failAt(4);
    expect(await out(1)).toMatchObject({ ok: false, error: expect.stringContaining('nothing was saved') });
    await db.failAt(0);
    expect(await out(1)).toMatchObject({ ok: true });
    expect(await onHand(w.orgId, p)).toBe(0);
  });

  it('counts for the record form and the API', async () => {
    const p = await product();
    const form = new FormData();
    for (const [k, v] of Object.entries({ app: 'operations', object: 'StockMove', requestKey: key(), 'f:product': p, 'f:warehouse': main, 'f:moveType': 'Goods Receipt', 'f:quantity': '3', 'f:unitCost': '100', 'f:moveDate': DAY, 'f:status': 'Done' })) form.set(k, v);
    const go = () => saveRecordAction(undefined, form).then((s) => s?.error, (e) => String(e.message));
    const first = await go();
    expect(first).toContain('/app/operations/StockMove/');
    expect(await go()).toBe(first);
    expect(await onHand(w.orgId, p)).toBe(3);

    const post = (quantity: number) =>
      POST(new Request('http://localhost/api/v1/objects/StockMove', { method: 'POST', headers: { 'Idempotency-Key': 'order-17' }, body: JSON.stringify({ product: p, warehouse: main, moveType: 'Goods Receipt', quantity, unitCost: 100, moveDate: DAY, status: 'Done' }) }), { params: Promise.resolve({ object: 'StockMove' }) } as never);
    const [one, two] = [await post(2), await post(2)];
    expect([one.status, two.status]).toEqual([201, 201]);
    expect((await one.json()).record.id).toBe((await two.json()).record.id);
    expect((await post(9)).status).toBe(409);
    expect(await onHand(w.orgId, p)).toBe(5);
  });

  it('is forgotten after a week', async () => {
    const count = async () => (await w.db.select().from(requestKeys)).length;
    const all = await count();
    await w.db.execute(sql`update request_keys set created_at = now() - interval '8 days' where key like '%order-17'`);
    await forgetOldRequests();
    expect(await count()).toBe(all - 1);
  });

  it('splits a package and records work on the shop floor once', async () => {
    const p = await product();
    await receive(p, 10);
    const { so, lines } = await sale([p, 4]);
    expect(await dispatchSalesOrder('/app/crm', so, { warehouse: main, quantities: { [lines[0]]: 4 }, packages: 1 }, key())).toMatchObject({ ok: true });
    const [move] = (await movesOf(p)).filter((m) => m.data.package);
    const k = key();
    const split = () => splitStockPackage(APP, String(move.data.package), { quantities: { [move.id]: 1 } }, k);
    expect(await split()).toEqual(await split());
    expect((await stored(w.orgId, 'StockMove', move.id)).quantity).toBe(3);

    const wo = await save(cu, 'WorkOrder', null, { product: p, quantity: 10, warehouse: main, status: 'Draft', plannedStart: DAY });
    await save(cu, 'WorkOrder', wo, { status: 'Confirmed' });
    const center = await save(cu, 'WorkCenter', null, { name: 'Bench' });
    const op = await save(cu, 'MfgOperation', null, { name: 'Assemble', workOrder: wo, workCenter: center, sequence: 10, status: 'Ready', qtyToDo: 10 });
    const k2 = key();
    const work = () => recordOperation(APP, op, { qty: 3 }, k2);
    const done = await work();
    expect(done).toMatchObject({ ok: true });
    expect(await work()).toEqual(done);
    expect((await stored(w.orgId, 'MfgOperation', op)).qtyDone).toBe(3);
    expect(await onHand(w.orgId, p)).toBe(9);
  });
});
