'use server';

/**
 * Inventory actions from record pages, the inventory overview and the barcode page: receive a
 * purchase order, run a stock count, make and validate pick batches, split a package, order from
 * reordering rules, smart min/max, reserve an order, credit a return and record a quick movement.
 */
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { act } from '@/lib/data/once';
import { recordFor } from '@/lib/data/record-guard';
import { getRecord, RecordError, saveRecord } from '@/lib/data/records';
import { isId, isoDay, num, str } from '@/lib/finance/system';
import type { ActionResult } from '@/lib/sales/actions';
import { enterCounts, makePickBatches, returnCreditNote, splitPackage, startCount, validateBatch } from './operations';
import { receivePurchaseOrder } from './receipts';
import { replenish, smartMinMax } from './replenish';

const APP = /^\/app\/[A-Za-z0-9_-]+$/;

async function run(fn: () => Promise<ActionResult>): Promise<ActionResult> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors).join('; ') || e.message };
    throw e;
  }
}

const ids = (v: unknown, max = 500) => (Array.isArray(v) ? v.filter(isId).slice(0, max) : []);
const quantities = (v: unknown) => {
  const out: Record<string, number> = {};
  if (v && typeof v === 'object') for (const [k, q] of Object.entries(v).slice(0, 1000)) if (isId(k) && Number.isFinite(Number(q)) && Number(q) > 0) out[k] = Number(q);
  return out;
};

/** Receives a purchase order into a warehouse (lots / serial numbers per line, optional). */
export async function receivePO(appHref: string, poId: string, input: { warehouse: string; quantities: Record<string, number>; lots?: Record<string, string> }, requestKey?: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(poId)) return { ok: false, error: 'Invalid request' };
  if (!objectAccess(cu, 'StockMove').create) return { ok: false, error: "You can't record stock movements" };
  if (!isId(input?.warehouse)) return { ok: false, error: 'Choose the warehouse it comes into' };
  const lots: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.lots ?? {}).slice(0, 1000)) if (isId(k) && typeof v === 'string' && v.trim()) lots[k] = v.trim().slice(0, 4000);
  const received = { warehouse: input.warehouse, quantities: quantities(input.quantities), lots };
  return act<ActionResult>(cu, requestKey, `receive ${poId}`, received, async () => {
    await getRecord(cu, 'PurchaseOrder', poId); // must be visible to the user
    const r = await receivePurchaseOrder(cu, poId, received);
    if (!r.ok) return r;
    revalidatePath(`${appHref}/PurchaseOrder/${poId}`);
    return { ok: true, message: `Received: ${r.moves} stock movement${r.moves === 1 ? '' : 's'}` };
  });
}

export async function startStockCount(appHref: string, countId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(countId)) return { ok: false, error: 'Invalid request' };
  if (!objectAccess(cu, 'StockCountLine').create) return { ok: false, error: "You can't count stock" };
  return act<ActionResult>(cu, null, 'start count', countId, async () => {
    const { record } = await getRecord(cu, 'StockCount', countId);
    if (!record.access.edit) return { ok: false, error: "You can't edit this count" };
    const r = await startCount(cu, countId);
    if (!r.ok) return r;
    revalidatePath(`${appHref}/StockCount/${countId}`);
    return { ok: true, message: r.message };
  });
}

/** Counted quantities; blank (null) leaves a line uncounted. With `finish`, the count is applied. */
export async function saveStockCounts(appHref: string, countId: string, counted: Record<string, number | null>, finish = false): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(countId)) return { ok: false, error: 'Invalid request' };
  const clean: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(counted ?? {}).slice(0, 5000)) if (isId(k)) clean[k] = v === null || v === undefined || String(v) === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Number(v));
  return act<ActionResult>(cu, null, 'count', countId, async () => {
    const { record } = await getRecord(cu, 'StockCount', countId);
    if (!record.access.edit) return { ok: false, error: "You can't edit this count" };
    if (record.values.status !== 'In Progress') return { ok: false, error: 'Start the count first' };
    const r = await enterCounts(cu, countId, clean);
    if (!r.ok) return r;
    if (finish) await saveRecord(cu, 'StockCount', countId, { status: 'Done' });
    revalidatePath(`${appHref}/StockCount/${countId}`);
    return { ok: true, message: finish ? 'Count applied: differences posted as stock adjustments' : r.message };
  });
}

