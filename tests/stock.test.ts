/** STK-01 to STK-05 and STK-07: stock never goes wrong, and its value is what the ledgers say. */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { userContext } from '@/lib/auth/current';
import { deleteRecord } from '@/lib/data/records';
import { fields, objects, orgs } from '@/lib/db/schema';
import { rawRecords, type CU } from '@/lib/finance/system';
import { applyLandedCosts } from '@/lib/inventory/operations';
import { onHand, quants } from '@/lib/inventory/stock';
import { produce } from '@/lib/manufacturing/engine';
import { ensureStandardApps } from '@/lib/metadata/upgrade';
import { dispatchOrder } from '@/lib/sales/fulfil';
import { errorsOf, save, stored, workspace } from './helpers';

type W = Awaited<ReturnType<typeof workspace>>;
let w: W;
let main: string;
let shop: string;
let n = 0;
const DAY = '2026-12-10';

const product = (more: Record<string, unknown> = {}) => save(w.admin, 'Product', null, { name: `Item ${++n}`, productType: 'Goods', unitPrice: 100, gstRate: '18', ...more });
const move = (moveType: string, item: string, quantity: number, more: Record<string, unknown> = {}, cu: CU = w.admin) => save(cu, 'StockMove', null, { product: item, warehouse: main, moveType, quantity, moveDate: DAY, status: 'Done', ...more });
const receive = (item: string, quantity: number, unitCost: number, more: Record<string, unknown> = {}) => move('Goods Receipt', item, quantity, { unitCost, ...more });
/** Signs the admin in again with other inventory settings. */
async function settings(inventory: Record<string, unknown>) {
  const [o] = await w.db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, w.orgId));
  await w.db.update(orgs).set({ settings: { ...o.settings, inventory } as never }).where(eq(orgs.id, w.orgId));
  return (await userContext(w.admin.user.id, w.orgId))!;
}
/** Stock in Hand in the ledgers. */
async function ledgerStock() {
  const [a] = (await rawRecords(w.orgId, 'LedgerAccount')).filter((x) => x.data.code === '1400');
  const lines = (await rawRecords(w.orgId, 'JournalLine')).filter((l) => l.data.account === a?.id && l.data.isPosted === true);
  return Math.round(lines.reduce((s, l) => s + Number(l.data.debit ?? 0) - Number(l.data.credit ?? 0), 0) * 100) / 100;
}
const worth = async (...items: string[]) => {
  let s = 0;
  for (const i of items) s += Number((await stored(w.orgId, 'Product', i)).stockValue ?? 0);
  return Math.round(s * 100) / 100;
};
const byLot = async (item: string) => Object.fromEntries((await quants(w.orgId, { product: item })).filter((q) => q.qty).map((q) => [q.lot, q.qty]));

beforeAll(async () => {
  w = await workspace();
  main = await save(w.admin, 'Warehouse', null, { name: 'Main' });
  shop = await save(w.admin, 'Warehouse', null, { name: 'Shop' });
});

