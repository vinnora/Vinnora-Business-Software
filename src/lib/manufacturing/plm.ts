/**
 * Product lifecycle for bills of materials: change types with milestones and approvals, the routing
 * versioned with the BOM, the production BOM remembered when a change starts (to rebase the change
 * when production moves on), release (effective dates, files moved to the BOM, draft work orders
 * moved to the new version on request), revert, and change suggestions from the shop floor or email.
 * Server-only.
 */
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { objects, recordComments, recordFiles } from '@/lib/db/schema';
import { isId, isoDay, num, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { eqData, type Values } from '@/lib/inventory/stock';
import { engineSave, keep } from './engine';

type Result = { ok: true; message: string; id?: string } | { ok: false; error: string };

/* ------------------------------------------------------------------ */
/* Milestones and approvals                                            */
/* ------------------------------------------------------------------ */

export interface Milestone {
  name: string;
  approval: boolean;
}

/** “Design Review *” → { name: 'Design Review', approval: true }. */
export function milestonesOf(type: RawRecord | null): Milestone[] {
  return str(type?.data.milestones)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 20)
    .map((l) => ({ name: l.replace(/\s*\*\s*$/, '').trim().slice(0, 80), approval: /\*\s*$/.test(l) }))
    .filter((m) => m.name);
}

async function objectId(orgId: string, api: string) {
  const db = await getDb();
  const [o] = await db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, orgId), eq(objects.apiName, api))).limit(1);
  return o?.id ?? null;
}

/** Logs a line in the record's conversation (comments). */
export async function logComment(cu: CU, api: string, recordId: string, body: string) {
  const obj = await objectId(cu.org.id, api);
  if (!obj) return;
  const db = await getDb();
  await db.insert(recordComments).values({ orgId: cu.org.id, objectId: obj, recordId, body: body.slice(0, 4000), authorId: cu.user.id });
}

/** An approval request: a to-do for the approver on the change. */
async function requestApproval(cu: CU, eco: RawRecord, type: RawRecord | null, milestone: string) {
  const approver = isId(type?.data.approver) ? str(type!.data.approver) : '';
  const { saveRecord } = await import('@/lib/data/records');
  await saveRecord(
    cu,
    'FollowUp',
    null,
    keep({ name: `Approve ${eco.name}: ${milestone}`, type: 'To-do', status: 'Open', priority: 'High', dueDate: isoDay(), relatedObject: 'EngineeringChange', relatedId: eco.id, ownerId: approver || undefined, comments: `${eco.name} has reached “${milestone}” and needs approval before it moves on.` }),
    { quiet: true, skipDuplicateCheck: true },
  );
}

/** Before save: a new change starts at its type's first milestone; approvals guard Approved and Released. */
export async function ecoBeforeSave(orgId: string, next: Values, isNew: boolean, before: Values | null, errors: Record<string, string>) {
  const type = isId(next.ecoType) ? await rawRecord(orgId, 'EcoType', next.ecoType) : null;
  const ms = milestonesOf(type);
  if (ms.length && (isNew || next.ecoType !== before?.ecoType || !str(next.milestone))) {
    next.milestone = ms[0].name;
    next.approvalStatus = ms[0].approval ? 'Pending' : 'Not Needed';
  }
  const stage = str(next.stage);
  const moving = stage !== str(before?.stage);
  if (moving && ['Approved', 'Released'].includes(stage) && ['Pending', 'Rejected'].includes(str(next.approvalStatus))) {
    errors.stage ||= next.approvalStatus === 'Rejected' ? 'The approver rejected this change' : `Waiting for approval at “${str(next.milestone)}”`;
  }
  if (moving && stage === 'Released' && ms.length && str(next.milestone) !== ms[ms.length - 1].name) errors.stage ||= `Move it through its milestones first (now at “${str(next.milestone)}”)`;
  if (moving && before?.stage === 'Released' && stage !== 'Reverted') errors.stage ||= 'A released change can only be reverted';
}

