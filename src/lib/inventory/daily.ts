/**
 * The daily inventory run, once a day per workspace from any app: automatic reordering rules,
 * reservations before delivery dates, expiry alerts on lots, recurring stock counts and quality
 * checks due every few days. Server-only.
 */
import { adminContext, isId, isoDay, patchData, rawRecord, rawRecords, str, type CU } from '@/lib/finance/system';
import { dateFromToday, formatDateIN } from '@/lib/india';
import { reportError } from '@/lib/ops/report';
import { reserveByDate } from './allocation';
import { recurringCounts } from './operations';
import { periodicChecks } from './quality';
import { replenish } from './replenish';
import { quants } from './stock';

const ran = new Map<string, string>();

/** Lots reaching their alert date that still have stock: a to-do for the warehouse manager, once. */
export async function expiryAlerts(cu: CU, today: string) {
  const orgId = cu.org.id;
  let n = 0;
  for (const lot of await rawRecords(orgId, 'StockLot', undefined, 20000)) {
    if (lot.data.alertSent === true) continue;
    const alert = str(lot.data.alertDate) || str(lot.data.removalDate) || str(lot.data.expiryDate);
    if (!alert || alert > today) continue;
    const stock = (await quants(orgId, { lot: lot.id })).filter((q) => q.qty > 0);
    if (!stock.length) continue;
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
    n++;
  }
  return n;
}

export async function inventoryDaily(cu: CU, today = isoDay()) {
  const s = cu.org.settings?.inventory;
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      reportError('inventory daily', e, name);
    }
  };
  if (s?.autoReplenish !== false) await step('replenish', () => replenish(cu, { automaticOnly: true }));
  await step('reservations', () => reserveByDate(cu, today));
  await step('expiry', () => expiryAlerts(cu, today));
  await step('counts', () => recurringCounts(cu, today));
  await step('quality', () => periodicChecks(cu, today));
  await step('manufacturing', async () => (await import('@/lib/manufacturing/daily')).manufacturingDaily(cu, today));
  await step('vendor scores', async () => (await import('@/lib/purchase/purchase')).scoreVendors(cu.org.id));
}

/** Runs the daily inventory work if it has not run today in this server. */
export async function runInventoryDailyIfDue(orgId: string, timeZone: string) {
  const today = dateFromToday(timeZone);
  if (ran.get(orgId) === today) return;
  ran.set(orgId, today);
  // Only workspaces that keep stock.
  if (!(await rawRecords(orgId, 'Warehouse', undefined, 1)).length) return;
  const cu = await adminContext(orgId);
  if (!cu) return;
  await inventoryDaily(cu, today);
}
