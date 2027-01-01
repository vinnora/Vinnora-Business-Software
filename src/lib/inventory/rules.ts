/**
 * Inventory rules run when records are saved (see src/lib/crm/hooks.ts): stock movements (lock
 * dates, putaway, lots, removal, transfers, valuation), locked orders, purchase line prices,
 * reservations and make-to-order on confirmation, counts, returns, landed costs, rentals and
 * blanket orders. Server-only.
 */
import type { ObjectDef } from '@/lib/metadata/describe';
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { isId, num, rawRecord, rawRecords, str, type CU } from '@/lib/finance/system';
import type { Values } from './stock';

export const INVENTORY_RULES = new Set([
  'StockMove',
  'PurchaseOrder',
  'PurchaseOrderLine',
  'SalesOrder',
  'SalesOrderLine',
  'ReturnOrder',
  'ReturnLine',
  'StockCount',
  'LandedCost',
  'RentalOrder',
  'ReorderRule',
  'Product',
]);

/** Fields Vinnora itself keeps up to date on a locked order. */
const LOCK_FREE = new Set(['status', 'isLocked', 'notes', 'paymentStatus', 'trackingNumber', 'trackingLink', 'packages', 'reserved', 'pickBatch', 'ownerId', 'signedAt', 'intercompanyOrder', 'warehouse', 'deliverTo']);
const LINE_PARENT: Record<string, [string, string]> = { SalesOrderLine: ['SalesOrder', 'salesOrder'], PurchaseOrderLine: ['PurchaseOrder', 'purchaseOrder'] };
const eqField = (field: string, value: string) => sql`${records.data}->>${field} = ${value}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export async function inventoryBeforeSave(cu: CU, obj: ObjectDef, id: string | null, next: Values, isNew: boolean, errors: Record<string, string>, before: Values | null) {
  const api = obj.apiName;
  if (api === 'StockMove') {
    const { lockCheck } = await import('@/lib/finance/hooks');
    await lockCheck(cu, obj, next, before, errors);
    const { stockMoveBeforeSave } = await import('./stock');
    await stockMoveBeforeSave(cu, id, obj, next, before, errors);
    return;
  }
  if ((api === 'SalesOrder' || api === 'PurchaseOrder') && before?.isLocked === true && next.isLocked !== false) {
    const changed = Object.keys(next).filter((k) => !LOCK_FREE.has(k) && !same(next[k], before[k]));
    if (changed.length) errors.isLocked ||= `This order is locked. Untick Locked to change ${obj.byApi[changed[0]]?.label ?? changed[0]}.`;
    return;
  }
  if (LINE_PARENT[api]) {
    const [parentApi, field] = LINE_PARENT[api];
    const parent = await rawRecord(cu.org.id, parentApi, next[field]);
    if (parent?.data.isLocked === true) {
      const changed = isNew || Object.keys(next).some((k) => !['dispatchedQty', 'receivedQty'].includes(k) && !same(next[k], before?.[k]));
      if (changed) errors.quantity ||= `${parent.name} is locked. Unlock the order to change its lines.`;
      return;
    }
    if (api === 'PurchaseOrderLine') {
      const { purchaseLineDefaults } = await import('./receipts');
      await purchaseLineDefaults(cu, next, isNew);
    }
    return;
  }
  if (api === 'ReturnLine') {
    const { returnLineDefaults } = await import('./operations');
    await returnLineDefaults(cu, next);
    return;
  }
  if (api === 'ReorderRule') {
    if (num(next.maxQty) < num(next.minQty)) errors.maxQty ||= 'The maximum can’t be below the minimum.';
    if (next.replenishBy === 'Transfer from Warehouse' && !isId(next.sourceWarehouse)) errors.sourceWarehouse ||= 'Choose the warehouse to transfer from.';
    if (next.replenishBy === 'Transfer from Warehouse' && next.sourceWarehouse === next.warehouse) errors.sourceWarehouse ||= 'Transfer from another warehouse.';
    return;
  }
  if (api === 'RentalOrder') {
    if (str(next.returnDate) && str(next.pickupDate) && str(next.returnDate) < str(next.pickupDate)) errors.returnDate ||= 'The return can’t be before the pick-up.';
    if (next.status === 'Picked Up' && before?.status !== 'Picked Up') {
      const { refuseShort } = await import('./stock');
      const short = await refuseShort(cu, [{ product: next.product, warehouse: next.warehouse, lot: next.lot, qty: num(next.quantity) }]);
      if (short) errors.status ||= short;
    }
    return;
  }
  if (api === 'ReturnOrder' && next.status === 'Received' && before?.status !== 'Received') {
    if (next.returnType === 'Return to Vendor' && !isId(next.vendor) && !isId(next.purchaseOrder)) errors.vendor ||= 'Choose the vendor the goods go back to.';
    if (next.returnType === 'Return to Vendor' && id) {
      const { refuseShort } = await import('./stock');
      const { returnWarehouse } = await import('./operations');
      const warehouse = await returnWarehouse(cu.org.id, next);
      const short = await refuseShort(cu, (await rawRecords(cu.org.id, 'ReturnLine', eqField('returnOrder', id), 500)).map((l) => ({ product: l.data.product, warehouse, lot: l.data.lot, qty: num(l.data.quantity) })));
      if (short) errors.status ||= short;
    }
  }
}

export async function inventoryAfterSave(cu: CU, obj: ObjectDef, id: string, saved: Values, isNew: boolean, before: Values | null) {
  const api = obj.apiName;
  const changed = (k: string) => isNew || !same(saved[k], before?.[k]);
  try {
    if (api === 'StockMove') {
      const { stockMoveAfterSave } = await import('./stock');
      await stockMoveAfterSave(cu, id, saved, isNew, before);
    } else if (api === 'SalesOrder') {
      if (saved.status === 'Confirmed' && (isNew || before?.status === 'Draft')) {
        const { reserveOnConfirm } = await import('./allocation');
        await reserveOnConfirm(cu.org.id, { id, data: saved });
        const { orderToSupply } = await import('./receipts');
        await orderToSupply(cu, id);
      }
    } else if (api === 'PurchaseOrder') {
      if (changed('status') || changed('blanketOrder')) {
        const { recountBlanket } = await import('./receipts');
        await recountBlanket(cu.org.id, saved.blanketOrder);
        if (before && before.blanketOrder !== saved.blanketOrder) await recountBlanket(cu.org.id, before.blanketOrder);
      }
    } else if (api === 'PurchaseOrderLine') {
      const po = await rawRecord(cu.org.id, 'PurchaseOrder', saved.purchaseOrder);
      if (isId(po?.data.blanketOrder)) {
        const { recountBlanket } = await import('./receipts');
        await recountBlanket(cu.org.id, po!.data.blanketOrder);
      }
    } else if (api === 'StockCount') {
      if (saved.status === 'Done' && before?.status !== 'Done') {
        const { applyCount } = await import('./operations');
        await applyCount(cu, id);
      }
    } else if (api === 'ReturnOrder') {
      if (saved.status === 'Received' && before?.status !== 'Received') {
        const { receiveReturn } = await import('./operations');
        await receiveReturn(cu, id);
      }
    } else if (api === 'LandedCost') {
      const wasApplied = before?.status === 'Applied';
      const isApplied = saved.status === 'Applied';
      if (wasApplied !== isApplied || (isApplied && (changed('amount') || changed('splitBy')))) {
        const ops = await import('./operations');
        if (isId(saved.purchaseOrder)) await ops.applyLandedCosts(cu, saved.purchaseOrder);
        if (before && before.purchaseOrder !== saved.purchaseOrder && isId(before.purchaseOrder)) await ops.applyLandedCosts(cu, before.purchaseOrder);
      }
    } else if (api === 'RentalOrder') {
      const { rentalMoved } = await import('./operations');
      await rentalMoved(cu, id, saved, before);
    } else if (api === 'Product' && before && (changed('costingMethod') || (saved.costingMethod === 'Standard Cost' && changed('costPrice')))) {
      const { revalue } = await import('./stock');
      await revalue(cu, id);
    }
  } catch (e) {
    console.error('[inventory] after save', api, id, e);
    if (api === 'StockMove') throw e;
  }
}