/** After a new change is saved with a type whose first milestone needs approval. */
export async function ecoAfterCreate(cu: CU, id: string) {
  const eco = await rawRecord(cu.org.id, 'EngineeringChange', id);
  if (!eco || eco.data.approvalStatus !== 'Pending') return;
  await requestApproval(cu, eco, await rawRecord(cu.org.id, 'EcoType', eco.data.ecoType), str(eco.data.milestone));
}

export async function nextMilestone(cu: CU, ecoId: string): Promise<Result> {
  const orgId = cu.org.id;
  const eco = await rawRecord(orgId, 'EngineeringChange', ecoId);
  if (!eco) return { ok: false, error: 'Engineering change not found' };
  const type = await rawRecord(orgId, 'EcoType', eco.data.ecoType);
  const ms = milestonesOf(type);
  if (!ms.length) return { ok: false, error: 'Choose a change type with milestones first' };
  if (['Released', 'Rejected', 'Merged', 'Reverted'].includes(str(eco.data.stage))) return { ok: false, error: `This change is ${str(eco.data.stage).toLowerCase()}` };
  if (eco.data.approvalStatus === 'Pending') return { ok: false, error: `Waiting for approval at “${str(eco.data.milestone)}”` };
  if (eco.data.approvalStatus === 'Rejected') return { ok: false, error: 'The approver rejected this change' };
  const at = Math.max(0, ms.findIndex((m) => m.name === eco.data.milestone));
  if (at >= ms.length - 1) return { ok: false, error: 'This is the last milestone: release the change' };
  const to = ms[at + 1];
  await engineSave(cu, 'EngineeringChange', ecoId, { milestone: to.name, approvalStatus: to.approval ? 'Pending' : 'Not Needed', stage: eco.data.stage === 'Draft' ? 'In Review' : eco.data.stage });
  if (to.approval) {
    await patchData(orgId, ecoId, { approvedBy: null, approvedOn: null });
    await requestApproval(cu, eco, type, to.name);
  }
  await logComment(cu, 'EngineeringChange', ecoId, `Moved to milestone “${to.name}”${to.approval ? ' (approval requested)' : ''}.`);
  return { ok: true, message: `Now at “${to.name}”${to.approval ? '; approval requested' : ''}` };
}

export async function decideApproval(cu: CU, ecoId: string, approve: boolean, comment: string): Promise<Result> {
  const orgId = cu.org.id;
  const eco = await rawRecord(orgId, 'EngineeringChange', ecoId);
  if (!eco) return { ok: false, error: 'Engineering change not found' };
  if (eco.data.approvalStatus !== 'Pending') return { ok: false, error: 'No approval is waiting' };
  const type = await rawRecord(orgId, 'EcoType', eco.data.ecoType);
  const approver = str(type?.data.approver) || str(eco.data.approver);
  const admin = cu.profile?.systemPermissions?.modifyAllData === true;
  if (approver && approver !== cu.user.id && !admin) return { ok: false, error: 'Only the approver can decide' };
  await engineSave(cu, 'EngineeringChange', ecoId, { approvalStatus: approve ? 'Approved' : 'Rejected', approvedBy: cu.user.id, approvedOn: new Date().toISOString(), stage: approve ? eco.data.stage : 'Rejected' });
  for (const f of await rawRecords(orgId, 'FollowUp', eqData('relatedId', ecoId), 50)) if (f.data.status === 'Open' && f.name.startsWith('Approve ')) await patchData(orgId, f.id, { status: 'Completed' });
  await logComment(cu, 'EngineeringChange', ecoId, `${approve ? 'Approved' : 'Rejected'} at “${str(eco.data.milestone)}” by ${cu.user.name}${comment.trim() ? `: ${comment.trim()}` : ''}`);
  return { ok: true, message: approve ? 'Approved' : 'Rejected' };
}

/* ------------------------------------------------------------------ */
/* Snapshots, versions, rebase                                         */
/* ------------------------------------------------------------------ */

