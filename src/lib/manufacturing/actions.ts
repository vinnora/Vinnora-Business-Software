'use server';

/**
 * Manufacturing actions from record pages, the manufacturing page and the shop floor: confirm,
 * produce, check components and schedule work orders; the scheduler run and drag-and-drop
 * rescheduling; start, pause, record and finish operations; steps, breakdowns, scrap, quality
 * alerts and checks from a work center; new BOM versions and merges for engineering changes; repair
 * invoices.
 */
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { act } from '@/lib/data/once';
import { notFor, recordFor } from '@/lib/data/record-guard';
import { RecordError, saveRecord } from '@/lib/data/records';
import { isId, isoDay, num, str } from '@/lib/finance/system';
import { SCRAP_REASONS } from '@/lib/metadata/inventory-objects';
import type { ActionResult } from '@/lib/sales/actions';
import { checkComponents, ecoMerge, ecoNewVersion, produce, repairInvoice } from './engine';
import { moveOperation, moveWorkOrder, runScheduler, scheduleWorkOrder } from './schedule';
import { decideApproval, nextMilestone, rebase, revert, suggestChange, updateDraftOrders } from './plm';
import { answerWorksheet } from './quality';
import { finishOperation, pauseOperation, recordCheck, recordQuantity, reportBreakdown, setStepsDone, startOperation } from './shopfloor';

const APP = /^\/app\/[A-Za-z0-9_-]+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function run(fn: () => Promise<ActionResult>): Promise<ActionResult> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors).join('; ') || e.message };
    throw e;
  }
}
const done = (appHref: string, r: { ok: true; message?: string } | { ok: false; error: string }): ActionResult => {
  if (r.ok) revalidatePath(appHref, 'layout');
  return r.ok ? { ok: true, message: r.message ?? 'Done' } : r;
};

async function canEdit(object: string) {
  const cu = await requireUser();
  return { cu, ok: objectAccess(cu, object).edit };
}

/* Work orders ------------------------------------------------------- */

export async function confirmWorkOrder(appHref: string, id: string): Promise<ActionResult> {
  const { cu, ok } = await canEdit('WorkOrder');
  if (!APP.test(appHref) || !isId(id) || !ok) return { ok: false, error: "You can't change work orders" };
  return run(async () => {
    await saveRecord(cu, 'WorkOrder', id, { status: 'Confirmed' });
    return done(appHref, { ok: true, message: 'Confirmed: components, operations and schedule set' });
  });
}

export async function produceWorkOrder(appHref: string, id: string, input: { qty: number; lot?: string; consume?: Record<string, number> }, requestKey?: string): Promise<ActionResult> {
  const { cu, ok } = await canEdit('WorkOrder');
  if (!APP.test(appHref) || !isId(id) || !ok || !objectAccess(cu, 'StockMove').create) return { ok: false, error: "You can't record production" };
  const no = await notFor(cu, 'edit', ['WorkOrder', id]);
  if (no) return no;
  const consume: Record<string, number> = {};
  for (const [k, v] of Object.entries(input?.consume ?? {}).slice(0, 500)) if (isId(k) && Number.isFinite(Number(v)) && Number(v) >= 0) consume[k] = Number(v);
  const made = { qty: num(input?.qty), lot: str(input?.lot).slice(0, 4000), consume: Object.keys(consume).length ? consume : undefined };
  return act<ActionResult>(cu, requestKey, `produce ${id}`, made, async () => done(appHref, await produce(cu, id, made)));
}

export async function checkWorkOrder(appHref: string, id: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(id) || !objectAccess(cu, 'WorkOrder').read) return { ok: false, error: 'Invalid request' };
  const no = await notFor(cu, 'read', ['WorkOrder', id]);
  if (no) return no;
  const s = await checkComponents(cu, id);
  return done(appHref, { ok: true, message: s ? `Components: ${s.toLowerCase()}` : 'Checked' });
}

export async function scheduleOne(appHref: string, id: string): Promise<ActionResult> {
  const { cu, ok } = await canEdit('WorkOrder');
  if (!APP.test(appHref) || !isId(id) || !ok) return { ok: false, error: "You can't plan work orders" };
  const no = await notFor(cu, 'edit', ['WorkOrder', id]);
  if (no) return no;
  await scheduleWorkOrder(cu, id);
  return done(appHref, { ok: true, message: 'Scheduled at the first free capacity' });
}

