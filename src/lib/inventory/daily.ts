/**
 * The daily inventory run (src/lib/ops/daily.ts): automatic reordering rules,
 * reservations before delivery dates, expiry alerts on lots, recurring stock counts and quality
 * checks due every few days. Server-only.
 */
import { isId, isoDay, patchData, rawRecord, rawRecords, str, type CU } from '@/lib/finance/system';
import { formatDateIN } from '@/lib/india';
import { tasks, type Tasks } from '@/lib/ops/tasks';
import { reserveByDate } from './allocation';
import { recurringCounts } from './operations';
import { periodicChecks } from './quality';
import { replenish } from './replenish';
import { quants } from './stock';

/** Lots reaching their alert date that still have stock: a to-do for the warehouse manager, once. */
async function expiryAlerts(work: Tasks, cu: CU, today: string) {
  const orgId = cu.org.id;
  const lots = (await rawRecords(orgId, 'StockLot', undefined, 20000)).filter((l) => l.data.alertSent !== true);
  await work.each('expiry', lots, async (lot) => {
    if (lot.data.alertSent === true) return;
    const alert = str(lot.data.alertDate) || str(lot.data.removalDate) || str(lot.data.expiryDate);
    if (!alert || alert > today) return;
    const stock = (await quants(orgId, { lot: lot.id })).filter((q) => q.qty > 0);
    if (!stock.length) return;
    const wh = await rawRecord(orgId, 'Warehouse', stock[0].warehouse);
    const product = await rawRecord(orgId, 'Product', lot.data.product);
    const units = stock.reduce((s, q) => s + q.qty, 0);
    const { saveRecord } = await import('@/lib/data/records');
    await saveRecord(
      cu,
      'FollowUp',
      null,
      {
        name: `${product?.name ?? 'Product'} lot ${lot.name}: ${units} in stock, ${str(lot.data.expiryDate) ? `expires ${formatDateIN(lot.data.expiryDate)}` : 'due for removal'}`.slice(0, 255),
        type: 'To-do',
        status: 'Open',
        priority: 'High',
        dueDate: today,
        relatedObject: 'StockLot',
        relatedId: lot.id,
        ownerId: isId(wh?.data.manager) ? wh!.data.manager : (lot.ownerId ?? undefined),
      },
      { quiet: true, skipDuplicateCheck: true },
    );
    await patchData(orgId, lot.id, { alertSent: true });
  });
}

export async function inventoryDaily(cu: CU, today = isoDay()) {
  const s = cu.org.settings?.inventory;
  const work = tasks('inventory daily', cu.org.id);
  if (s?.autoReplenish !== false) await work.step('replenish', () => replenish(cu, { automaticOnly: true }));
  await work.step('reservations', () => reserveByDate(cu, today));
  await work.step('expiry', () => expiryAlerts(work, cu, today));
  await work.step('counts', () => recurringCounts(work, cu, today));
  await work.step('quality', () => periodicChecks(work, cu, today));
  await work.step('manufacturing', async () => (await import('@/lib/manufacturing/daily')).manufacturingDaily(work, cu, today));
  await work.step('vendor scores', async () => (await import('@/lib/purchase/purchase')).scoreVendors(cu.org.id));
  work.end();
}
