import { ViewSwitch } from '@/components/shell/view-switch';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import { AlertTriangle, FileText, ScanLine } from 'lucide-react';
import { sql } from 'drizzle-orm';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { isId, isoDay, num, rawRecord, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { formatDateIN } from '@/lib/india';
import { addDays, eqData, onHand } from '@/lib/inventory/stock';
import { SCRAP_REASONS } from '@/lib/metadata/inventory-objects';
import { LOG_TYPES } from '@/lib/metadata/manufacturing-objects';
import { breakdown, fillWorksheet, operationAction, recordOperation, saveSteps, shopCheck, shopQualityAlert, shopScrap, suggestFromShop } from '@/lib/manufacturing/actions';
import { parseWorksheet } from '@/lib/manufacturing/quality';
import type { FormField } from '@/components/manufacturing/mfg-controls';
import { components } from '@/lib/manufacturing/engine';
import { localOf } from '@/lib/manufacturing/schedule';
import { BigButton, MiniForm, StepList, Timer } from '@/components/manufacturing/mfg-controls';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Shop Floor' };

export default function ShopFloorPage(props: PageProps<'/app/[app]/shopfloor'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <ShopFloor {...props} />
    </Suspense>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const ORDER: Record<string, number> = { 'In Progress': 0, Paused: 1, Ready: 2, Waiting: 3 };
const QUEUE = Object.keys(ORDER);

/** Finds the operation a scanned code points to: a work order, an operation, a lot made by a work order, or a product being made. */
async function scan(orgId: string, code: string, wc: string): Promise<RawRecord | null> {
  const c = code.trim().toLowerCase();
  if (!c) return null;
  const byName = async (object: string) => rawRecords(orgId, object, sql`lower(${records.name}) = ${c}`, 5);
  const openOp = async (woId: string) => {
    const ops = (await rawRecords(orgId, 'MfgOperation', eqData('workOrder', woId), 100)).filter((o) => QUEUE.includes(str(o.data.status)));
    return ops.find((o) => o.data.workCenter === wc) ?? ops.sort((a, b) => (ORDER[str(a.data.status)] ?? 9) - (ORDER[str(b.data.status)] ?? 9))[0] ?? null;
  };
  for (const wo of await byName('WorkOrder')) {
    const op = await openOp(wo.id);
    if (op) return op;
  }
  for (const lot of await byName('StockLot')) {
    const made = (await rawRecords(orgId, 'StockMove', eqData('lot', lot.id), 100)).find((m) => isId(m.data.workOrder));
    if (made) {
      const op = await openOp(str(made.data.workOrder));
      if (op) return op;
    }
  }
  const products = [...(await rawRecords(orgId, 'Product', sql`lower(${records.data}->>'barcode') = ${c} or lower(${records.data}->>'sku') = ${c}`, 5))];
  for (const p of products) {
    for (const wo of (await rawRecords(orgId, 'WorkOrder', eqData('product', p.id), 200)).filter((w) => ['Confirmed', 'In Progress'].includes(str(w.data.status)))) {
      const op = await openOp(wo.id);
      if (op) return op;
    }
  }
  return null;
}

async function ShopFloor({ params, searchParams }: PageProps<'/app/[app]/shopfloor'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'MfgOperation').read) notFound();
  const orgId = cu.org.id;
  const tz = cu.org.timezone || 'Asia/Kolkata';
  const appHref = `/app/${app}`;
  const self = `${appHref}/shopfloor`;
  const canWork = objectAccess(cu, 'MfgOperation').edit;
  const centers = (await rawRecords(orgId, 'WorkCenter', undefined, 500)).filter((w) => w.data.isActive !== false).sort((a, b) => a.name.localeCompare(b.name));
  const wcId = isId(one(sp.wc)) ? one(sp.wc) : '';
  const code = one(sp.q);
  if (code) {
    const op = await scan(orgId, code, wcId);
    if (op) redirect(`${self}?wc=${str(op.data.workCenter)}&op=${op.id}`);
  }
  const allOps = (await rawRecords(orgId, 'MfgOperation', undefined, 20000)).filter((o) => QUEUE.includes(str(o.data.status)));
  const scanForm = (
    <form action={self} className="flex items-end gap-2 phone:w-full">
      {wcId && <input type="hidden" name="wc" value={wcId} />}
      <label className="text-sm">
        <span className="block text-xs text-muted">Scan a work order, lot / serial no. or product barcode</span>
        <input name="q" defaultValue={code} className="field-input desk:w-80" autoFocus={!one(sp.op)} placeholder="Scan or type…" />
      </label>
      <button className="btn-secondary">
        <ScanLine className="h-4 w-4" /> Find
      </button>
    </form>
  );

  if (!wcId) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2">
            <div>
              <h1 className="text-2xl font-semibold">Shop Floor</h1>
              <p className="text-sm text-muted">Choose the work center this tablet is at</p>
            </div>
            <ViewSwitch />
          </div>
          {scanForm}
        </div>
        {code && <p className="text-sm text-red-700">Nothing open found for “{code}”.</p>}
        {!centers.length && <p className="card p-5 text-sm text-muted">No work centers yet. Add them under Work Centers, then routings that use them.</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {centers.map((w) => {
            const mine = allOps.filter((o) => o.data.workCenter === w.id);
            const running = mine.filter((o) => o.data.status === 'In Progress').length;
            const ready = mine.filter((o) => o.data.status === 'Ready').length;
            return (
              <Link key={w.id} href={`${self}?wc=${w.id}`} className={`card block p-5 hover:ring-1 hover:ring-el ${w.data.isBlocked === true ? 'ring-1 ring-red-300' : ''}`}>
                <div className="flex items-center justify-between">
                  <span className="text-lg font-semibold">{w.name}</span>
                  <span className="text-xs text-muted">{str(w.data.centerType)}</span>
                </div>
                {w.data.isBlocked === true ? (
                  <p className="mt-2 text-sm text-red-700">Blocked: {str(w.data.blockedReason) || 'breakdown'}</p>
                ) : (
                  <p className="mt-2 text-sm text-muted">
                    {running} running · {ready} ready · {mine.length - running - ready} waiting or paused
                  </p>
                )}
              </Link>
            );
          })}
        </div>
      </div>
    );
  }

  const wc = centers.find((c) => c.id === wcId) ?? (await rawRecord(orgId, 'WorkCenter', wcId));
  if (!wc) notFound();
  const queue = allOps
    .filter((o) => o.data.workCenter === wcId)
    .sort((a, b) => (ORDER[str(a.data.status)] ?? 9) - (ORDER[str(b.data.status)] ?? 9) || str(a.data.plannedStart).localeCompare(str(b.data.plannedStart)) || a.name.localeCompare(b.name));
  const opId = isId(one(sp.op)) ? one(sp.op) : (queue[0]?.id ?? '');
  const op = opId ? await rawRecord(orgId, 'MfgOperation', opId) : null;
  const wo = op ? await rawRecord(orgId, 'WorkOrder', op.data.workOrder) : null;
  const product = wo ? await rawRecord(orgId, 'Product', wo.data.product) : null;
  const woName = new Map<string, string>();
  for (const o of queue) if (!woName.has(str(o.data.workOrder))) woName.set(str(o.data.workOrder), (await rawRecord(orgId, 'WorkOrder', o.data.workOrder))?.name ?? '');

  let panel: React.ReactNode = <p className="card p-5 text-sm text-muted">Nothing in the queue at {wc.name}.</p>;
  if (op && wo && product) {
    const logs = await rawRecords(orgId, 'WorkLog', eqData('operation', op.id), 2000);
    const open = logs.find((l) => !str(l.data.endedAt));
    const closedMinutes = logs.filter((l) => str(l.data.endedAt)).reduce((s, l) => s + num(l.data.minutes), 0);
    const steps = str(op.data.steps)
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const checks = (await rawRecords(orgId, 'QualityCheck', eqData('operation', op.id), 50)).filter((q) => q.data.result === 'Pending');
    const ecos = (await rawRecords(orgId, 'EngineeringChange', eqData('product', str(wo.data.product)), 50)).filter((e) => e.data.stage === 'Released' && str(e.data.releasedOn) >= addDays(isoDay(), -30));
    const bom = await rawRecord(orgId, 'BillOfMaterials', wo.data.bom);
    const newer = bom ? (await rawRecords(orgId, 'BillOfMaterials', eqData('previousVersion', bom.id), 5)).find((b) => b.data.isActive !== false) : null;
    const comps = await components(orgId, wo.id);
    const mine = comps.some((c) => num(c.data.operationSeq) > 0) ? comps.filter((c) => !num(c.data.operationSeq) || num(c.data.operationSeq) === num(op.data.sequence)) : comps;
    const wh = str(wo.data.componentWarehouse) || str(wo.data.warehouse);
    const compRows = [];
    for (const c of mine) {
      const p = await rawRecord(orgId, 'Product', c.data.product);
      compRows.push({ c, p, have: p ? await onHand(orgId, p.id, wh || undefined) : 0 });
    }
    const status = str(op.data.status);
    const running = status === 'In Progress';
    const startAt = localOf(op.data.plannedStart, tz);
    const worksheet = str(op.data.worksheetUrl);
    const left = Math.max(0, num(op.data.qtyToDo) - num(op.data.qtyDone));
    // Lots or serial numbers of tracked components, scanned when recording.
    const lotFields: FormField[] = [];
    for (const c of comps) {
      const p = await rawRecord(orgId, 'Product', c.data.product);
      const tracking = str(p?.data.tracking);
      if (tracking !== 'Lot' && tracking !== 'Serial Number') continue;
      const cur = isId(c.data.lot) ? await rawRecord(orgId, 'StockLot', c.data.lot) : null;
      lotFields.push({ name: `lots.${c.id}`, label: `${p?.name ?? 'Component'}: ${tracking === 'Lot' ? 'lot' : 'serial'} used`, placeholder: cur?.name ?? 'Scan or type', hint: cur ? `Now ${cur.name}` : undefined });
    }
    const scrapOptions = [product, ...compRows.map((r) => r.p)].filter((p): p is RawRecord => Boolean(p)).map((p) => ({ value: p.id, label: p.name }));
    panel = (
      <div className="space-y-4">
        <section className="card p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-xs text-muted">
                <Link className="text-el hover:underline" href={`${appHref}/WorkOrder/${wo.id}`}>
                  {wo.name}
                </Link>{' '}
                · operation {num(op.data.sequence)} · {status}
              </div>
              <h2 className="text-2xl font-semibold">{op.name}</h2>
              <p className="text-sm">
                {product.name} · <b>{num(op.data.qtyDone)}</b> of {num(op.data.qtyToDo)} {str(product.data.unit)} done
                {num(op.data.qtyRejected) > 0 && <span className="text-red-700"> · {num(op.data.qtyRejected)} rejected</span>}
              </p>
              <p className="text-xs text-muted">
                Planned {num(op.data.plannedMinutes)} min{startAt ? ` from ${formatDateIN(startAt.day)}` : ''}
                {str(wo.data.lotNumber) && ` · lot ${str(wo.data.lotNumber)}`}
              </p>
            </div>
            <div className="text-right">
              <Timer since={running && open ? str(open.data.startedAt) : null} baseMinutes={closedMinutes} />
              <div className="text-xs text-muted">{running ? `Running · ${str(open?.data.logType) || 'Productive'}` : open ? `Stopped: ${str(open.data.logType)}` : 'Time on this operation'}</div>
            </div>
          </div>
          {canWork && (
            <div className="mt-4 flex flex-wrap gap-2">
              {!running && status !== 'Waiting' && <BigButton tone="primary" action={operationAction.bind(null, appHref, op.id, 'start', '')} label={str(op.data.startedAt) ? 'Resume' : 'Start'} busy="Starting…" />}
              {status === 'Waiting' && <BigButton action={operationAction.bind(null, appHref, op.id, 'start', '')} label="Start (waiting for previous)" busy="Starting…" />}
              {running && (
                <MiniForm
                  big
                  action={operationAction.bind(null, appHref, op.id, 'pause')}
                  fields={[{ name: 'reason', label: 'Why are you stopping?', type: 'select', options: LOG_TYPES.filter((t) => t !== 'Setup').map((t) => ({ value: t === 'Productive' ? '' : t, label: t === 'Productive' ? 'Break / end of shift' : t })) }]}
                  label="Pause"
                  submit="Pause"
                  busy="Pausing…"
                />
              )}
              {['In Progress', 'Paused', 'Ready'].includes(status) && (
                <MiniForm
                  big
                  primary={running}
                  keyed
                  action={recordOperation.bind(null, appHref, op.id)}
                  fields={[
                    { name: 'qty', label: `Good quantity done (${str(product.data.unit)})`, type: 'number', defaultValue: String(left), required: true },
                    { name: 'rejected', label: 'Rejected', type: 'number', defaultValue: '0' },
                    ...lotFields,
                  ]}
                  label="Record quantity"
                  submit="Record"
                  busy="Recording…"
                  title="The next operation can start on what you record; on the last operation the goods are put into stock"
                />
              )}
              {['In Progress', 'Paused', 'Ready'].includes(status) && <BigButton action={operationAction.bind(null, appHref, op.id, 'finish', '')} label="Finish" busy="Finishing…" />}
            </div>
          )}
        </section>

        {(wc.data.isBlocked === true || checks.length > 0 || ecos.length > 0 || newer || ['Not Available', 'Partly Available'].includes(str(wo.data.componentStatus))) && (
          <section className="card space-y-2 border-amber-300 bg-amber-50 p-4 text-sm">
            <h3 className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4" /> Alerts
            </h3>
            {wc.data.isBlocked === true && <p className="text-red-700">{wc.name} is blocked: {str(wc.data.blockedReason)}</p>}
            {['Not Available', 'Partly Available'].includes(str(wo.data.componentStatus)) && <p>Components are {str(wo.data.componentStatus).toLowerCase()} for this work order.</p>}
            {ecos.map((e) => (
              <p key={e.id}>
                Change released {formatDateIN(e.data.releasedOn)}:{' '}
                <Link className="text-el hover:underline" href={`${appHref}/EngineeringChange/${e.id}`}>
                  {e.name}
                </Link>
                {str(e.data.toRevision) && ` (revision ${str(e.data.toRevision)})`}
              </p>
            ))}
            {newer && <p>This work order uses revision {str(bom?.data.revision)}; a newer version ({str(newer.data.revision)}) is now in use.</p>}
            {checks.map((q) => {
              const measure = q.data.normMin !== undefined || q.data.normMax !== undefined;
              const qs = q.data.testType === 'Worksheet' ? parseWorksheet(q.data.worksheet) : [];
              const sheet: FormField[] = qs.map((x) => (x.kind === 'yes/no' ? { name: x.key, label: x.text, type: 'select', options: [{ value: '', label: 'Choose…' }, { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] } : { name: x.key, label: `${x.text}${x.min !== undefined ? ` (${x.min}–${x.max ?? '…'})` : ''}`, type: x.kind === 'number' ? 'text' : 'textarea', required: x.kind === 'number' }));
              return (
                <div key={q.id} className="flex flex-wrap items-center gap-2 rounded border border-amber-200 bg-white p-2">
                  <span className="mr-auto">
                    Quality check{' '}
                    <Link className="text-el hover:underline" href={`${appHref}/QualityCheck/${q.id}`}>
                      {q.name}
                    </Link>
                    {str(q.data.measurements) && <span className="block text-xs text-muted">{str(q.data.measurements)}</span>}
                    {measure && (
                      <span className="block text-xs text-muted">
                        Between {str(q.data.normMin) || '—'} and {str(q.data.normMax) || '—'} {str(q.data.measureUnit)}
                      </span>
                    )}
                  </span>
                  {q.data.testType === 'Take a Picture' && (
                    <Link className="btn-secondary min-h-14 px-5 text-base" href={`${appHref}/QualityCheck/${q.id}`}>
                      Take photo
                    </Link>
                  )}
                  {sheet.length > 0 ? (
                    <MiniForm big primary action={fillWorksheet.bind(null, appHref, q.id)} fields={sheet} label="Fill in worksheet" submit="Save answers" busy="Saving…" />
                  ) : measure ? (
                    <MiniForm action={shopCheck.bind(null, appHref, q.id)} fields={[{ name: 'measured', label: `Measured (${str(q.data.measureUnit) || 'value'})`, type: 'number', required: true }]} label="Enter measurement" submit="Save" busy="Saving…" />
                  ) : (
                    <>
                      <BigButton action={shopCheck.bind(null, appHref, q.id, { result: 'Pass' })} label="Pass" busy="Saving…" />
                      <BigButton tone="danger" action={shopCheck.bind(null, appHref, q.id, { result: 'Fail' })} label="Fail" busy="Saving…" />
                    </>
                  )}
                </div>
              );
            })}
          </section>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          {steps.length > 0 && (
            <section className="card p-5">
              <h3 className="mb-2 font-semibold">
                Steps <span className="text-sm font-normal text-muted">({Math.min(num(op.data.stepsDone), steps.length)} of {steps.length})</span>
              </h3>
              <StepList steps={steps} done={num(op.data.stepsDone)} action={saveSteps.bind(null, appHref, op.id)} editable={canWork} />
            </section>
          )}
          {(str(op.data.instructions) || worksheet) && (
            <section className="card p-5">
              <h3 className="mb-2 font-semibold">Worksheet</h3>
              {str(op.data.instructions) && <p className="whitespace-pre-wrap text-sm">{str(op.data.instructions)}</p>}
              {worksheet && /^https?:\/\//.test(worksheet) && (
                <>
                  <a className="mt-2 inline-flex items-center gap-1 text-sm text-el hover:underline" href={worksheet} target="_blank" rel="noreferrer">
                    <FileText className="h-4 w-4" /> Open worksheet
                  </a>
                  <iframe src={worksheet} title="Worksheet" className="mt-2 h-96 w-full rounded border border-line" sandbox="allow-same-origin allow-scripts allow-popups" />
                </>
              )}
            </section>
          )}
          <section className="card overflow-hidden">
            <h3 className="border-b border-line px-5 py-3 font-semibold">Components for this operation</h3>
            {compRows.length ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-xs text-muted">
                    <th className="px-4 py-2 text-left font-medium">Component</th>
                    <th className="px-4 py-2 text-right font-medium">To use</th>
                    <th className="px-4 py-2 text-right font-medium">Used</th>
                    <th className="px-4 py-2 text-right font-medium">In stock</th>
                  </tr>
                </thead>
                <tbody>
                  {compRows.map(({ c, p, have }) => (
                    <tr key={c.id} className="border-b border-line/60">
                      <td className="px-4 py-1.5">{p?.name}</td>
                      <td className="px-4 py-1.5 text-right tabular-nums">
                        {num(c.data.plannedQty)} {str(c.data.unit)}
                      </td>
                      <td className="px-4 py-1.5 text-right tabular-nums">{num(c.data.consumedQty)}</td>
                      <td className={`px-4 py-1.5 text-right tabular-nums ${have < num(c.data.plannedQty) - num(c.data.consumedQty) ? 'text-red-700' : ''}`}>{have}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="px-5 py-4 text-sm text-muted">No components at this operation.</p>
            )}
          </section>
          <section className="card p-5">
            <h3 className="mb-2 font-semibold">Something wrong?</h3>
            <div className="flex flex-wrap gap-2">
              <MiniForm
                keyed
                action={shopScrap.bind(null, appHref, op.id)}
                fields={[
                  { name: 'product', label: 'What', type: 'select', options: scrapOptions },
                  { name: 'qty', label: 'Quantity', type: 'number', required: true },
                  { name: 'reason', label: 'Reason', type: 'select', options: SCRAP_REASONS.map((r) => ({ value: r, label: r })), defaultValue: 'Production Loss' },
                ]}
                label="Scrap"
                submit="Scrap"
                busy="Scrapping…"
              />
              <MiniForm
                action={shopQualityAlert.bind(null, appHref, op.id)}
                fields={[
                  { name: 'title', label: 'Problem', required: true, placeholder: 'e.g. Burrs on the edge' },
                  { name: 'severity', label: 'Severity', type: 'select', options: ['Major', 'Minor', 'Critical'].map((v) => ({ value: v, label: v })) },
                  { name: 'description', label: 'Details', type: 'textarea' },
                ]}
                label="Quality alert"
                submit="Raise alert"
                busy="Raising…"
              />
                <MiniForm
                action={suggestFromShop.bind(null, appHref, op.id)}
                fields={[
                  { name: 'kind', label: 'About', type: 'select', options: [{ value: 'product', label: 'The product or its components' }, { value: 'worksheet', label: 'The worksheet or instructions' }] },
                  { name: 'title', label: 'What should change?', required: true },
                  { name: 'description', label: 'Details (add photos or PDFs on the change afterwards)', type: 'textarea' },
                ]}
                label="Suggest a change"
                submit="Send to engineering"
                busy="Sending…"
              />
              <MiniForm danger action={breakdown.bind(null, appHref, wc.id, op.id)} fields={[{ name: 'description', label: 'What happened to the machine?', type: 'textarea', required: true }]} label="Report breakdown" submit="Call maintenance" busy="Calling…" />
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs text-muted">
            <Link className="text-el hover:underline" href={self}>
              Shop Floor
            </Link>{' '}
            ›
          </div>
          <h1 className="text-2xl font-semibold">{wc.name}</h1>
          {wc.data.isBlocked === true && <p className="text-sm text-red-700">Blocked: {str(wc.data.blockedReason)}</p>}
        </div>
        {scanForm}
      </div>
      {code && <p className="text-sm text-red-700">Nothing open found for “{code}”.</p>}
      <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
        <aside className="card h-fit overflow-hidden">
          <h2 className="border-b border-line px-4 py-3 font-semibold">Queue</h2>
          {queue.length ? (
            <ul className="divide-y divide-line">
              {queue.map((o) => (
                <li key={o.id}>
                  <Link href={`${self}?wc=${wcId}&op=${o.id}`} className={`block px-4 py-2.5 text-sm ${o.id === op?.id ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
                    <div className="font-medium">{woName.get(str(o.data.workOrder))}</div>
                    <div className="text-xs text-muted">
                      {o.name} · {str(o.data.status)} · {num(o.data.qtyDone)}/{num(o.data.qtyToDo)}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-3 text-sm text-muted">Empty</p>
          )}
        </aside>
        {panel}
      </div>
    </div>
  );
}