export async function runMrpScheduler(appHref: string): Promise<ActionResult> {
  const { cu, ok } = await canEdit('WorkOrder');
  if (!APP.test(appHref) || !ok) return { ok: false, error: "You can't plan work orders" };
  const n = await runScheduler(cu);
  return done(appHref, { ok: true, message: `Scheduled ${n} work order${n === 1 ? '' : 's'} by priority and due date against work center capacity` });
}

export async function reschedule(appHref: string, kind: 'op' | 'wo', id: string, day: string): Promise<ActionResult> {
  const { cu, ok } = await canEdit(kind === 'op' ? 'MfgOperation' : 'WorkOrder');
  if (!APP.test(appHref) || !isId(id) || !DAY.test(day) || !ok) return { ok: false, error: "You can't plan work orders" };
  const no = await notFor(cu, 'edit', [kind === 'op' ? 'MfgOperation' : 'WorkOrder', id]);
  if (no) return no;
  if (day < isoDay()) return { ok: false, error: 'Choose today or a later day' };
  return done(appHref, kind === 'op' ? await moveOperation(cu, id, day) : await moveWorkOrder(cu, id, day));
}

/* Shop floor -------------------------------------------------------- */

export async function operationAction(appHref: string, opId: string, what: 'start' | 'pause' | 'finish', reason: string | { reason?: string } = ''): Promise<ActionResult> {
  const why = typeof reason === 'string' ? reason : str(reason?.reason);
  const { cu, ok } = await canEdit('MfgOperation');
  if (!APP.test(appHref) || !isId(opId) || !ok) return { ok: false, error: "You can't work on operations" };
  const no = await notFor(cu, 'edit', ['MfgOperation', opId]);
  if (no) return no;
  return act<ActionResult>(cu, null, what, opId, async () => done(appHref, what === 'start' ? await startOperation(cu, opId) : what === 'pause' ? await pauseOperation(cu, opId, why) : await finishOperation(cu, opId)));
}

export async function recordOperation(appHref: string, opId: string, input: { qty: number; rejected?: number; lots?: Record<string, string> }, requestKey?: string): Promise<ActionResult> {
  const { cu, ok } = await canEdit('MfgOperation');
  if (!APP.test(appHref) || !isId(opId) || !ok) return { ok: false, error: "You can't work on operations" };
  const no = await notFor(cu, 'edit', ['MfgOperation', opId]);
  if (no) return no;
  const lots: Record<string, string> = {};
  for (const [k, v] of Object.entries(input?.lots ?? {}).slice(0, 200)) if (isId(k) && str(v).trim()) lots[k] = str(v).trim().slice(0, 200);
  const [good, rejected] = [num(input?.qty), num(input?.rejected)];
  return act<ActionResult>(cu, requestKey, `record ${opId}`, [good, rejected, lots], async () => done(appHref, await recordQuantity(cu, opId, good, rejected, lots)));
}

export async function saveSteps(appHref: string, opId: string, n: number): Promise<ActionResult> {
  const { cu, ok } = await canEdit('MfgOperation');
  if (!APP.test(appHref) || !isId(opId) || !ok) return { ok: false, error: "You can't work on operations" };
  const no = await notFor(cu, 'edit', ['MfgOperation', opId]);
  if (no) return no;
  return done(appHref, await setStepsDone(cu, opId, num(n)));
}

export async function breakdown(appHref: string, wcId: string, opId: string, input: { description: string }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(wcId) || !objectAccess(cu, 'MaintenanceRequest').create) return { ok: false, error: "You can't raise maintenance requests" };
  const no = await notFor(cu, 'read', ['WorkCenter', wcId]);
  if (no) return no;
  return run(async () => done(appHref, await reportBreakdown(cu, wcId, str(input?.description), isId(opId) ? opId : undefined)));
}

export async function shopQualityAlert(appHref: string, opId: string, input: { title: string; description: string; severity: string }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(opId) || !objectAccess(cu, 'QualityAlert').create) return { ok: false, error: "You can't raise quality alerts" };
  const title = str(input?.title).trim().slice(0, 200);
  if (!title) return { ok: false, error: 'Say what is wrong' };
  return run(async () => {
    const op = await recordFor(cu, 'MfgOperation', opId);
    const wo = op ? await recordFor(cu, 'WorkOrder', op.data.workOrder) : null;
    if (!op || !wo) return { ok: false, error: 'Operation not found' };
    await saveRecord(cu, 'QualityAlert', null, { name: title, product: wo.data.product, workOrder: wo.id, workCenter: op.data.workCenter, severity: ['Minor', 'Major', 'Critical'].includes(str(input?.severity)) ? input.severity : 'Major', stage: 'New', description: str(input?.description).slice(0, 4000) || undefined, dueDate: isoDay() });
    return done(appHref, { ok: true, message: 'Quality alert raised' });
  });
}