const LINE_KEYS = ['quantity', 'unit', 'scrapPct', 'operationSeq', 'operation', 'forVariant'] as const;
const HEAD_KEYS = ['batchQty', 'labourCost', 'bomType'] as const;
interface Snap {
  head: Record<string, unknown>;
  lines: Record<string, Record<string, unknown>>;
}
const lineKey = (l: RawRecord) => `${str(l.data.component)}|${str(l.data.forVariant)}`;
const pickKeys = (d: Record<string, unknown>, keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, d[k] ?? null]).filter(([, v]) => v !== null && v !== ''));
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export async function snapshot(orgId: string, bomId: string): Promise<Snap> {
  const bom = await rawRecord(orgId, 'BillOfMaterials', bomId);
  const lines: Snap['lines'] = {};
  for (const l of await rawRecords(orgId, 'BomLine', eqData('bom', bomId), 500)) lines[lineKey(l)] = { component: l.data.component, ...pickKeys(l.data, LINE_KEYS) };
  return { head: pickKeys(bom?.data ?? {}, HEAD_KEYS), lines };
}

const parseSnap = (s: unknown): Snap | null => {
  try {
    const j = JSON.parse(str(s));
    return j && typeof j === 'object' && j.lines ? (j as Snap) : null;
  } catch {
    return null;
  }
};

/** Copies a routing as its next version (for a BOM version). */
async function copyRouting(cu: CU, routingId: string): Promise<string | null> {
  const orgId = cu.org.id;
  const old = await rawRecord(orgId, 'Routing', routingId);
  if (!old) return null;
  const version = (num(old.data.version) || 1) + 1;
  const { saveRecord } = await import('@/lib/data/records');
  const v: Values = { ...old.data, name: `${old.name.replace(/ \(v\d+\)$/, '')} (v${version})`, version, previousVersion: old.id, isActive: false };
  for (const k of ['operationCount', 'minutesPerUnit', 'ownerId']) delete v[k];
  const { id } = await saveRecord(cu, 'Routing', null, keep(v), { quiet: true, skipDuplicateCheck: true });
  for (const o of await rawRecords(orgId, 'RoutingOperation', eqData('routing', old.id), 200)) {
    const x: Values = { ...o.data, routing: id };
    delete x.ownerId;
    await saveRecord(cu, 'RoutingOperation', null, keep({ ...x, name: o.name }), { quiet: true, skipDuplicateCheck: true });
  }
  return id;
}

/** After the new BOM version is copied: its own routing version, and the production BOM remembered. */
export async function afterNewVersion(cu: CU, ecoId: string, oldBom: RawRecord, newBomId: string) {
  const orgId = cu.org.id;
  let newRouting: string | null = null;
  if (isId(oldBom.data.routing)) {
    newRouting = await copyRouting(cu, str(oldBom.data.routing));
    if (newRouting) await patchData(orgId, newBomId, { routing: newRouting });
  }
  await patchData(orgId, ecoId, { newRouting, baseSnapshot: JSON.stringify(await snapshot(orgId, oldBom.id)) });
}

/** Whether the production BOM changed since the change started (a rebase is due). */
export async function needsRebase(orgId: string, eco: RawRecord): Promise<boolean> {
  if (!isId(eco.data.bom) || !isId(eco.data.newBom) || ['Released', 'Reverted', 'Merged', 'Rejected'].includes(str(eco.data.stage))) return false;
  const base = parseSnap(eco.data.baseSnapshot);
  if (!base) return false;
  return !same(base, await snapshot(orgId, str(eco.data.bom)));
}

/**
 * Brings production's changes since the change started into the new version: lines production
 * changed and the change did not are copied over; lines both changed differently are conflicts,
 * left as the change has them and listed.
 */
