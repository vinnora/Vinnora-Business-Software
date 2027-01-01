/**
 * Daily manufacturing work (run with the daily inventory work): preventive maintenance requests for
 * equipment whose date is due within a week, and component availability of confirmed work orders
 * checked again. Server-only.
 */
import { num, rawRecords, str, type CU } from '@/lib/finance/system';
import type { Tasks } from '@/lib/ops/tasks';
import { addDays } from '@/lib/inventory/stock';
import { checkComponents, OPEN_WO } from './engine';
import { equipmentOf, preventiveRequest } from './shopfloor';
import { oee } from './reports';

export async function manufacturingDaily(work: Tasks, cu: CU, today: string) {
  const orgId = cu.org.id;
  await work.each('maintenance', await rawRecords(orgId, 'Equipment', undefined, 2000), async (e) => {
    const every = num(e.data.maintenanceEveryDays);
    if (!(every > 0) || !str(e.data.lastMaintenance) || ['Retired'].includes(str(e.data.status))) return;
    const due = addDays(str(e.data.lastMaintenance), every);
    if (due <= addDays(today, 7)) await preventiveRequest(cu, e, `due ${due}`, undefined, due < today ? today : due);
  });
  // Equipment whose work center ran below its OEE threshold over the last 7 days.
  const watched = (await rawRecords(orgId, 'Equipment', undefined, 2000)).filter((e) => num(e.data.maintenanceBelowOee) > 0 && e.data.status !== 'Retired');
  if (watched.length) {
    const rows = await oee(orgId, cu.org.timezone || 'Asia/Kolkata', addDays(today, -7), today);
    for (const r of rows) {
      if (!(r.logged > 0)) continue;
      const eq = await equipmentOf(orgId, r.wc);
      const e = eq && watched.find((x) => x.id === eq.id);
      if (e && r.oee * 100 < num(e.data.maintenanceBelowOee)) await preventiveRequest(cu, e, `OEE ${Math.round(r.oee * 1000) / 10}% over 7 days`, r.wc.id);
    }
  }
  const open = (await rawRecords(orgId, 'WorkOrder', undefined, 5000)).filter((w) => OPEN_WO.includes(str(w.data.status)) && w.data.componentStatus !== 'All Available');
  await work.each('components', open, (w) => checkComponents(cu, w.id));
}