export async function shopScrap(appHref: string, opId: string, input: { product: string; qty: number; reason: string }, requestKey?: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(opId) || !isId(input?.product) || !objectAccess(cu, 'StockMove').create) return { ok: false, error: "You can't record scrap" };
  if (!(num(input.qty) > 0)) return { ok: false, error: 'Enter the quantity scrapped' };
  return act<ActionResult>(cu, requestKey, `scrap ${opId}`, input, async () => {
    const op = await recordFor(cu, 'MfgOperation', opId);
    const wo = op ? await recordFor(cu, 'WorkOrder', op.data.workOrder) : null;
    const product = await recordFor(cu, 'Product', input.product);
    if (!op || !wo || !product) return { ok: false, error: 'Operation not found' };
    const wh = str(wo.data.componentWarehouse) || str(wo.data.warehouse);
    if (!isId(wh)) return { ok: false, error: 'The work order has no warehouse' };
    await saveRecord(cu, 'StockMove', null, { product: product.id, warehouse: wh, moveType: 'Scrap', quantity: num(input.qty), unit: product.data.unit, scrapReason: SCRAP_REASONS.includes(str(input.reason)) ? input.reason : 'Production Loss', moveDate: isoDay(), status: 'Done', workOrder: wo.id, reference: `${wo.name} · ${op.name}` }, { quiet: true, skipDuplicateCheck: true });
    return done(appHref, { ok: true, message: `Scrapped ${num(input.qty)} ${str(product.data.unit)} of ${product.name}` });
  });
}

export async function shopCheck(appHref: string, checkId: string, input: { result?: string; measured?: number | null; notes?: string }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(checkId) || !objectAccess(cu, 'QualityCheck').edit) return { ok: false, error: "You can't record quality checks" };
  const no = await notFor(cu, 'edit', ['QualityCheck', checkId]);
  if (no) return no;
  return run(async () => done(appHref, await recordCheck(cu, checkId, input ?? {})));
}

/* Engineering changes and repairs ------------------------------------ */

export async function startNewVersion(appHref: string, ecoId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(ecoId) || !objectAccess(cu, 'BillOfMaterials').create || !objectAccess(cu, 'EngineeringChange').edit) return { ok: false, error: "You can't change bills of materials" };
  const no = await notFor(cu, 'edit', ['EngineeringChange', ecoId]);
  if (no) return no;
  return run(async () => {
    const r = await ecoNewVersion(cu, ecoId);
    if (!r.ok) return r;
    revalidatePath(appHref, 'layout');
    return { ok: true, href: `${appHref}/BillOfMaterials/${r.id}` };
  });
}

export async function mergeChange(appHref: string, ecoId: string, input: { into: string }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(ecoId) || !isId(input?.into) || !objectAccess(cu, 'EngineeringChange').edit) return { ok: false, error: "You can't change engineering changes" };
  const no = await notFor(cu, 'edit', ['EngineeringChange', ecoId], ['EngineeringChange', input.into]);
  if (no) return no;
  return run(async () => {
    const r = await ecoMerge(cu, ecoId, input.into);
    if (!r.ok) return r;
    revalidatePath(appHref, 'layout');
    return { ok: true, href: `${appHref}/EngineeringChange/${input.into}` };
  });
}

export async function invoiceRepair(appHref: string, id: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(id) || !objectAccess(cu, 'Invoice').create) return { ok: false, error: "You can't create invoices" };
  const no = await notFor(cu, 'read', ['RepairOrder', id]);
  if (no) return no;
  return run(async () => {
    const r = await repairInvoice(cu, id);
    if (!r.ok) return r;
    revalidatePath(appHref, 'layout');
    return { ok: true, href: `${appHref}/Invoice/${r.id}` };
  });
}

/* Lifecycle: milestones, approvals, rebase, revert, suggestions ------ */

const ecoGuard = async (appHref: string, ecoId: string) => {
  const cu = await requireUser();
  return { cu, ok: APP.test(appHref) && Boolean(await recordFor(cu, 'EngineeringChange', ecoId, 'edit')) };
};