export async function rebase(cu: CU, ecoId: string): Promise<Result> {
  const orgId = cu.org.id;
  const eco = await rawRecord(orgId, 'EngineeringChange', ecoId);
  if (!eco || !isId(eco.data.newBom) || !isId(eco.data.bom)) return { ok: false, error: 'Start the new version first' };
  if (['Released', 'Reverted', 'Merged', 'Rejected'].includes(str(eco.data.stage))) return { ok: false, error: `This change is ${str(eco.data.stage).toLowerCase()}` };
  const base = parseSnap(eco.data.baseSnapshot);
  if (!base) return { ok: false, error: 'No record of the production BOM when the change started' };
  const prod = await snapshot(orgId, str(eco.data.bom));
  const mine = await snapshot(orgId, str(eco.data.newBom));
  const newBom = str(eco.data.newBom);
  const { saveRecord, deleteRecord } = await import('@/lib/data/records');
  const opts = { quiet: true, skipDuplicateCheck: true } as const;
  const myLines = await rawRecords(orgId, 'BomLine', eqData('bom', newBom), 500);
  const productName = async (id: unknown) => (await rawRecord(orgId, 'Product', id))?.name ?? 'component';
  let applied = 0;
  const conflicts: string[] = [];
  for (const k of new Set([...Object.keys(base.lines), ...Object.keys(prod.lines)])) {
    const b = base.lines[k];
    const p = prod.lines[k];
    if (same(b, p)) continue; // production did not touch it
    const m = mine.lines[k];
    if (same(m, p)) continue; // both made the same change
    if (!same(m, b)) {
      conflicts.push(await productName((p ?? b ?? m)?.component));
      continue;
    }
    const row = myLines.find((l) => lineKey(l) === k);
    if (!p && row) await deleteRecord(cu, 'BomLine', row.id);
    else if (p && row) await saveRecord(cu, 'BomLine', row.id, keep({ ...p }), opts);
    else if (p) await saveRecord(cu, 'BomLine', null, keep({ ...p, bom: newBom, name: await productName(p.component) }), opts);
    applied++;
  }
  const headChanges: Values = {};
  for (const k of HEAD_KEYS) {
    if (same(base.head[k], prod.head[k])) continue;
    if (same(mine.head[k], base.head[k])) headChanges[k] = prod.head[k];
    else if (!same(mine.head[k], prod.head[k])) conflicts.push(k === 'batchQty' ? 'batch size' : k === 'labourCost' ? 'labour cost' : 'BOM type');
  }
  if (Object.keys(headChanges).length) {
    await engineSave(cu, 'BillOfMaterials', newBom, headChanges);
    applied++;
  }
  await patchData(orgId, ecoId, { baseSnapshot: JSON.stringify(prod), rebasedOn: new Date().toISOString() });
  const msg = `${applied} production change${applied === 1 ? '' : 's'} brought in${conflicts.length ? `; kept this change’s version where both changed: ${conflicts.join(', ')}` : ''}`;
  await logComment(cu, 'EngineeringChange', ecoId, `Rebased on the production BOM: ${msg}.`);
  return { ok: true, message: msg };
}

/* ------------------------------------------------------------------ */
/* Release, revert, draft orders                                       */
/* ------------------------------------------------------------------ */