export async function createPickBatches(appHref: string, input: { warehouse: string; groupBy: string; method: string; maxOrders: number; maxWeightKg: number; reservedOnly: boolean }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref)) return { ok: false, error: 'Invalid request' };
  if (!objectAccess(cu, 'PickBatch').create) return { ok: false, error: "You can't make pick batches" };
  const groupBy = ['Carrier', 'Customer', 'Single-product Orders', 'None'].includes(input?.groupBy) ? input.groupBy : 'Carrier';
  const method = ['Single Order', 'Batch', 'Cluster', 'Wave'].includes(input?.method) ? input.method : 'Batch';
  return act<ActionResult>(cu, null, 'pick batches', null, async () => {
    const r = await makePickBatches(cu, { warehouse: str(input?.warehouse), groupBy, method, maxOrders: num(input?.maxOrders), maxWeightKg: num(input?.maxWeightKg), reservedOnly: Boolean(input?.reservedOnly) });
    if (!r.ok) return r;
    revalidatePath(`${appHref}/inventory`);
    return { ok: true, message: r.message, href: `${appHref}/PickBatch` };
  });
}

export async function validatePickBatch(appHref: string, batchId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(batchId)) return { ok: false, error: 'Invalid request' };
  if (!objectAccess(cu, 'StockMove').create) return { ok: false, error: "You can't record stock movements" };
  return act<ActionResult>(cu, null, 'validate batch', batchId, async () => {
    const { record } = await getRecord(cu, 'PickBatch', batchId);
    if (!record.access.edit) return { ok: false, error: "You can't edit this batch" };
    const r = await validateBatch(cu, batchId);
    if (!r.ok) return r;
    revalidatePath(`${appHref}/PickBatch/${batchId}`);
    return { ok: true, message: r.message };
  });
}

export async function splitStockPackage(appHref: string, packageId: string, input: { quantities: Record<string, number> }, requestKey?: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(packageId)) return { ok: false, error: 'Invalid request' };
  if (!objectAccess(cu, 'StockPackage').create) return { ok: false, error: "You can't make packages" };
  const take = quantities(input?.quantities);
  return act<ActionResult>(cu, requestKey, `split ${packageId}`, take, async () => {
    const { record } = await getRecord(cu, 'StockPackage', packageId);
    if (!record.access.edit) return { ok: false, error: "You can't edit this package" };
    const r = await splitPackage(cu, packageId, take);
    if (!r.ok) return r;
    return { ok: true, href: `${appHref}/StockPackage/${r.id}` };
  });
}

/** Orders now for the given reordering rules (all rules below their minimum when none are given). */
export async function orderFromRules(appHref: string, ruleIds?: string[]): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref)) return { ok: false, error: 'Invalid request' };
  if (!objectAccess(cu, 'PurchaseOrder').create) return { ok: false, error: "You can't raise purchase orders" };
  return run(async () => {
    const r = await replenish(cu, { ruleIds: ruleIds ? ids(ruleIds) : undefined });
    revalidatePath(`${appHref}/inventory`);
    const made = [
      r.purchaseOrders && `${r.purchaseOrders} draft purchase order${r.purchaseOrders === 1 ? '' : 's'}`,
      r.transfers && `${r.transfers} transfer${r.transfers === 1 ? '' : 's'}`,
      r.workOrders && `${r.workOrders} work order${r.workOrders === 1 ? '' : 's'}`,
    ].filter(Boolean);
    if (!made.length) return r.skipped.length ? { ok: false, error: r.skipped.slice(0, 3).join('; ') } : { ok: true, message: 'Nothing is below its minimum.' };
    return { ok: true, message: `Raised ${made.join(', ')}${r.skipped.length ? `. Skipped: ${r.skipped.slice(0, 3).join('; ')}` : ''}` };
  });
}