export async function ecoNextMilestone(appHref: string, ecoId: string): Promise<ActionResult> {
  const { cu, ok } = await ecoGuard(appHref, ecoId);
  if (!ok) return { ok: false, error: "You can't change engineering changes" };
  return run(async () => done(appHref, await nextMilestone(cu, ecoId)));
}

export async function ecoDecide(appHref: string, ecoId: string, approve: boolean, input: { comment?: string } = {}): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(ecoId) || !objectAccess(cu, 'EngineeringChange').read) return { ok: false, error: "You can't approve engineering changes" };
  const no = await notFor(cu, 'read', ['EngineeringChange', ecoId]);
  if (no) return no;
  return run(async () => done(appHref, await decideApproval(cu, ecoId, approve === true, str(input?.comment).slice(0, 2000))));
}

export async function ecoRebase(appHref: string, ecoId: string): Promise<ActionResult> {
  const { cu, ok } = await ecoGuard(appHref, ecoId);
  if (!ok || !objectAccess(cu, 'BillOfMaterials').edit) return { ok: false, error: "You can't change bills of materials" };
  return run(async () => done(appHref, await rebase(cu, ecoId)));
}

export async function ecoUpdateDrafts(appHref: string, ecoId: string): Promise<ActionResult> {
  const { cu, ok } = await ecoGuard(appHref, ecoId);
  if (!ok || !objectAccess(cu, 'WorkOrder').edit) return { ok: false, error: "You can't change work orders" };
  return run(async () => done(appHref, await updateDraftOrders(cu, ecoId)));
}

export async function ecoRevert(appHref: string, ecoId: string, input: { reason?: string } = {}): Promise<ActionResult> {
  const { cu, ok } = await ecoGuard(appHref, ecoId);
  if (!ok || !objectAccess(cu, 'BillOfMaterials').edit) return { ok: false, error: "You can't change bills of materials" };
  return run(async () => done(appHref, await revert(cu, ecoId, str(input?.reason).slice(0, 2000))));
}

/** A change suggested from the shop floor (or a worksheet), at an operation. */
export async function suggestFromShop(appHref: string, opId: string, input: { title?: string; description?: string; kind?: string }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(opId) || !objectAccess(cu, 'EngineeringChange').create) return { ok: false, error: "You can't suggest engineering changes" };
  const no = await notFor(cu, 'read', ['MfgOperation', opId]);
  if (no) return no;
  const title = str(input?.title).trim();
  if (!title) return { ok: false, error: 'Say what should change' };
  return run(async () => done(appHref, await suggestChange(cu, { title, description: str(input?.description), source: input?.kind === 'worksheet' ? 'Worksheet Suggestion' : 'Shop Floor', operation: opId })));
}

/** An engineering change raised from a quality alert. */
export async function changeFromAlert(appHref: string, alertId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(alertId) || !objectAccess(cu, 'EngineeringChange').create) return { ok: false, error: "You can't create engineering changes" };
  return run(async () => {
    const a = await recordFor(cu, 'QualityAlert', alertId);
    if (!a) return { ok: false, error: 'Quality alert not found' };
    const wo = isId(a.data.workOrder) ? await recordFor(cu, 'WorkOrder', a.data.workOrder) : null;
    const r = await suggestChange(cu, { title: `Fix: ${a.name}`, description: [str(a.data.description), str(a.data.correctiveAction) && `Corrective action: ${str(a.data.correctiveAction)}`].filter(Boolean).join('\n\n'), source: 'Quality Alert', qualityAlert: a.id, product: str(a.data.product) || undefined, bom: str(wo?.data.bom) || undefined });
    if (!r.ok) return r;
    revalidatePath(appHref, 'layout');
    return { ok: true, href: `${appHref}/EngineeringChange/${r.id}` };
  });
}

export async function fillWorksheet(appHref: string, checkId: string, answers: Record<string, unknown>): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(checkId) || !objectAccess(cu, 'QualityCheck').edit) return { ok: false, error: "You can't record quality checks" };
  const no = await notFor(cu, 'edit', ['QualityCheck', checkId]);
  if (no) return no;
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(answers ?? {}).slice(0, 60)) if (/^q\d{1,2}$/.test(k)) clean[k] = str(v).slice(0, 500);
  return run(async () => done(appHref, await answerWorksheet(cu, checkId, clean)));
}
