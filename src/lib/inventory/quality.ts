/**
 * Quality control points: a quality check raised when goods are received, dispatched, produced or
 * returned (every time, or every Nth movement), and every N days by the daily run. Server-only.
 */
import type { Tasks } from '@/lib/ops/tasks';
import { isId, isoDay, num, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { addDays, clean } from './stock';

const OPERATION: Record<string, string> = { 'Goods Receipt': 'Goods Receipt', Delivery: 'Delivery', 'Production Output': 'Production Output', 'Customer Return': 'Customer Return' };

async function points(orgId: string) {
  return (await rawRecords(orgId, 'QualityPoint', undefined, 500)).filter((p) => p.data.isActive !== false);
}

const matches = (p: RawRecord, product: RawRecord, vendor: string) =>
  (!isId(p.data.product) || p.data.product === product.id) && (!str(p.data.productCategory) || p.data.productCategory === product.data.category) && (!isId(p.data.vendor) || p.data.vendor === vendor);

async function raise(cu: CU, p: RawRecord, product: RawRecord, from: Record<string, unknown>, day = isoDay()) {
  const { saveRecord } = await import('@/lib/data/records');
  await saveRecord(
    cu,
    'QualityCheck',
    null,
    clean({
      checkType: p.data.checkType || 'Incoming (Goods Receipt)',
      product: product.id,
      checkDate: day,
      result: 'Pending',
      inspector: p.data.inspector,
      sampleSize: p.data.sampleSize,
      qualityPoint: p.id,
      measurements: str(p.data.instructions) || undefined,
      ...from,
    }),
    { quiet: true, skipDuplicateCheck: true },
  );
  await patchData(cu.org.id, p.id, { movementsSince: 0, lastCheck: day });
}

/** A Done movement: checks due at its control points. */
export async function qualityOnMove(cu: CU, move: RawRecord, product: RawRecord) {
  const op = OPERATION[str(move.data.moveType)];
  if (!op) return;
  const orgId = cu.org.id;
  const po = isId(move.data.purchaseOrder) ? await rawRecord(orgId, 'PurchaseOrder', move.data.purchaseOrder) : null;
  const vendor = str(po?.data.vendor);
  for (const p of await points(orgId)) {
    if (p.data.operation !== op || !matches(p, product, vendor)) continue;
    const from = {
      stockMove: move.id,
      purchaseOrder: move.data.purchaseOrder,
      workOrder: move.data.workOrder,
      vendor: vendor || undefined,
      batchNo: move.data.batchNo,
      lot: move.data.lot,
      returnOrder: move.data.returnOrder,
    };
    if (p.data.frequency === 'Every Nth Movement') {
      const n = Math.max(1, Math.round(num(p.data.frequencyN)) || 1);
      const since = num(p.data.movementsSince) + 1;
      if (since >= n) await raise(cu, p, product, from);
      else await patchData(orgId, p.id, { movementsSince: since });
    } else if (p.data.frequency !== 'Every N Days') await raise(cu, p, product, from);
  }
}

/** Daily: control points checked every N days that are due (only those with a product). */
export async function periodicChecks(work: Tasks, cu: CU, today: string) {
  await work.each('quality', await points(cu.org.id), async (p) => {
    if (p.data.frequency !== 'Every N Days' || !isId(p.data.product)) return;
    const every = Math.max(1, Math.round(num(p.data.frequencyN)) || 1);
    const last = str(p.data.lastCheck);
    if (last && addDays(last, every) > today) return;
    const product = await rawRecord(cu.org.id, 'Product', p.data.product);
    if (product) await raise(cu, p, product, {}, today);
  });
}