/** On release: effective dates, routing versions switched, and the change's files linked to the new BOM. */
export async function afterRelease(cu: CU, eco: RawRecord) {
  const orgId = cu.org.id;
  const now = new Date().toISOString();
  const oldBom = isId(eco.data.bom) ? await rawRecord(orgId, 'BillOfMaterials', eco.data.bom) : null;
  if (isId(eco.data.newBom)) await patchData(orgId, str(eco.data.newBom), { effectiveFrom: now, effectiveTo: null });
  if (oldBom && oldBom.id !== eco.data.newBom) await patchData(orgId, oldBom.id, { effectiveTo: now });
  if (isId(eco.data.newRouting)) {
    await patchData(orgId, str(eco.data.newRouting), { isActive: true });
    if (oldBom && isId(oldBom.data.routing) && oldBom.data.routing !== eco.data.newRouting) await patchData(orgId, str(oldBom.data.routing), { isActive: false });
  }
  // Design files: those of the change (not marked archived) are linked to the new BOM.
  if (isId(eco.data.newBom)) {
    const db = await getDb();
    const bomObj = await objectId(orgId, 'BillOfMaterials');
    const have = new Set((await db.select({ n: recordFiles.fileName }).from(recordFiles).where(and(eq(recordFiles.orgId, orgId), eq(recordFiles.recordId, str(eco.data.newBom))))).map((r) => r.n));
    const files = await db.select().from(recordFiles).where(and(eq(recordFiles.orgId, orgId), eq(recordFiles.recordId, eco.id)));
    for (const f of files) {
      if (!bomObj || /^archived[\s_-]/i.test(f.fileName) || have.has(f.fileName)) continue;
      await db.insert(recordFiles).values({ orgId, objectId: bomObj, recordId: str(eco.data.newBom), fileName: f.fileName, contentType: f.contentType, size: f.size, content: f.content, uploadedById: f.uploadedById });
    }
  }
  await logComment(cu, 'EngineeringChange', eco.id, `Released: ${oldBom ? `${oldBom.name} retired, ` : ''}new version in production from ${isoDay()}.`);
}

/** Draft work orders on the old BOM move to the new one; confirmed and running ones keep theirs. */
export async function updateDraftOrders(cu: CU, ecoId: string): Promise<Result> {
  const orgId = cu.org.id;
  const eco = await rawRecord(orgId, 'EngineeringChange', ecoId);
  if (!eco || eco.data.stage !== 'Released' || !isId(eco.data.newBom) || !isId(eco.data.bom)) return { ok: false, error: 'Release the change first' };
  const nb = await rawRecord(orgId, 'BillOfMaterials', eco.data.newBom);
  let n = 0;
  for (const w of await rawRecords(orgId, 'WorkOrder', eqData('bom', str(eco.data.bom)), 2000)) {
    if (str(w.data.status) !== 'Draft') continue;
    await engineSave(cu, 'WorkOrder', w.id, { bom: eco.data.newBom, routing: nb?.data.routing || undefined });
    n++;
  }
  await patchData(orgId, ecoId, { draftOrdersUpdated: num(eco.data.draftOrdersUpdated) + n });
  if (n) await logComment(cu, 'EngineeringChange', ecoId, `${n} draft work order${n === 1 ? '' : 's'} moved to ${nb?.name ?? 'the new BOM'}.`);
  return { ok: true, message: n ? `${n} draft work order${n === 1 ? '' : 's'} now use the new BOM` : 'No draft work orders on the old BOM' };
}

/** Puts the previous version back in production; the change is marked Reverted. */
export async function revert(cu: CU, ecoId: string, reason: string): Promise<Result> {
  const orgId = cu.org.id;
  const eco = await rawRecord(orgId, 'EngineeringChange', ecoId);
  if (!eco || eco.data.stage !== 'Released') return { ok: false, error: 'Only a released change can be reverted' };
  if (!isId(eco.data.newBom) || !isId(eco.data.bom)) return { ok: false, error: 'This change has no BOM version to revert' };
  const later = (await rawRecords(orgId, 'BillOfMaterials', eqData('previousVersion', str(eco.data.newBom)), 20)).find((b) => b.data.isActive !== false);
  if (later) return { ok: false, error: `${later.name} replaced this version since; revert that change first` };
  const now = new Date().toISOString();
  const nb = await rawRecord(orgId, 'BillOfMaterials', eco.data.newBom);
  const ob = await rawRecord(orgId, 'BillOfMaterials', eco.data.bom);
  await engineSave(cu, 'BillOfMaterials', str(eco.data.bom), { isActive: true });
  await engineSave(cu, 'BillOfMaterials', str(eco.data.newBom), { isActive: false });
  await patchData(orgId, str(eco.data.bom), { effectiveTo: null });
  await patchData(orgId, str(eco.data.newBom), { effectiveTo: now });
  if (isId(eco.data.newRouting)) {
    await patchData(orgId, str(eco.data.newRouting), { isActive: false });
    if (isId(ob?.data.routing)) await patchData(orgId, str(ob!.data.routing), { isActive: true });
  }
  let moved = 0;
  for (const w of await rawRecords(orgId, 'WorkOrder', eqData('bom', str(eco.data.newBom)), 2000)) {
    if (str(w.data.status) !== 'Draft') continue;
    await engineSave(cu, 'WorkOrder', w.id, { bom: eco.data.bom, routing: ob?.data.routing || undefined });
    moved++;
  }
  await engineSave(cu, 'EngineeringChange', ecoId, { stage: 'Reverted' });
  await patchData(orgId, ecoId, { revertedOn: now });
  await logComment(cu, 'EngineeringChange', ecoId, `Reverted by ${cu.user.name}: ${ob?.name ?? 'the previous version'} is back in production${moved ? `, ${moved} draft work order(s) moved back` : ''}.${reason.trim() ? ` Reason: ${reason.trim()}` : ''}`);
  return { ok: true, message: `${nb?.name ?? 'The new version'} withdrawn; ${ob?.name ?? 'the previous version'} is back in production` };
}