describe('STK-01: stock does not go below zero', () => {
  it('refuses a delivery of more than there is, and says what is missing', async () => {
    const p = await product({ name: 'Short pump' });
    await receive(p, 3, 100);
    const e = await errorsOf(move('Delivery', p, 10));
    expect(e.quantity).toBe('Not enough stock. Short pump: 3 in stock (Main), 10 needed.');
    expect(await onHand(w.orgId, p)).toBe(3);
  });

  it('holds when 20 deliveries arrive together', async () => {
    const p = await product();
    await receive(p, 7, 100);
    const done = await Promise.allSettled(Array.from({ length: 20 }, () => move('Delivery', p, 1)));
    expect(done.filter((r) => r.status === 'fulfilled')).toHaveLength(7);
    expect(await onHand(w.orgId, p)).toBe(0);
  });

  it('looks at the chosen lot, not only the warehouse', async () => {
    const p = await product({ tracking: 'Lot' });
    await receive(p, 2, 100, { batchNo: 'A' });
    await receive(p, 8, 100, { batchNo: 'B' });
    const a = (await rawRecords(w.orgId, 'StockLot')).find((l) => l.name === 'A' && l.data.product === p)!;
    expect((await errorsOf(move('Delivery', p, 5, { lot: a.id }))).quantity).toMatch(/lot A/);
  });

  it('dispatches the whole order or nothing', async () => {
    const [a, b] = [await product(), await product()];
    await receive(a, 10, 50);
    await receive(b, 1, 50);
    const customer = await save(w.admin, 'Customer', null, { name: 'Asha Traders', billingState: 'Karnataka' });
    const so = await save(w.admin, 'SalesOrder', null, { customer, orderDate: DAY, status: 'Draft' });
    const la = await save(w.admin, 'SalesOrderLine', null, { salesOrder: so, product: a, quantity: 5, unitPrice: 100 });
    const lb = await save(w.admin, 'SalesOrderLine', null, { salesOrder: so, product: b, quantity: 5, unitPrice: 100 });
    await save(w.admin, 'SalesOrder', so, { status: 'Confirmed' });
    const r = await dispatchOrder(w.admin, so, { warehouse: main, quantities: { [la]: 5, [lb]: 5 } });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('1 in stock') });
    expect(await onHand(w.orgId, a)).toBe(10);
    // Sent twice at once, it still leaves only once.
    const twice = await Promise.all([1, 2].map(() => dispatchOrder(w.admin, so, { warehouse: main, quantities: { [la]: 5 } })));
    expect(twice.filter((x) => x.ok)).toHaveLength(1);
    expect(await onHand(w.orgId, a)).toBe(5);
  });

  it('allows it, with a to-do, where the workspace chose so', async () => {
    const p = await product({ name: 'Loose bolt' });
    const cu = await settings({ belowZero: 'warn' });
    await move('Delivery', p, 4, {}, cu);
    expect(await onHand(w.orgId, p)).toBe(-4);
    expect((await rawRecords(w.orgId, 'FollowUp')).some((f) => f.name.startsWith('Loose bolt went below zero'))).toBe(true);
    await settings({});
  });
});

describe('STK-02: cancelling brings everything back', () => {
  it('returns a delivery taken from two lots, lot by lot', async () => {
    const p = await product({ tracking: 'Lot' });
    await receive(p, 6, 100, { batchNo: 'L1' });
    await receive(p, 6, 110, { batchNo: 'L2', moveDate: '2026-12-11' });
    const before = await byLot(p);
    const d = await move('Delivery', p, 10, { moveDate: '2026-12-12' });
    expect(await onHand(w.orgId, p)).toBe(2);
    await save(w.admin, 'StockMove', d, { status: 'Cancelled' });
    expect(await onHand(w.orgId, p)).toBe(12);
    expect(await byLot(p)).toEqual(before);
  });

  it('works from any piece of it', async () => {
    const p = await product({ tracking: 'Lot' });
    await receive(p, 6, 100, { batchNo: 'M1' });
    await receive(p, 6, 110, { batchNo: 'M2' });
    const d = await move('Delivery', p, 10);
    const piece = (await rawRecords(w.orgId, 'StockMove')).find((m) => m.data.moveGroup === d && m.id !== d)!;
    await save(w.admin, 'StockMove', piece.id, { status: 'Cancelled' });
    expect(await onHand(w.orgId, p)).toBe(12);
  });

  it('takes back serial numbers received together', async () => {
    const p = await product({ tracking: 'Serial Number' });
    const r = await receive(p, 4, 500);
    expect(Object.values(await byLot(p))).toEqual([1, 1, 1, 1]);
    await save(w.admin, 'StockMove', r, { status: 'Cancelled' });
    expect(await onHand(w.orgId, p)).toBe(0);
  });

  it('undoes both sides of a transfer from several lots', async () => {
    const p = await product({ tracking: 'Lot' });
    await receive(p, 6, 100, { batchNo: 'T1' });
    await receive(p, 6, 110, { batchNo: 'T2' });
    const t = await move('Transfer Out', p, 9, { toWarehouse: shop });
    expect([await onHand(w.orgId, p, main), await onHand(w.orgId, p, shop)]).toEqual([3, 9]);
    const arrived = (await rawRecords(w.orgId, 'StockMove')).filter((m) => m.data.product === p && m.data.moveType === 'Transfer In');
    expect(arrived).toHaveLength(2);
    await save(w.admin, 'StockMove', arrived[1].id, { status: 'Cancelled' });
    expect([await onHand(w.orgId, p, main), await onHand(w.orgId, p, shop)]).toEqual([12, 0]);
    expect((await stored(w.orgId, 'StockMove', t)).status).toBe('Cancelled');
  });

  it('refuses to take back goods that have already gone out', async () => {
    const p = await product();
    const r = await receive(p, 5, 100);
    await move('Delivery', p, 4);
    expect((await errorsOf(save(w.admin, 'StockMove', r, { status: 'Cancelled' }))).status).toMatch(/already moved on/);
    expect(await onHand(w.orgId, p)).toBe(1);
  });
});