export async function applySmartMinMax(appHref: string, ruleIds: string[]): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref)) return { ok: false, error: 'Invalid request' };
  if (!objectAccess(cu, 'ReorderRule').edit) return { ok: false, error: "You can't change reordering rules" };
  return run(async () => {
    const r = await smartMinMax(cu, ids(ruleIds));
    revalidatePath(`${appHref}/inventory`);
    if (!r.updated) return { ok: false, error: r.noHistory.length ? 'No deliveries in the last 90 days to learn from' : 'No rules to update' };
    return { ok: true, message: `Min/max set from sales history on ${r.updated} rule${r.updated === 1 ? '' : 's'}${r.noHistory.length ? ` (${r.noHistory.length} without history left as they were)` : ''}` };
  });
}

export async function toggleReservation(appHref: string, orderId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(orderId)) return { ok: false, error: 'Invalid request' };
  return run(async () => {
    const { record } = await getRecord(cu, 'SalesOrder', orderId);
    if (!record.access.edit) return { ok: false, error: "You can't edit this order" };
    const on = record.values.reserved !== true;
    await saveRecord(cu, 'SalesOrder', orderId, { reserved: on });
    revalidatePath(`${appHref}/SalesOrder/${orderId}`);
    return { ok: true, message: on ? 'Stock reserved for this order' : 'Reservation released' };
  });
}

export async function creditReturn(appHref: string, returnId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(returnId)) return { ok: false, error: 'Invalid request' };
  if (!objectAccess(cu, 'CreditNote').create) return { ok: false, error: "You can't create credit notes" };
  return act<ActionResult>(cu, null, 'credit return', returnId, async () => {
    await getRecord(cu, 'ReturnOrder', returnId);
    const r = await returnCreditNote(cu, returnId);
    if (!r.ok) return r;
    return { ok: true, href: `${appHref}/CreditNote/${r.id}` };
  });
}

const QUICK_TYPES = ['Adjustment (+)', 'Adjustment (−)', 'Scrap', 'Transfer Out', 'Goods Receipt', 'Delivery'];

/** A movement recorded from the barcode page. */
export async function quickMove(
  appHref: string,
  input: { product: string; warehouse: string; moveType: string; quantity: number; location?: string; toWarehouse?: string; toLocation?: string; lot?: string; scrapReason?: string; reference?: string },
  requestKey?: string,
): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(input?.product) || !isId(input?.warehouse)) return { ok: false, error: 'Choose the product and warehouse' };
  if (!objectAccess(cu, 'StockMove').create) return { ok: false, error: "You can't record stock movements" };
  if (!QUICK_TYPES.includes(input.moveType)) return { ok: false, error: 'Choose what happened' };
  if (!(num(input.quantity) > 0)) return { ok: false, error: 'Enter a quantity above zero' };
  return act<ActionResult>(cu, requestKey, 'quick move', input, async () => {
    const product = await recordFor(cu, 'Product', input.product);
    await saveRecord(
      cu,
      'StockMove',
      null,
      Object.fromEntries(
        Object.entries({
          product: input.product,
          warehouse: input.warehouse,
          moveType: input.moveType,
          quantity: num(input.quantity),
          unit: product?.data.unit,
          unitCost: input.moveType === 'Adjustment (+)' || input.moveType === 'Goods Receipt' ? num(product?.data.averageCost) || num(product?.data.costPrice) || undefined : undefined,
          location: isId(input.location) ? input.location : undefined,
          toWarehouse: input.moveType === 'Transfer Out' && isId(input.toWarehouse) ? input.toWarehouse : undefined,
          toLocation: input.moveType === 'Transfer Out' && isId(input.toLocation) ? input.toLocation : undefined,
          lot: isId(input.lot) ? input.lot : undefined,
          scrapReason: input.moveType === 'Scrap' ? str(input.scrapReason) || 'Other' : undefined,
          reference: str(input.reference).slice(0, 200) || 'Barcode',
          moveDate: isoDay(),
          status: 'Done',
        }).filter(([, v]) => v !== undefined && v !== ''),
      ),
      { skipDuplicateCheck: true },
    );
    revalidatePath(`${appHref}/barcode`);
    return { ok: true, message: `Recorded: ${input.moveType} of ${num(input.quantity)} ${str(product?.data.unit)}`.trim() };
  });
}