/* ------------------------------------------------------------------ */
/* Suggestions (shop floor, worksheets, email)                         */
/* ------------------------------------------------------------------ */

export interface Suggestion {
  title: string;
  description: string;
  source: 'Shop Floor' | 'Worksheet Suggestion' | 'Email' | 'Quality Alert';
  operation?: string;
  product?: string;
  bom?: string;
  qualityAlert?: string;
  requestedBy?: string;
}

export async function suggestChange(cu: CU, s: Suggestion): Promise<Result> {
  const orgId = cu.org.id;
  const op = isId(s.operation) ? await rawRecord(orgId, 'MfgOperation', s.operation) : null;
  const wo = op ? await rawRecord(orgId, 'WorkOrder', op.data.workOrder) : null;
  const bom = isId(s.bom) ? s.bom : str(wo?.data.bom) || undefined;
  const product = isId(s.product) ? s.product : str(wo?.data.product) || undefined;
  const type = (await rawRecords(orgId, 'EcoType', undefined, 50)).find((t) => t.data.isActive !== false);
  const { saveRecord } = await import('@/lib/data/records');
  const { id } = await saveRecord(
    cu,
    'EngineeringChange',
    null,
    keep({
      name: s.title.trim().slice(0, 200) || 'Change suggested',
      description: s.description.trim().slice(0, 8000),
      changeType: s.source === 'Worksheet Suggestion' ? 'Drawing / Spec Update' : 'Design Change',
      stage: 'Draft',
      source: s.source,
      bom,
      product,
      operation: op?.id,
      workCenter: op?.data.workCenter,
      qualityAlert: s.qualityAlert,
      requestedBy: s.requestedBy ?? cu.user.id,
      ecoType: type?.id,
      reason: op ? `Raised at ${op.name} of ${wo?.name ?? 'a work order'}` : undefined,
    }),
    { quiet: true, skipDuplicateCheck: true },
  );
  return { ok: true, id, message: 'Change suggested; engineering will review it' };
}

/** Effective dates of each version of a product's BOMs, and the work orders made with each. */
export async function versionHistory(orgId: string, productId: string) {
  const boms = (await rawRecords(orgId, 'BillOfMaterials', eqData('product', productId), 100)).sort((a, b) => (num(a.data.version) || 1) - (num(b.data.version) || 1));
  const wos = await rawRecords(orgId, 'WorkOrder', eqData('product', productId), 5000);
  const ecos = await rawRecords(orgId, 'EngineeringChange', eqData('product', productId), 500);
  return {
    boms: boms.map((b) => ({
      bom: b,
      from: str(b.data.effectiveFrom),
      to: str(b.data.effectiveTo),
      orders: wos.filter((w) => w.data.bom === b.id).map((w) => ({ wo: w, started: str(w.data.startedOn), status: str(w.data.status), revision: str(w.data.bomRevision) })),
    })),
    ecos,
  };
}
