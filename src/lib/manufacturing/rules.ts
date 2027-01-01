/**
 * Manufacturing rules run when records are saved (see src/lib/crm/hooks.ts): work orders confirmed,
 * done by hand, cancelled or resized; components changed after consumption; time logs; unbuild and
 * repair orders; engineering changes released; maintenance repaired; measured quality checks.
 * Records the engine saves itself are left alone. Server-only.
 */
import type { ObjectDef } from '@/lib/metadata/describe';
import { isId, num, rawRecord, str, type CU } from '@/lib/finance/system';
import { engineContext, refuseShort, shortage, type Values } from '@/lib/inventory/stock';

export const MFG_RULES = new Set(['WorkOrder', 'WorkOrderComponent', 'WorkLog', 'UnbuildOrder', 'RepairOrder', 'RepairLine', 'EngineeringChange', 'MaintenanceRequest', 'QualityCheck', 'QualityAlert', 'MfgOperation']);

const OPEN = ['Confirmed', 'Materials Issued', 'In Progress'];

export async function mfgBeforeSave(cu: CU, obj: ObjectDef, id: string | null, next: Values, isNew: boolean, errors: Record<string, string>, before: Values | null) {
  if (engineContext().mfg) return;
  const orgId = cu.org.id;
  const api = obj.apiName;
  if (api === 'WorkOrder') {
    if (!(num(next.quantity) > 0)) errors.quantity ||= 'Enter the quantity to make';
    if (isNew && !isId(next.bom) && isId(next.product)) {
      const { bomFor } = await import('./engine');
      const bom = await bomFor(orgId, next.product);
      if (bom) next.bom = bom.id;
    }
    if (id && next.status === 'Done' && OPEN.includes(str(before?.status)) && num(next.quantity) > num(next.producedQty)) {
      const { componentsShort } = await import('./engine');
      const short = await componentsShort(cu, id, next);
      if (short) errors.status ||= short;
    }
    if (!isNew && before && num(next.producedQty) > 0 && num(next.quantity) < num(next.producedQty)) errors.quantity ||= `${num(next.producedQty)} are already made`;
    return;
  }
  if (api === 'WorkOrderComponent') {
    if (num(next.consumedQty) < 0) errors.consumedQty ||= 'Can’t be below zero';
    const wo = await rawRecord(orgId, 'WorkOrder', next.workOrder);
    if (isNew && wo && wo.data.status !== 'Draft') next.isExtra = true;
    if (wo?.data.status === 'Cancelled') errors.workOrder ||= 'The work order is cancelled';
    const more = num(next.consumedQty) - num(before?.consumedQty);
    if (wo && more > 0 && ['In Progress', 'Done', 'Materials Issued'].includes(str(wo.data.status))) {
      const short = await refuseShort(cu, [{ product: next.product, warehouse: str(wo.data.componentWarehouse) || str(wo.data.warehouse), lot: next.lot, qty: more }]);
      if (short) errors.consumedQty ||= short;
    }
    if (!num(next.unitCost) && isId(next.product)) {
      const p = await rawRecord(orgId, 'Product', next.product);
      next.unitCost = num(p?.data.averageCost) || num(p?.data.costPrice) || undefined;
      next.unit ||= p?.data.unit;
    }
    return;
  }
  if (api === 'WorkLog') {
    const a = Date.parse(str(next.startedAt));
    const b = Date.parse(str(next.endedAt));
    if (Number.isFinite(a) && Number.isFinite(b)) {
      if (b < a) errors.endedAt ||= 'Ends before it starts';
      else next.minutes = Math.round(((b - a) / 60000) * 10) / 10;
    }
    if (!isId(next.workCenter) && isId(next.operation)) next.workCenter = (await rawRecord(orgId, 'MfgOperation', next.operation))?.data.workCenter;
    return;
  }
  if (api === 'UnbuildOrder') {
    if (!(num(next.quantity) > 0)) errors.quantity ||= 'Enter the quantity to unbuild';
    if (before?.status === 'Done' && next.status !== 'Done') errors.status ||= 'An unbuild order that is done can’t be undone';
    if (next.status === 'Done' && before?.status !== 'Done') {
      const { bomFor } = await import('./engine');
      if (!isId(next.workOrder) && !(await bomFor(orgId, next.product, next.bom))) errors.bom ||= 'The product has no bill of materials to unbuild by';
      const short = await shortage(cu, [{ product: next.product, warehouse: next.warehouse, lot: next.lot, qty: num(next.quantity) }]);
      if (short) errors.quantity ||= short;
    }
    return;
  }
  if (api === 'RepairOrder') {
    if (id && next.status === 'Repaired' && before?.status !== 'Repaired') {
      const { repairNeeds } = await import('./engine');
      const short = await refuseShort(cu, await repairNeeds(orgId, id, next));
      if (short) errors.status ||= short;
    }
    return;
  }
  if (api === 'RepairLine') {
    if (!num(next.unitPrice) && isId(next.product) && next.lineType !== 'Remove (Part Taken Out)') {
      const p = await rawRecord(orgId, 'Product', next.product);
      if (num(p?.data.listPrice) > 0) next.unitPrice = num(p?.data.listPrice);
    }
    return;
  }
  if (api === 'EngineeringChange') {
    const { ecoBeforeSave } = await import('./plm');
    await ecoBeforeSave(orgId, next, isNew, before, errors);
    return;
  }
  if (api === 'QualityCheck') {
    const { checkBeforeSave } = await import('./quality');
    await checkBeforeSave(cu, id, next, isNew, before, errors);
    if (isNew && isId(next.qualityPoint)) {
      const p = await rawRecord(orgId, 'QualityPoint', next.qualityPoint);
      for (const k of ['normMin', 'normMax', 'measureUnit'] as const) if ((next[k] === undefined || next[k] === null || next[k] === '') && p?.data[k] !== undefined) next[k] = p.data[k];
    }
    // A measurement decides the result against its norm.
    const m = next.measuredValue;
    const changed = m !== undefined && m !== null && m !== '' && (isNew || num(m) !== num(before?.measuredValue));
    if (changed && (next.normMin !== undefined || next.normMax !== undefined)) {
      const lo = next.normMin === undefined || next.normMin === null || next.normMin === '' ? -Infinity : num(next.normMin);
      const hi = next.normMax === undefined || next.normMax === null || next.normMax === '' ? Infinity : num(next.normMax);
      next.result = num(m) >= lo && num(m) <= hi ? 'Pass' : 'Fail';
    }
    return;
  }
}