describe('STK-03: a done movement is final', () => {
  it('refuses edits and deletes, but takes notes of the e-way bill', async () => {
    const p = await product();
    const r = await receive(p, 10, 100);
    for (const change of [{ quantity: 20 }, { unitCost: 1 }, { moveDate: '2026-01-01' }, { warehouse: shop }, { moveType: 'Delivery' }, { status: 'Draft' }]) expect(Object.keys(await errorsOf(save(w.admin, 'StockMove', r, change)))).toEqual(Object.keys(change));
    await expect(deleteRecord(w.admin, 'StockMove', r)).rejects.toThrow(/done and can't be deleted/);
    await save(w.admin, 'StockMove', r, { eWayBill: '123456789012' });
    await save(w.admin, 'StockMove', r, { status: 'Cancelled' });
    expect((await errorsOf(save(w.admin, 'StockMove', r, { status: 'Done' }))).status).toMatch(/stays cancelled/);
    expect(await onHand(w.orgId, p)).toBe(0);
  });
});

describe('STK-04: stock is worth what the ledgers say', () => {
  it('after receipts, deliveries, back-dating, landed cost, a cost change and cancelling, in any order', async () => {
    const cu = await settings({ perpetual: true, perpetualFrom: '2026-12-01' });
    const same = async (...items: string[]) => expect(await ledgerStock()).toBe(await worth(...items));
    const [a, f, s] = [await product(), await product({ costingMethod: 'FIFO' }), await product({ costingMethod: 'Standard Cost', costPrice: 40 })];
    const all = [a, f, s];
    for (const p of all) {
      await move('Goods Receipt', p, 10, { unitCost: 100, moveDate: '2026-12-10' }, cu);
      await move('Delivery', p, 5, { moveDate: '2026-12-15' }, cu);
      await same(...all);
      // Back-dated: cheaper goods that were there all along.
      await move('Goods Receipt', p, 10, { unitCost: 50, moveDate: '2026-12-05' }, cu);
      await same(...all);
    }
    expect(await worth(a)).toBe(1125);
    expect(await worth(f)).toBe(1250);
    expect(await worth(s)).toBe(600);

    const d = await move('Delivery', a, 3, { moveDate: '2026-12-12' }, cu);
    await move('Transfer Out', a, 2, { toWarehouse: shop, moveDate: '2026-12-16' }, cu);
    await same(...all);
    await save(cu, 'StockMove', d, { status: 'Cancelled' });
    await same(...all);
    await save(cu, 'Product', s, { costPrice: 45 });
    expect(await worth(s)).toBe(675);
    await same(...all);

    const vendor = await save(cu, 'Vendor', null, { name: 'Ravi Supplies' });
    const po = await save(cu, 'PurchaseOrder', null, { vendor, orderDate: '2026-12-02', status: 'Confirmed' });
    await move('Goods Receipt', f, 3, { unitCost: 70, moveDate: '2026-12-04', purchaseOrder: po }, cu);
    const cost = await save(cu, 'LandedCost', null, { purchaseOrder: po, costType: 'Freight', amount: 100, splitBy: 'Value', costDate: '2026-12-04', status: 'Applied' });
    await same(...all);
    // First in, first out: the three with their freight and two at 50 have gone; 8 at 50 and 10 at 100 are left.
    expect(await worth(f)).toBe(1400);
    await save(cu, 'LandedCost', cost, { status: 'Draft' });
    await applyLandedCosts(cu, po);
    await same(...all);
    // Books balance, and every change has its own entry.
    const entries = (await rawRecords(w.orgId, 'JournalEntry')).filter((e) => e.data.status === 'Posted');
    expect(entries.some((e) => String(e.data.source).startsWith('StockValue:'))).toBe(true);
    for (const p of all) await move('Delivery', p, (await onHand(w.orgId, p, main)), { moveDate: '2026-12-20' }, cu);
    await same(...all);
    await settings({});
  }, 120_000);

  it('also after selling below zero and buying dearer', async () => {
    const before = await ledgerStock();
    const cu = await settings({ perpetual: true, perpetualFrom: '2026-12-01', belowZero: 'allow' });
    const p = await product();
    await move('Goods Receipt', p, 2, { unitCost: 100 }, cu);
    await move('Delivery', p, 5, { moveDate: '2026-12-11' }, cu);
    await move('Goods Receipt', p, 10, { unitCost: 130, moveDate: '2026-12-12' }, cu);
    expect(await worth(p)).toBe(910);
    expect(Math.round((await ledgerStock() - before) * 100) / 100).toBe(910);
    await settings({});
  });
});

describe('STK-05: production by several people', () => {
  const order = async (have: number) => {
    const [made, part] = [await product(), await product()];
    await receive(part, have, 20);
    const bom = await save(w.admin, 'BillOfMaterials', null, { name: `BOM ${n}`, product: made, batchQty: 1, isActive: true });
    await save(w.admin, 'BomLine', null, { bom, component: part, product: part, quantity: 2 });
    const wo = await save(w.admin, 'WorkOrder', null, { product: made, bom, quantity: 10, warehouse: main, status: 'Draft', plannedStart: DAY });
    await save(w.admin, 'WorkOrder', wo, { status: 'Confirmed' });
    return { made, part, wo };
  };

  it('adds up what two operators record at the same time and closes the order', async () => {
    const { made, part, wo } = await order(20);
    const r = await Promise.all([produce(w.admin, wo, { qty: 5 }), produce(w.admin, wo, { qty: 5 })]);
    expect(r.map((x) => x.ok)).toEqual([true, true]);
    expect(await stored(w.orgId, 'WorkOrder', wo)).toMatchObject({ producedQty: 10, status: 'Done' });
    expect([await onHand(w.orgId, made), await onHand(w.orgId, part)]).toEqual([10, 0]);
    expect((await produce(w.admin, wo, { qty: 5 })).ok).toBe(false);
  });

  it('refuses when components are short, and takes none of them', async () => {
    const { made, part, wo } = await order(12);
    expect(await produce(w.admin, wo, { qty: 10 })).toMatchObject({ ok: false, error: expect.stringContaining('12 in stock') });
    expect((await errorsOf(save(w.admin, 'WorkOrder', wo, { status: 'Done' }))).status).toMatch(/Not enough stock/);
    expect([await onHand(w.orgId, made), await onHand(w.orgId, part)]).toEqual([0, 12]);
  });
});

describe('STK-07: very low unit costs', () => {
  it('values 1,00,000 screws at ₹0.004 at ₹400', async () => {
    const p = await product();
    await receive(p, 100000, 0.004);
    expect(await worth(p)).toBe(400);
    await move('Delivery', p, 25000);
    expect(await worth(p)).toBe(300);
  });

  it('gives workspaces made earlier the extra decimals', async () => {
    const old = await workspace();
    const [o] = await old.db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, old.orgId), eq(objects.apiName, 'StockMove')));
    const where = and(eq(fields.objectId, o.id), eq(fields.apiName, 'unitCost'));
    await old.db.update(fields).set({ settings: { precision: 18, scale: 2 } }).where(where);
    await old.db.update(orgs).set({ settings: { metadataVersion: 19 } as never }).where(eq(orgs.id, old.orgId));
    (globalThis as unknown as { __vinnoraAppsChecked?: Map<string, unknown> }).__vinnoraAppsChecked?.delete(old.orgId);
    await ensureStandardApps(old.orgId);
    const [f] = await old.db.select().from(fields).where(where);
    expect(f.settings.scale).toBe(6);
  });
});
