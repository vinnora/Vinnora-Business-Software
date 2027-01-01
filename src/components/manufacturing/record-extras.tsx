/**
 * Manufacturing additions to record pages. Buttons: confirm, produce, check components and schedule
 * a work order; start a new BOM version or merge an engineering change; invoice a repair; open an
 * operation or work center on the shop floor; compare BOM versions. Panels: a work order's
 * operations, components, costs, sub-assemblies and traceability; a BOM's multi-level structure and
 * versions; the change an engineering change makes; a work center's load and OEE. Server components.
 */
import Link from 'next/link';
import { CalendarClock, GitBranch, Monitor, RefreshCw, Search } from 'lucide-react';
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import type { RecordView } from '@/lib/data/records';
import { isId, isoDay, num, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import { addDays, eqData, onHand } from '@/lib/inventory/stock';
import { changeFromAlert, checkWorkOrder, confirmWorkOrder, ecoDecide, ecoNextMilestone, ecoRebase, ecoRevert, ecoUpdateDrafts, fillWorksheet, invoiceRepair, mergeChange, produceWorkOrder, scheduleOne, startNewVersion } from '@/lib/manufacturing/actions';
import { milestonesOf, needsRebase } from '@/lib/manufacturing/plm';
import { hasPhoto, parseWorksheet } from '@/lib/manufacturing/quality';
import { components, operations } from '@/lib/manufacturing/engine';
import { bomStructure, compareBoms, oee, upstreamTrace, workCenterLoad } from '@/lib/manufacturing/reports';
import { localOf } from '@/lib/manufacturing/schedule';
import { ActionButton } from '@/components/sales/sales-buttons';
import { MiniForm, type FormField } from './mfg-controls';

type CU = NonNullable<CurrentUser>;
const OPEN = ['Confirmed', 'Materials Issued', 'In Progress'];
const TH = 'px-4 py-2 text-left text-xs font-medium text-muted';
const THR = 'px-4 py-2 text-right text-xs font-medium text-muted';
const TD = 'px-4 py-1.5';
const TDR = 'px-4 py-1.5 text-right tabular-nums';

export async function MfgButtons({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  const v = record.values;
  const id = record.id;
  const orgId = cu.org.id;
  if (object === 'WorkOrder') {
    const edit = record.access.edit && objectAccess(cu, 'WorkOrder').edit;
    const status = str(v.status);
    if (status === 'Draft' && edit) return <ActionButton primary action={confirmWorkOrder.bind(null, appHref, id)} label="Confirm" busy="Confirming…" title="Take the components from the bill of materials and the operations from the routing, raise sub-assembly work orders and schedule it" />;
    if (!OPEN.includes(status)) {
      return num(v.producedQty) > 0 ? (
        <Link className="btn-secondary" href={`${appHref}/manufacturing?view=trace&wo=${id}`}>
          <Search className="h-4 w-4" /> Traceability
        </Link>
      ) : null;
    }
    const product = await rawRecord(orgId, 'Product', v.product);
    const left = Math.max(0, num(v.quantity) - num(v.producedQty));
    const fields: FormField[] = [{ name: 'qty', label: `Quantity made now (${str(product?.data.unit)})`, type: 'number', defaultValue: String(left), required: true }];
    const tracking = str(product?.data.tracking);
    if (tracking === 'Lot' || tracking === 'Serial Number') fields.push({ name: 'lot', label: tracking === 'Lot' ? 'Lot no.' : 'Serial nos. (comma-separated)', placeholder: str(v.lotNumber) || (record.values.name as string) || '', hint: 'Blank: the work order’s lot number, else its number' });
    for (const c of await components(orgId, id)) {
      const p = await rawRecord(orgId, 'Product', c.data.product);
      fields.push({ name: `consume.${c.id}`, label: `${p?.name ?? 'Component'} used (${str(c.data.unit)})`, type: 'number', placeholder: 'Its share of the quantity', hint: `Planned ${num(c.data.plannedQty)}, used so far ${num(c.data.consumedQty)}` });
    }
    const op = (await operations(orgId, id)).find((o) => ['In Progress', 'Paused', 'Ready'].includes(str(o.data.status)));
    return (
      <>
        {edit && objectAccess(cu, 'StockMove').create && <MiniForm primary keyed action={produceWorkOrder.bind(null, appHref, id)} fields={fields} label="Produce" submit="Put into stock" busy="Producing…" title="Consume the components and put the finished goods into stock" />}
        <ActionButton action={checkWorkOrder.bind(null, appHref, id)} label="Check components" busy="Checking…" icon={<RefreshCw className="h-4 w-4" />} />
        {edit && <ActionButton action={scheduleOne.bind(null, appHref, id)} label="Schedule" busy="Scheduling…" title="Plan its operations at the first free capacity of their work centers" icon={<CalendarClock className="h-4 w-4" />} />}
        {op && (
          <Link className="btn-secondary" href={`${appHref}/shopfloor?wc=${str(op.data.workCenter)}&op=${op.id}`}>
            <Monitor className="h-4 w-4" /> Shop floor
          </Link>
        )}
      </>
    );
  }
  if (object === 'MfgOperation' && isId(v.workCenter)) {
    return (
      <Link className="btn-secondary" href={`${appHref}/shopfloor?wc=${str(v.workCenter)}&op=${id}`}>
        <Monitor className="h-4 w-4" /> Shop floor
      </Link>
    );
  }
  if (object === 'WorkCenter') {
    return (
      <Link className="btn-secondary" href={`${appHref}/shopfloor?wc=${id}`}>
        <Monitor className="h-4 w-4" /> Shop floor
      </Link>
    );
  }
  if (object === 'EngineeringChange') {
    const stage = str(v.stage);
    const closed = ['Released', 'Rejected', 'Merged', 'Reverted'].includes(stage);
    const eco = await rawRecord(orgId, 'EngineeringChange', id);
    const type = isId(v.ecoType) ? await rawRecord(orgId, 'EcoType', v.ecoType) : null;
    const ms = milestonesOf(type);
    const at = ms.findIndex((m) => m.name === v.milestone);
    const approver = str(type?.data.approver);
    const canDecide = v.approvalStatus === 'Pending' && (approver === cu.user.id || !approver || cu.profile?.systemPermissions?.modifyAllData === true);
    const rebaseDue = eco ? await needsRebase(orgId, eco) : false;
    const others = closed ? [] : (await rawRecords(orgId, 'EngineeringChange', undefined, 500)).filter((e) => e.id !== id && !['Released', 'Rejected', 'Merged', 'Reverted'].includes(str(e.data.stage)) && (str(e.data.bom) || str(e.data.product)) === (str(v.bom) || str(v.product)));
    return (
      <>
        {!closed && !isId(v.newBom) && (isId(v.bom) || isId(v.product)) && record.access.edit && <ActionButton primary action={startNewVersion.bind(null, appHref, id)} label="Start new BOM version" busy="Copying…" title="Copy the bill of materials as the next revision to change; it is used when this change is released" icon={<GitBranch className="h-4 w-4" />} />}
        {isId(v.newBom) && isId(v.bom) && (
          <Link className="btn-secondary" href={`${appHref}/manufacturing?view=compare&bom=${str(v.bom)}&bom=${str(v.newBom)}`}>
            Compare versions
          </Link>
        )}
        {!closed && ms.length > 0 && at < ms.length - 1 && v.approvalStatus !== 'Pending' && v.approvalStatus !== 'Rejected' && record.access.edit && <ActionButton action={ecoNextMilestone.bind(null, appHref, id)} label={`Next: ${ms[at + 1]?.name ?? ''}`} busy="Moving…" title="Move to the next milestone of its change type" />}
        {canDecide && <MiniForm primary action={ecoDecide.bind(null, appHref, id, true)} fields={[{ name: 'comment', label: 'Comment (optional)', type: 'textarea' }]} label="Approve" submit="Approve" busy="Approving…" />}
        {canDecide && <MiniForm danger action={ecoDecide.bind(null, appHref, id, false)} fields={[{ name: 'comment', label: 'Why is it rejected?', type: 'textarea', required: true }]} label="Reject" submit="Reject" busy="Rejecting…" />}
        {rebaseDue && record.access.edit && <ActionButton primary action={ecoRebase.bind(null, appHref, id)} label="Rebase on production BOM" busy="Rebasing…" title="The production BOM changed since this change started: bring those changes into the new version" icon={<RefreshCw className="h-4 w-4" />} />}
        {stage === 'Released' && isId(v.newBom) && record.access.edit && <ActionButton action={ecoUpdateDrafts.bind(null, appHref, id)} label="Update draft work orders" busy="Updating…" title="Draft work orders on the old BOM switch to the new version; confirmed and running ones keep the old one" />}
        {stage === 'Released' && isId(v.newBom) && record.access.edit && <MiniForm danger action={ecoRevert.bind(null, appHref, id)} fields={[{ name: 'reason', label: 'Why revert?', type: 'textarea' }]} label="Revert" submit="Put the old version back" busy="Reverting…" title="Put the previous BOM version back in production" />}
        {isId(v.product) && (
          <Link className="btn-secondary" href={`${appHref}/manufacturing?view=plm&product=${str(v.product)}`}>
            Product history
          </Link>
        )}
        {others.length > 0 && record.access.edit && <MiniForm action={mergeChange.bind(null, appHref, id)} fields={[{ name: 'into', label: 'Merge into', type: 'select', options: others.map((e) => ({ value: e.id, label: `${e.name} (${str(e.data.stage)})` })) }]} label="Merge" submit="Merge" busy="Merging…" title="Add this change's reason and description to another change for the same BOM" />}
      </>
    );
  }
  if (object === 'QualityAlert' && objectAccess(cu, 'EngineeringChange').create) {
    return <ActionButton action={changeFromAlert.bind(null, appHref, id)} label="Raise engineering change" busy="Raising…" title="Start an engineering change to fix the cause in the product or its BOM" icon={<GitBranch className="h-4 w-4" />} />;
  }
  if (object === 'BillOfMaterials' && isId(v.product)) {
    return (
      <>
        {isId(v.previousVersion) && (
          <Link className="btn-secondary" href={`${appHref}/manufacturing?view=compare&bom=${str(v.previousVersion)}&bom=${id}`}>
            <GitBranch className="h-4 w-4" /> Compare with previous version
          </Link>
        )}
        <Link className="btn-secondary" href={`${appHref}/manufacturing?view=plm&product=${str(v.product)}`}>
          Versions &amp; changes
        </Link>
      </>
    );
  }
  if (object === 'RepairOrder' && v.underWarranty !== true && !isId(v.invoice) && ['Repaired', 'Delivered', 'Under Repair', 'Confirmed'].includes(str(v.status)) && objectAccess(cu, 'Invoice').create) {
    return <ActionButton action={invoiceRepair.bind(null, appHref, id)} label="Create invoice" busy="Creating…" title="A draft invoice for the parts fitted and the labour" />;
  }
  return null;
}

function Panel({ title, hint, children, action }: { title: string; hint?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <div>
          <h2 className="font-semibold">{title}</h2>
          {hint && <p className="text-xs text-muted">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="overflow-x-auto">{children}</div>
    </section>
  );
}

export async function MfgPanels({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  const orgId = cu.org.id;
  const id = record.id;
  const v = record.values;
  const tz = cu.org.timezone || 'Asia/Kolkata';
  const link = (o: string, rid: unknown, label: string) =>
    isId(rid) ? (
      <Link className="text-el hover:underline" href={`${appHref}/${o}/${rid}`}>
        {label || '—'}
      </Link>
    ) : (
      <span className="text-muted">—</span>
    );
  if (object === 'WorkOrder' && str(v.status) !== 'Draft') {
    const ops = await operations(orgId, id);
    const comps = await components(orgId, id);
    const wh = str(v.componentWarehouse) || str(v.warehouse);
    const compRows = [];
    for (const c of comps) {
      const p = await rawRecord(orgId, 'Product', c.data.product);
      compRows.push({ c, p, have: p ? await onHand(orgId, p.id, wh || undefined) : 0 });
    }
    const wcNames = new Map<string, string>();
    for (const o of ops) if (!wcNames.has(str(o.data.workCenter))) wcNames.set(str(o.data.workCenter), (await rawRecord(orgId, 'WorkCenter', o.data.workCenter))?.name ?? '');
    const subs = await rawRecords(orgId, 'WorkOrder', eqData('parentWorkOrder', id), 50);
    const made = num(v.producedQty);
    const qty = num(v.quantity) || 1;
    const trace = made > 0 ? await upstreamTrace(orgId, { workOrder: id }) : [];
    const when = (iso: unknown) => {
      const l = localOf(iso, tz);
      return l ? `${formatDateIN(l.day)} ${String(Math.floor(l.minute / 60)).padStart(2, '0')}:${String(l.minute % 60).padStart(2, '0')}` : '—';
    };
    return (
      <>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            ['Planned cost', formatINR(num(v.plannedMaterialCost) + num(v.plannedOperationCost)), `${formatINR(num(v.plannedMaterialCost))} material · ${formatINR(num(v.plannedOperationCost))} operations`],
            ['Actual cost so far', formatINR(num(v.materialCost) + num(v.operationCost)), `${formatINR(num(v.materialCost))} material · ${formatINR(num(v.operationCost))} operations`],
            ['Cost per unit made', made > 0 ? formatINR((num(v.materialCost) + num(v.operationCost)) / made) : '—', `Planned ${formatINR((num(v.plannedMaterialCost) + num(v.plannedOperationCost)) / qty)}`],
            ['Made', `${made} of ${qty}`, num(v.rejectedQty) > 0 ? `${num(v.rejectedQty)} rejected` : str(v.componentStatus) ? `Components: ${str(v.componentStatus).toLowerCase()}` : ''],
          ].map(([label, value, hint]) => (
            <div key={label} className="card p-3">
              <div className="text-xs text-muted">{label}</div>
              <div className="text-lg font-semibold tabular-nums">{value}</div>
              {hint && <div className="text-xs text-muted">{hint}</div>}
            </div>
          ))}
        </div>
        {ops.length > 0 && (
          <Panel title="Operations" hint="In sequence; each waits for the one before it to release some quantity">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>#</th>
                  <th className={TH}>Operation</th>
                  <th className={TH}>Work center</th>
                  <th className={TH}>Planned</th>
                  <th className={THR}>Minutes (plan / actual)</th>
                  <th className={THR}>Done</th>
                  <th className={THR}>Cost</th>
                  <th className={TH}>Status</th>
                </tr>
              </thead>
              <tbody>
                {ops.map((o) => (
                  <tr key={o.id} className="border-b border-line/60">
                    <td className={TD}>{num(o.data.sequence)}</td>
                    <td className={TD}>{link('MfgOperation', o.id, o.name)}</td>
                    <td className={TD}>{link('WorkCenter', o.data.workCenter, wcNames.get(str(o.data.workCenter)) ?? '')}</td>
                    <td className={TD}>
                      {when(o.data.plannedStart)} → {when(o.data.plannedEnd)}
                    </td>
                    <td className={TDR}>
                      {num(o.data.plannedMinutes)} / {num(o.data.actualMinutes)}
                    </td>
                    <td className={TDR}>
                      {num(o.data.qtyDone)}
                      {num(o.data.qtyRejected) > 0 && <span className="text-red-700"> (+{num(o.data.qtyRejected)} rej.)</span>}
                    </td>
                    <td className={TDR}>{formatINR((num(o.data.actualMinutes) / 60) * num(o.data.costPerHour))}</td>
                    <td className={TD}>
                      {['Ready', 'In Progress', 'Paused'].includes(str(o.data.status)) ? (
                        <Link className="text-el hover:underline" href={`${appHref}/shopfloor?wc=${str(o.data.workCenter)}&op=${o.id}`}>
                          {str(o.data.status)}
                        </Link>
                      ) : (
                        str(o.data.status)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
        {compRows.length > 0 && (
          <Panel title="Components" hint="Change “Consumed” on a line to use more or less, even after the work order is done; add lines to use something not planned">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Component</th>
                  <th className={THR}>Planned</th>
                  <th className={THR}>Consumed</th>
                  <th className={THR}>In stock</th>
                  <th className={THR}>Cost</th>
                  <th className={TH} />
                </tr>
              </thead>
              <tbody>
                {compRows.map(({ c, p, have }) => {
                  const left = num(c.data.plannedQty) - num(c.data.consumedQty);
                  return (
                    <tr key={c.id} className="border-b border-line/60">
                      <td className={TD}>{link('WorkOrderComponent', c.id, p?.name ?? '')}</td>
                      <td className={TDR}>
                        {num(c.data.plannedQty)} {str(c.data.unit)}
                      </td>
                      <td className={TDR}>{num(c.data.consumedQty)}</td>
                      <td className={`${TDR} ${left > 0 && have < left ? 'text-red-700' : ''}`}>{have}</td>
                      <td className={TDR}>{formatINR(num(c.data.consumedQty) * num(c.data.unitCost))}</td>
                      <td className={TD}>{c.data.isExtra === true && <span className="text-xs text-amber-700">added</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>
        )}
        {subs.length > 0 && (
          <Panel title="Sub-assembly work orders" hint="Made for components of this work order">
            <ul className="divide-y divide-line text-sm">
              {subs.map((s) => (
                <li key={s.id} className="flex justify-between px-5 py-2">
                  {link('WorkOrder', s.id, s.name)}
                  <span className="text-xs text-muted">
                    {num(s.data.quantity)} · {str(s.data.status)}
                    {str(s.data.plannedEnd) && ` · ${formatDateIN(s.data.plannedEnd)}`}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {trace.length > 1 && (
          <Panel title="Traceability" hint="What went into it, lot by lot" action={<Link className="text-sm text-el hover:underline" href={`${appHref}/manufacturing?view=trace&wo=${id}`}>Full trace</Link>}>
            <table className="w-full text-sm">
              <tbody>
                {trace.slice(1, 30).map((n, i) => (
                  <tr key={i} className="border-b border-line/60">
                    <td className={TD} style={{ paddingLeft: `${n.depth}rem` }}>
                      {n.product?.name}
                    </td>
                    <td className={TD}>{n.lot ? link('StockLot', n.lot.id, n.lot.name) : <span className="text-muted">not tracked</span>}</td>
                    <td className={TDR}>{n.qty}</td>
                    <td className={TD}>{n.source ? link(n.source.object, n.source.record.id, n.source.label) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
      </>
    );
  }
  if (object === 'BillOfMaterials') {
    const bom = await rawRecord(orgId, 'BillOfMaterials', id);
    if (!bom) return null;
    const rows = await bomStructure(orgId, bom, num(v.batchQty) || 1);
    const versions = [];
    let prev = isId(v.previousVersion) ? await rawRecord(orgId, 'BillOfMaterials', v.previousVersion) : null;
    for (let i = 0; prev && i < 10; i++) {
      versions.push(prev);
      prev = isId(prev.data.previousVersion) ? await rawRecord(orgId, 'BillOfMaterials', prev.data.previousVersion) : null;
    }
    const later = await rawRecords(orgId, 'BillOfMaterials', eqData('previousVersion', id), 10);
    const made = (await rawRecords(orgId, 'WorkOrder', eqData('bom', id), 500)).sort((a, b) => str(b.data.startedOn || b.data.plannedStart).localeCompare(str(a.data.startedOn || a.data.plannedStart)));
    const when = (x: unknown) => {
      const l = localOf(x, tz);
      return l ? `${formatDateIN(l.day)} ${String(Math.floor(l.minute / 60)).padStart(2, '0')}:${String(l.minute % 60).padStart(2, '0')}` : '';
    };
    return (
      <>
        <section className="card flex flex-wrap gap-x-8 gap-y-1 px-5 py-3 text-sm">
          <span>
            <span className="text-muted">In production from </span>
            {when(v.effectiveFrom) || 'the start'}
          </span>
          <span>
            <span className="text-muted">until </span>
            {when(v.effectiveTo) || (v.isActive === false ? 'not in use' : 'now')}
          </span>
          <span>
            <span className="text-muted">Work orders made with this version: </span>
            {made.length}
          </span>
        </section>
        {made.length > 0 && (
          <Panel title="Made with this version" hint="Work orders on this bill of materials, newest first">
            <ul className="divide-y divide-line text-sm">
              {made.slice(0, 15).map((w) => (
                <li key={w.id} className="flex justify-between px-5 py-2">
                  {link('WorkOrder', w.id, w.name)}
                  <span className="text-xs text-muted">
                    {str(w.data.status)}
                    {str(w.data.startedOn) && ` · started ${formatDateIN(w.data.startedOn)}`}
                    {str(w.data.bomRevision) && ` · revision ${str(w.data.bomRevision)}`}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {rows.length > 0 && (
          <Panel title="Structure" hint={`Every level, for ${num(v.batchQty) || 1} made: sub-assemblies with their own bill of materials are expanded`}>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Component</th>
                  <th className={THR}>Quantity</th>
                  <th className={THR}>Unit cost</th>
                  <th className={THR}>Cost</th>
                  <th className={THR}>In stock</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className={`border-b border-line/60 ${r.depth === 0 ? '' : 'text-muted'}`}>
                    <td className={TD} style={{ paddingLeft: `${1 + r.depth * 1.5}rem` }}>
                      {link('Product', r.product.id, r.product.name)}
                      {r.bom && <span className="ml-1 text-xs">({link('BillOfMaterials', r.bom.id, 'made in-house')})</span>}
                    </td>
                    <td className={TDR}>
                      {r.qty} {str(r.product.data.unit)}
                    </td>
                    <td className={TDR}>{formatINR(r.unitCost)}</td>
                    <td className={TDR}>{formatINR(r.cost)}</td>
                    <td className={`${TDR} ${r.onHand < r.qty ? 'text-red-700' : ''}`}>{r.onHand}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
        {(versions.length > 0 || later.length > 0) && (
          <Panel title="Versions">
            <ul className="divide-y divide-line text-sm">
              {[...later, ...versions].map((b) => (
                <li key={b.id} className="flex justify-between px-5 py-2">
                  {link('BillOfMaterials', b.id, `${b.name} · revision ${str(b.data.revision) || 'A'}`)}
                  <span className="text-xs text-muted">
                    {b.data.isActive === false ? 'not in use' : 'in use'} ·{' '}
                    <Link className="text-el hover:underline" href={`${appHref}/manufacturing?view=compare&bom=${b.id}&bom=${id}`}>
                      compare
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </>
    );
  }
  if (object === 'EngineeringChange') {
    const type = isId(v.ecoType) ? await rawRecord(orgId, 'EcoType', v.ecoType) : null;
    const ms = milestonesOf(type);
    const at = ms.findIndex((m) => m.name === v.milestone);
    const eco = await rawRecord(orgId, 'EngineeringChange', id);
    const rebaseDue = eco ? await needsRebase(orgId, eco) : false;
    const progress = ms.length > 0 && (
      <section className="card p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-semibold">{type?.name} milestones</span>
          <span className={v.approvalStatus === 'Pending' ? 'text-amber-700' : v.approvalStatus === 'Rejected' ? 'text-red-700' : v.approvalStatus === 'Approved' ? 'text-emerald-700' : 'text-muted'}>
            {v.approvalStatus === 'Pending' ? 'Waiting for approval' : v.approvalStatus === 'Approved' ? `Approved${str(record.refNames.approvedBy) ? ` by ${str(record.refNames.approvedBy)}` : ''}` : v.approvalStatus === 'Rejected' ? 'Rejected' : ''}
          </span>
        </div>
        <ol className="flex flex-wrap gap-1 text-xs">
          {ms.map((m, i) => (
            <li key={m.name} className={`rounded-full px-3 py-1 ${i < at || str(v.stage) === 'Released' ? 'bg-emerald-100 text-emerald-800' : i === at ? 'bg-el/15 font-semibold' : 'bg-gray-100 text-muted'}`}>
              {m.name}
              {m.approval && ' ✓'}
            </li>
          ))}
        </ol>
        <p className="mt-2 text-xs text-muted">✓ needs the approver’s approval. Comments, files and follow-ups below are shared with everyone following this change.</p>
      </section>
    );
    const alert = rebaseDue && (
      <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">The production BOM changed since this change started. Rebase to bring those changes into the new version before releasing it.</p>
    );
    if (!isId(v.newBom) || !isId(v.bom))
      return (
        <>
          {progress}
          {alert}
        </>
      );
    const cmp = await compareBoms(orgId, [str(v.bom), str(v.newBom)]);
    const changed = cmp.rows.filter((r) => r.change !== 'same');
    const opsOf = async (rid: unknown) => (isId(rid) ? (await rawRecords(orgId, 'RoutingOperation', eqData('routing', str(rid)), 200)).sort((a, b) => num(a.data.sequence) - num(b.data.sequence)) : []);
    const [oldBom, newBomRec] = await Promise.all([rawRecord(orgId, 'BillOfMaterials', v.bom), rawRecord(orgId, 'BillOfMaterials', v.newBom)]);
    const [oldOps, newOps] = await Promise.all([opsOf(oldBom?.data.routing), opsOf(newBomRec?.data.routing)]);
    const opKey = (o: { name: string; data: Record<string, unknown> }) => `${num(o.data.sequence)} ${o.name}`;
    const opText = (o: { data: Record<string, unknown> }) => `${num(o.data.minutesPerUnit)} min/unit${num(o.data.fixedMinutes) ? ` + ${num(o.data.fixedMinutes)} min` : ''}`;
    const opRows = [...new Set([...oldOps.map(opKey), ...newOps.map(opKey)])].map((k) => {
      const a = oldOps.find((o) => opKey(o) === k);
      const b = newOps.find((o) => opKey(o) === k);
      const same = a && b && opText(a) === opText(b) && a.data.workCenter === b.data.workCenter && str(a.data.instructions) === str(b.data.instructions) && str(a.data.steps) === str(b.data.steps) && str(a.data.worksheetUrl) === str(b.data.worksheetUrl);
      return { k, a, b, change: !a ? 'added' : !b ? 'removed' : same ? 'same' : 'changed' };
    }).filter((r) => r.change !== 'same');
    return (
      <>
      {progress}
      {alert}
      {opRows.length > 0 && (
        <Panel title="Operation changes" hint="Routing of the new version against production" action={isId(newBomRec?.data.routing) ? <Link className="text-sm text-el hover:underline" href={`${appHref}/Routing/${str(newBomRec?.data.routing)}`}>Edit the new routing</Link> : undefined}>
          <table className="w-full text-sm">
            <tbody>
              {opRows.map((r) => (
                <tr key={r.k} className="border-b border-line/60">
                  <td className={TD}>{r.k}</td>
                  <td className={TD}>{r.a ? opText(r.a) : '—'}</td>
                  <td className={TD}>{r.b ? opText(r.b) : '—'}</td>
                  <td className={TD}>{r.change}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
      <Panel title="What this change does to the bill of materials" hint={`${cmp.boms[0]?.name} → ${cmp.boms[1]?.name}: per unit made`} action={<Link className="text-sm text-el hover:underline" href={`${appHref}/BillOfMaterials/${str(v.newBom)}`}>Edit the new version</Link>}>
        {changed.length ? (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Component</th>
                <th className={THR}>Before</th>
                <th className={THR}>After</th>
                <th className={TH}>Change</th>
              </tr>
            </thead>
            <tbody>
              {changed.map((r) => (
                <tr key={r.product.id} className="border-b border-line/60">
                  <td className={TD}>{r.product.name}</td>
                  <td className={TDR}>{r.qty[0] ?? '—'}</td>
                  <td className={TDR}>{r.qty[1] ?? '—'}</td>
                  <td className={TD}>{r.change}</td>
                </tr>
              ))}
              <tr className="font-medium">
                <td className={TD}>Cost per unit</td>
                <td className={TDR}>{formatINR(cmp.totals[0] ?? 0)}</td>
                <td className={TDR}>{formatINR(cmp.totals[1] ?? 0)}</td>
                <td />
              </tr>
            </tbody>
          </table>
        ) : (
          <p className="px-5 py-4 text-sm text-muted">No component changes yet: edit the new version’s components.</p>
        )}
      </Panel>
      </>
    );
  }
  if (object === 'QualityCheck') {
    const qs = parseWorksheet(v.worksheet);
    const photo = v.testType === 'Take a Picture' ? await hasPhoto(orgId, id) : null;
    if (!qs.length && photo === null) return null;
    const fields: FormField[] = qs.map((q) =>
      q.kind === 'yes/no'
        ? { name: q.key, label: q.text, type: 'select', options: [{ value: '', label: 'Choose…' }, { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] }
        : { name: q.key, label: `${q.text}${q.min !== undefined ? ` (${q.min}–${q.max ?? '…'})` : ''}`, type: q.kind === 'number' ? 'text' : 'textarea', required: q.kind === 'number' },
    );
    return (
      <Panel title={qs.length ? 'Worksheet' : 'Photo'} hint={qs.length ? 'Answer every question; a “No” or a value out of range fails the check' : 'Attach a photo under Files before passing the check'} action={qs.length && record.access.edit ? <MiniForm primary action={fillWorksheet.bind(null, appHref, id)} fields={fields} label={str(v.worksheetAnswers) ? 'Fill in again' : 'Fill in worksheet'} submit="Save answers" busy="Saving…" /> : undefined}>
        {qs.length > 0 ? (
          <ul className="divide-y divide-line text-sm">
            {(str(v.worksheetAnswers) ? str(v.worksheetAnswers).split('\n') : qs.map((q) => `${q.text}: —`)).map((l, i) => (
              <li key={i} className="px-5 py-2">
                {l}
              </li>
            ))}
          </ul>
        ) : (
          <p className={`px-5 py-3 text-sm ${photo ? 'text-emerald-700' : 'text-amber-700'}`}>{photo ? 'Photo attached.' : 'No photo attached yet.'}</p>
        )}
      </Panel>
    );
  }
  if (object === 'WorkCenter') {
    const today = isoDay();
    const [load] = (await workCenterLoad(orgId, tz, today, 14)).filter((l) => l.wc.id === id);
    const [o] = (await oee(orgId, tz, addDays(today, -30), today)).filter((r) => r.wc.id === id);
    return (
      <>
        {o && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[
              ['OEE (30 days)', o.logged ? `${Math.round(o.oee * 100)}%` : '—'],
              ['Availability', o.logged ? `${Math.round(o.availability * 100)}%` : '—'],
              ['Performance', o.productive ? `${Math.round(o.performance * 100)}%` : '—'],
              ['Quality', o.good + o.rejected ? `${Math.round(o.quality * 100)}%` : '—'],
              ['Utilisation', `${Math.round(o.utilisation * 100)}%`],
            ].map(([label, value]) => (
              <div key={label} className="card p-3">
                <div className="text-xs text-muted">{label}</div>
                <div className="text-lg font-semibold tabular-nums">{value}</div>
              </div>
            ))}
          </div>
        )}
        {load && (
          <Panel title="Load, next 14 days" hint="Planned minutes of its capacity" action={<Link className="text-sm text-el hover:underline" href={`${appHref}/manufacturing?view=planning`}>Planning</Link>}>
            <div className="grid grid-cols-7 gap-1 p-3 text-xs md:grid-cols-14">
              {load.days.map((d) => {
                const p = d.cap > 0 ? Math.round((d.used / d.cap) * 100) : 0;
                return (
                  <div key={d.day} className={`rounded p-1.5 text-center ${d.cap === 0 ? 'bg-gray-50 text-gray-400' : p > 100 ? 'bg-red-100' : p > 85 ? 'bg-amber-100' : p > 0 ? 'bg-emerald-50' : 'bg-white ring-1 ring-line'}`}>
                    <div className="text-muted">
                      {d.day.slice(8)}/{d.day.slice(5, 7)}
                    </div>
                    <div className="font-medium tabular-nums">{d.cap ? `${p}%` : 'off'}</div>
                  </div>
                );
              })}
            </div>
          </Panel>
        )}
      </>
    );
  }
  return null;
}