export async function mfgAfterSave(cu: CU, obj: ObjectDef, id: string, saved: Values, isNew: boolean, before: Values | null) {
  if (engineContext().mfg) return;
  const api = obj.apiName;
  const was = str(before?.status);
  const now = str(saved.status);
  if (api === 'WorkOrder') {
    const e = await import('./engine');
    if (now === 'Confirmed' && (isNew || was === 'Draft' || was === '')) return e.confirmWorkOrder(cu, id);
    if (now === 'Done' && was !== 'Done' && OPEN.includes(was)) {
      const left = num(saved.quantity) - num(saved.producedQty);
      if (left > 0) await e.produce(cu, id, { qty: left }, true);
      return;
    }
    if (now === 'Cancelled' && was !== 'Cancelled') return e.cancelWorkOrder(cu, id);
    if (!isNew && OPEN.includes(now) && !(num(saved.producedQty) > 0) && num(before?.quantity) !== num(saved.quantity)) return e.rescale(cu, id, num(before?.quantity), num(saved.quantity));
    return;
  }
  if (api === 'WorkOrderComponent') {
    const { componentChanged } = await import('./engine');
    return componentChanged(cu, id, saved, before);
  }
  if (api === 'WorkLog') {
    if (isId(saved.operation)) {
      const { recount } = await import('./shopfloor');
      await recount(cu, saved.operation);
    }
    return;
  }
  if (api === 'UnbuildOrder' && now === 'Done' && was !== 'Done') {
    const { unbuild } = await import('./engine');
    return unbuild(cu, id);
  }
  if (api === 'RepairOrder') {
    if (now === 'Repaired' && was !== 'Repaired') {
      const { repairStock } = await import('./engine');
      return repairStock(cu, id);
    }
    if (now === 'Under Repair' && was !== 'Under Repair' && isId(saved.installedProduct)) {
      const { patchData } = await import('@/lib/finance/system');
      await patchData(cu.org.id, saved.installedProduct, { status: 'Under Repair' });
    }
    return;
  }
  if (api === 'EngineeringChange' && isNew) {
    const { ecoAfterCreate } = await import('./plm');
    await ecoAfterCreate(cu, id);
  }
  if (api === 'QualityAlert' && isNew && !isId(saved.team)) {
    const { teamFor } = await import('./quality');
    const team = await teamFor(cu.org.id, saved);
    if (team) {
      const { patchData } = await import('@/lib/finance/system');
      await patchData(cu.org.id, id, { team });
    }
    return;
  }
  if (api === 'EngineeringChange' && saved.stage === 'Released' && before?.stage !== 'Released') {
    const { ecoReleased } = await import('./engine');
    return ecoReleased(cu, id);
  }
  if (api === 'MaintenanceRequest' && saved.stage === 'Repaired' && before?.stage !== 'Repaired') {
    const { maintenanceDone } = await import('./shopfloor');
    return maintenanceDone(cu, id);
  }
}
