import { ViewSwitch } from '@/components/shell/view-switch';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { CalendarClock } from 'lucide-react';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { isId, isoDay, num, rawRecord, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import { addDays, daysBetween } from '@/lib/inventory/stock';
import { reschedule, runMrpScheduler } from '@/lib/manufacturing/actions';
import { OPEN_WO } from '@/lib/manufacturing/engine';
import { compareBoms, costAnalysis, maintenanceCalendar, maintenanceStats, mfgTodo, oee, upstreamTrace, workCenterLoad } from '@/lib/manufacturing/reports';
import { isWorkingDay, localOf } from '@/lib/manufacturing/schedule';
import { versionHistory } from '@/lib/manufacturing/plm';
import { qualityStats } from '@/lib/manufacturing/quality';
import { inboundPath } from '@/lib/finance/capture/inbound';
import { siteOrigin } from '@/lib/crm/share-link';
import { ActionButton } from '@/components/sales/sales-buttons';
import { Gantt, type GanttRow } from '@/components/manufacturing/mfg-controls';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Manufacturing' };

const VIEWS = [
  ['overview', 'To do'],
  ['planning', 'Planning'],
  ['load', 'Work center load'],
  ['costs', 'Cost analysis'],
  ['oee', 'OEE'],
  ['maintenance', 'Maintenance'],
  ['compare', 'BOM comparison'],
  ['plm', 'Versions & changes'],
  ['quality', 'Quality'],
  ['trace', 'Traceability'],
] as const;
type View = (typeof VIEWS)[number][0];

export default function ManufacturingPage(props: PageProps<'/app/[app]/manufacturing'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Manufacturing {...props} />
    </Suspense>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const many = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
const day = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
const TH = 'px-4 py-2 text-left text-xs font-medium text-muted';
const THR = 'px-4 py-2 text-right text-xs font-medium text-muted';
const TD = 'px-4 py-1.5';
const TDR = 'px-4 py-1.5 text-right tabular-nums';

function Section({ title, hint, children, action }: { title: string; hint?: string; children: React.ReactNode; action?: React.ReactNode }) {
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
function Tile({ label, value, hint, href, warn }: { label: string; value: string | number; hint?: string; href?: string; warn?: boolean }) {
  const body = (
    <>
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${warn ? 'text-red-700' : ''}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </>
  );
  return href ? (
    <Link href={href} className="card block p-4 hover:ring-1 hover:ring-el">
      {body}
    </Link>
  ) : (
    <div className="card p-4">{body}</div>
  );
}
const Empty = ({ text }: { text: string }) => <p className="px-5 py-4 text-sm text-muted">{text}</p>;

async function Manufacturing({ params, searchParams }: PageProps<'/app/[app]/manufacturing'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'WorkOrder').read) notFound();
  const orgId = cu.org.id;
  const tz = cu.org.timezone || 'Asia/Kolkata';
  const appHref = `/app/${app}`;
  const view: View = (VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'overview') as View;
  const today = isoDay();
  const canPlan = objectAccess(cu, 'WorkOrder').edit;
  const names = new Map<string, string>();
  const nameOf = async (object: string, id: unknown) => {
    if (!isId(id)) return '';
    if (!names.has(id)) names.set(id, (await rawRecord(orgId, object, id))?.name ?? '');
    return names.get(id)!;
  };
  const link = (object: string, id: unknown, label: string) =>
    isId(id) ? (
      <Link className="text-el hover:underline" href={`${appHref}/${object}/${id}`}>
        {label || '—'}
      </Link>
    ) : (
      <span className="text-muted">{label || '—'}</span>
    );

  const tabs = (
    <nav className="flex flex-wrap gap-1 border-b border-line" aria-label="Manufacturing views">
      {VIEWS.map(([k, label]) => (
        <Link
          key={k}
          href={`${appHref}/manufacturing?view=${k}`}
          aria-current={view === k ? 'page' : undefined}
          className={`-mb-px border-b-2 px-3 py-2 text-sm ${view === k ? 'border-el font-medium text-el' : 'border-transparent text-muted hover:text-gray-900'}`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
  const head = (text: string, action?: React.ReactNode) => (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2">
        <div>
          <h1 className="text-2xl font-semibold">Manufacturing</h1>
          <p className="text-sm text-muted">{text}</p>
        </div>
        <ViewSwitch />
      </div>
      {action}
    </div>
  );
  const range = (defDays: number) => {
    const to = day(one(sp.to)) || today;
    const from = day(one(sp.from)) || addDays(to, -defDays);
    return { from, to };
  };
  const rangeForm = (from: string, to: string, extra?: React.ReactNode) => (
    <form className="flex flex-wrap items-end gap-2" action={`${appHref}/manufacturing`}>
      <input type="hidden" name="view" value={view} />
      <label className="text-sm">
        <span className="block text-xs text-muted">From</span>
        <input type="date" name="from" defaultValue={from} className="field-input" />
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">To</span>
        <input type="date" name="to" defaultValue={to} className="field-input" />
      </label>
      {extra}
      <button className="btn-secondary">Show</button>
    </form>
  );
  const schedulerButton = canPlan ? <ActionButton primary action={runMrpScheduler.bind(null, appHref)} label="Run scheduler" busy="Scheduling…" title="Plan every open work order again from today, most urgent and earliest due first, against each work center's capacity" icon={<CalendarClock className="h-4 w-4" />} /> : null;

  /* ---------------------------------------------------------------- */
  if (view === 'overview') {
    const t = await mfgTodo(orgId, today);
    const list = async (rows: RawRecord[], object: string, extra: (r: RawRecord) => Promise<string> | string) => {
      if (!rows.length) return <Empty text="Nothing here." />;
      const items = [];
      for (const r of rows.slice(0, 15)) items.push({ r, extra: await extra(r) });
      return (
        <ul className="divide-y divide-line text-sm">
          {items.map(({ r, extra }) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-2">
              {link(object, r.id, r.name)}
              <span className="text-xs text-muted">{extra}</span>
            </li>
          ))}
          {rows.length > 15 && <li className="px-5 py-2 text-xs text-muted">and {rows.length - 15} more</li>}
        </ul>
      );
    };
    const woExtra = async (w: RawRecord) => `${await nameOf('Product', w.data.product)} × ${num(w.data.quantity)}${str(w.data.plannedEnd) ? ` · due ${formatDateIN(w.data.plannedEnd)}` : ''}`;
    const opExtra = async (o: RawRecord) => `${await nameOf('WorkCenter', o.data.workCenter)} · ${await nameOf('WorkOrder', o.data.workOrder)}`;
    return (
      <div className="space-y-4">
        {head('What needs doing on the shop floor today', schedulerButton)}
        {tabs}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-6">
          <Tile label="Ready to start" value={t.ready.length} hint="Confirmed, components in stock" />
          <Tile label="Waiting for components" value={t.waiting.length} warn={t.waiting.length > 0} />
          <Tile label="Running late" value={t.late.length} warn={t.late.length > 0} />
          <Tile label="Operations running" value={t.running.length} hint={`${t.paused.length} paused`} href={`${appHref}/shopfloor`} />
          <Tile label="Quality checks to do" value={t.checks.length} warn={t.checks.length > 0} />
          <Tile label="Work centers blocked" value={t.blocked.length} warn={t.blocked.length > 0} />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Section title="Work orders to confirm" hint="Draft">
            {await list(t.drafts, 'WorkOrder', woExtra)}
          </Section>
          <Section title="Ready to start" hint="Confirmed with every component in stock">
            {await list(t.ready, 'WorkOrder', woExtra)}
          </Section>
          <Section title="Waiting for components" hint="Not or partly available: buy, transfer or make the rest">
            {await list(t.waiting, 'WorkOrder', async (w) => `${await woExtra(w)} · ${str(w.data.componentStatus).toLowerCase()}`)}
          </Section>
          <Section title="Running late" hint="Planned to finish before today">
            {await list(t.late, 'WorkOrder', woExtra)}
          </Section>
          <Section title="Operations in progress and paused">{await list([...t.running, ...t.paused], 'MfgOperation', async (o) => `${str(o.data.status)} · ${await opExtra(o)}`)}</Section>
          <Section title="Next in the queue" hint="Ready operations, by work center">
            {await list(t.queued, 'MfgOperation', opExtra)}
          </Section>
          <Section title="Quality checks to do">{await list(t.checks, 'QualityCheck', async (q) => `${await nameOf('Product', q.data.product)} · ${await nameOf('WorkOrder', q.data.workOrder)}`)}</Section>
          <Section title="Maintenance" hint="Open breakdowns and preventive work">
            {await list([...t.breakdowns, ...t.preventive], 'MaintenanceRequest', async (r) => `${str(r.data.maintenanceType)} · ${str(r.data.stage)}${str(r.data.scheduledDate) ? ` · ${formatDateIN(r.data.scheduledDate)}` : ''}`)}
          </Section>
          <Section title="Engineering changes open">{await list(t.ecos, 'EngineeringChange', (e) => `${str(e.data.stage)}${str(e.data.toRevision) ? ` · to revision ${str(e.data.toRevision)}` : ''}`)}</Section>
          <Section title="Repairs open">{await list(t.repairs, 'RepairOrder', async (r) => `${await nameOf('Customer', r.data.customer)} · ${str(r.data.status)}${r.data.underWarranty === true ? ' · warranty' : ''}`)}</Section>
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  if (view === 'planning' || view === 'load') {
    const from = day(one(sp.from)) || today;
    const span = Math.min(42, Math.max(7, Number(one(sp.days)) || 14));
    const days = Array.from({ length: span }, (_, i) => addDays(from, i));
    const loads = await workCenterLoad(orgId, tz, from, span);
    if (view === 'load') {
      return (
        <div className="space-y-4">
          {head('Minutes planned at each work center against what it can do each day', schedulerButton)}
          {tabs}
          <Section title="Load by day" hint="Planned minutes ÷ capacity. Over 100% means the work will slip; run the scheduler to spread it.">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Work center</th>
                  {days.map((d) => (
                    <th key={d} className="px-1 py-2 text-center text-xs font-medium text-muted">
                      {d.slice(8)}/{d.slice(5, 7)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loads.map((l) => (
                  <tr key={l.wc.id} className="border-b border-line/60">
                    <td className={TD}>
                      {link('WorkCenter', l.wc.id, l.wc.name)}
                      <div className="text-muted">{Math.round(l.cap / 60)} h/day</div>
                    </td>
                    {l.days.map((d) => {
                      const p = d.cap > 0 ? Math.round((d.used / d.cap) * 100) : 0;
                      return (
                        <td key={d.day} className={`px-1 py-1.5 text-center tabular-nums ${d.cap === 0 ? 'bg-gray-50 text-gray-300' : p > 100 ? 'bg-red-100 text-red-800' : p > 85 ? 'bg-amber-100' : p > 0 ? 'bg-emerald-50' : ''}`} title={`${d.used} of ${d.cap} minutes`}>
                          {d.cap === 0 ? '—' : `${p}%`}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {!loads.length && <Empty text="Add work centers to plan against." />}
          </Section>
        </div>
      );
    }
    const by = one(sp.by) === 'wo' ? 'wo' : 'wc';
    const { wos, ops } = await (async () => {
      const all = (await rawRecords(orgId, 'WorkOrder', undefined, 5000)).filter((w) => OPEN_WO.includes(str(w.data.status)));
      const m = new Map(all.map((w) => [w.id, w]));
      const o = (await rawRecords(orgId, 'MfgOperation', undefined, 20000)).filter((x) => m.has(str(x.data.workOrder)) && !['Cancelled'].includes(str(x.data.status)));
      return { wos: m, ops: o };
    })();
    const idx = (d: string) => daysBetween(from, d);
    const place = (s: string, e: string) => {
      const a = Math.max(0, idx(s));
      const b = Math.min(span - 1, idx(e || s));
      return b < 0 || a > span - 1 || b < a ? null : { start: a, span: b - a + 1 };
    };
    const rows: GanttRow[] = [];
    const opBar = async (o: RawRecord) => {
      const s = localOf(o.data.plannedStart, tz)?.day;
      const e = localOf(o.data.plannedEnd, tz)?.day;
      if (!s) return null;
      const p = place(s, e ?? s);
      if (!p) return null;
      const wo = wos.get(str(o.data.workOrder))!;
      const late = Boolean(str(wo.data.plannedEnd) && e && str(wo.data.plannedEnd) < e);
      return {
        id: o.id,
        kind: 'op' as const,
        ...p,
        label: by === 'wc' ? `${wo.name} · ${o.name}` : `${o.name} @ ${await nameOf('WorkCenter', o.data.workCenter)}`,
        title: `${o.name} (${str(o.data.status)}), ${num(o.data.plannedMinutes)} min, ${wo.name}: ${await nameOf('Product', wo.data.product)} × ${num(wo.data.quantity)}`,
        status: str(o.data.status),
        late,
        href: `${appHref}/MfgOperation/${o.id}`,
        movable: canPlan && !['Done', 'In Progress'].includes(str(o.data.status)),
      };
    };
    if (by === 'wc') {
      for (const l of loads) {
        const bars = [];
        for (const o of ops.filter((x) => x.data.workCenter === l.wc.id && x.data.status !== 'Done')) {
          const b = await opBar(o);
          if (b) bars.push(b);
        }
        bars.sort((a, b) => a.start - b.start);
        rows.push({ key: l.wc.id, label: l.wc.name, href: `${appHref}/WorkCenter/${l.wc.id}`, sub: l.wc.data.isBlocked === true ? 'Blocked' : `${Math.round(l.cap / 60)} h/day`, load: l.days.map((d) => (d.cap > 0 ? Math.round((d.used / d.cap) * 100) : 0)), bars });
      }
    } else {
      for (const w of [...wos.values()].sort((a, b) => (str(a.data.plannedStart) || '9').localeCompare(str(b.data.plannedStart) || '9'))) {
        const mine = ops.filter((x) => x.data.workOrder === w.id && x.data.status !== 'Done');
        const bars = [];
        if (!mine.length && str(w.data.plannedStart)) {
          const p = place(str(w.data.plannedStart), str(w.data.plannedEnd) || str(w.data.plannedStart));
          if (p) bars.push({ id: w.id, kind: 'wo' as const, ...p, label: w.name, title: `${w.name}: no operations`, status: str(w.data.status), href: `${appHref}/WorkOrder/${w.id}`, movable: canPlan });
        }
        for (const o of mine) {
          const b = await opBar(o);
          if (b) bars.push(b);
        }
        rows.push({ key: w.id, label: `${w.name} · ${await nameOf('Product', w.data.product)}`, href: `${appHref}/WorkOrder/${w.id}`, sub: `${num(w.data.quantity)} · ${str(w.data.status)}${str(w.data.plannedEnd) ? ` · due ${formatDateIN(w.data.plannedEnd)}` : ''}`, bars });
      }
    }
    const centerFor = new Map(loads.map((l) => [l.wc.id, l.wc]));
    const dayCols = days.map((d) => ({ day: d, label: `${d.slice(8)}/${d.slice(5, 7)}`, off: by === 'wc' ? false : ![...centerFor.values()].some((c) => isWorkingDay(c, d)) && centerFor.size > 0 }));
    return (
      <div className="space-y-4">
        {head('Drag an operation to another day to reschedule it and the operations after it; drag a work order without operations to move it', schedulerButton)}
        {tabs}
        <form className="flex flex-wrap items-end gap-2" action={`${appHref}/manufacturing`}>
          <input type="hidden" name="view" value="planning" />
          <label className="text-sm">
            <span className="block text-xs text-muted">Rows</span>
            <select name="by" defaultValue={by} className="field-input">
              <option value="wc">Work centers</option>
              <option value="wo">Work orders</option>
            </select>
          </label>
          <label className="text-sm">
            <span className="block text-xs text-muted">From</span>
            <input type="date" name="from" defaultValue={from} className="field-input" />
          </label>
          <label className="text-sm">
            <span className="block text-xs text-muted">Days</span>
            <select name="days" defaultValue={String(span)} className="field-input">
              {[7, 14, 21, 28, 42].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button className="btn-secondary">Show</button>
        </form>
        <Section title={by === 'wc' ? 'Operations by work center' : 'Work orders'} hint="Blue: ready · amber: running · orange: paused · grey: waiting for the previous operation · red outline: finishes after the work order is due">
          {rows.length ? <Gantt days={dayCols} rows={rows} action={reschedule.bind(null, appHref)} today={today} /> : <Empty text="No open work orders." />}
        </Section>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  if (view === 'costs') {
    const { from, to } = range(90);
    const rows = await costAnalysis(orgId, from, to);
    const sum = (k: 'mat' | 'ops' | 'plannedMat' | 'plannedOps' | 'variance') => rows.reduce((s, r) => s + r[k], 0);
    return (
      <div className="space-y-4">
        {head('What each work order cost against its plan: components at their valuation and operations at the work center rates')}
        {tabs}
        {rangeForm(from, to)}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="Material" value={formatINR(sum('mat'))} hint={`Planned ${formatINR(sum('plannedMat'))}`} />
          <Tile label="Operations" value={formatINR(sum('ops'))} hint={`Planned ${formatINR(sum('plannedOps'))}`} />
          <Tile label="Total" value={formatINR(sum('mat') + sum('ops'))} />
          <Tile label="Variance" value={formatINR(sum('variance'))} warn={sum('variance') > 0} hint="Actual less planned for what was made" />
        </div>
        <Section title="Work orders" hint="Finished in the period, and every one still running">
          {rows.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Work order</th>
                  <th className={TH}>Product</th>
                  <th className={THR}>Made</th>
                  <th className={THR}>Material</th>
                  <th className={THR}>Operations</th>
                  <th className={THR}>Total</th>
                  <th className={THR}>Per unit</th>
                  <th className={THR}>Planned per unit</th>
                  <th className={THR}>Variance</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.wo.id} className="border-b border-line/60">
                    <td className={TD}>
                      {link('WorkOrder', r.wo.id, r.wo.name)} <span className="text-xs text-muted">{str(r.wo.data.status)}</span>
                    </td>
                    <td className={TD}>{link('Product', r.product?.id, r.product?.name ?? '')}</td>
                    <td className={TDR}>{r.made}</td>
                    <td className={TDR}>{formatINR(r.mat)}</td>
                    <td className={TDR}>{formatINR(r.ops)}</td>
                    <td className={TDR}>{formatINR(r.total)}</td>
                    <td className={TDR}>{formatINR(r.unit)}</td>
                    <td className={TDR}>{formatINR(r.plannedUnit)}</td>
                    <td className={`${TDR} ${r.variance > 0 ? 'text-red-700' : 'text-emerald-700'}`}>{formatINR(r.variance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No work order has made anything in this period." />
          )}
        </Section>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  if (view === 'oee') {
    const { from, to } = range(30);
    const rows = await oee(orgId, tz, from, to);
    const lossTypes = Object.keys(rows[0]?.losses ?? {});
    return (
      <div className="space-y-4">
        {head('Overall equipment effectiveness from the time logged on the shop floor: availability × performance × quality')}
        {tabs}
        {rangeForm(from, to)}
        <Section title="OEE by work center" hint="Availability: productive time of all time logged. Performance: standard time for the quantity done ÷ productive time. Quality: good ÷ good and rejected.">
          {rows.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Work center</th>
                  <th className={THR}>Logged (h)</th>
                  <th className={THR}>Utilisation</th>
                  <th className={THR}>Availability</th>
                  <th className={THR}>Performance</th>
                  <th className={THR}>Quality</th>
                  <th className={THR}>OEE</th>
                  <th className={THR}>Target</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const target = num(r.wc.data.oeeTarget) || 85;
                  return (
                    <tr key={r.wc.id} className="border-b border-line/60">
                      <td className={TD}>{link('WorkCenter', r.wc.id, r.wc.name)}</td>
                      <td className={TDR}>{Math.round((r.logged / 60) * 10) / 10}</td>
                      <td className={TDR}>{pct(r.utilisation)}</td>
                      <td className={TDR}>{r.logged ? pct(r.availability) : '—'}</td>
                      <td className={TDR}>{r.productive ? pct(r.performance) : '—'}</td>
                      <td className={TDR}>{r.good + r.rejected ? pct(r.quality) : '—'}</td>
                      <td className={`${TDR} font-semibold ${r.logged && r.oee * 100 < target ? 'text-red-700' : r.logged ? 'text-emerald-700' : ''}`}>{r.logged ? pct(r.oee) : '—'}</td>
                      <td className={TDR}>{target}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <Empty text="Add work centers to measure." />
          )}
        </Section>
        <Section title="Productivity losses" hint="Minutes logged by what they were spent on">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Work center</th>
                <th className={THR}>Productive</th>
                <th className={THR}>Setup</th>
                {lossTypes.map((t) => (
                  <th key={t} className={THR}>
                    {t}
                  </th>
                ))}
                <th className={THR}>Good</th>
                <th className={THR}>Rejected</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.wc.id} className="border-b border-line/60">
                  <td className={TD}>{r.wc.name}</td>
                  <td className={TDR}>{r.productive}</td>
                  <td className={TDR}>{r.setup}</td>
                  {lossTypes.map((t) => (
                    <td key={t} className={`${TDR} ${r.losses[t] > 0 ? 'text-red-700' : ''}`}>
                      {Math.round(r.losses[t])}
                    </td>
                  ))}
                  <td className={TDR}>{r.good}</td>
                  <td className={TDR}>{r.rejected}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  if (view === 'maintenance') {
    const month = /^\d{4}-\d{2}$/.test(one(sp.month)) ? one(sp.month) : today.slice(0, 7);
    const cal = await maintenanceCalendar(orgId, month);
    const { from, to } = range(365);
    const stats = await maintenanceStats(orgId, from, to);
    const first = new Date(`${cal.start}T00:00:00Z`).getUTCDay(); // 0 Sunday
    const lead = (first + 6) % 7; // weeks start on Monday
    const count = daysBetween(cal.start, cal.end) + 1;
    const cells = [...Array.from({ length: lead }, () => null), ...Array.from({ length: count }, (_, i) => addDays(cal.start, i))];
    const prev = addDays(cal.start, -1).slice(0, 7);
    const next = addDays(cal.end, 1).slice(0, 7);
    const KIND = { breakdown: 'bg-red-100 text-red-800', preventive: 'bg-blue-100 text-blue-900', due: 'bg-amber-100 text-amber-900' } as const;
    return (
      <div className="space-y-4">
        {head('Maintenance calendar and statistics: breakdowns, preventive work, mean time between failures and to repair')}
        {tabs}
        <Section
          title={new Date(`${cal.start}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
          hint="Red: breakdowns · blue: preventive requests · amber: preventive maintenance due by date"
          action={
            <div className="flex gap-2 text-sm">
              <Link className="btn-secondary" href={`${appHref}/manufacturing?view=maintenance&month=${prev}`}>
                ‹ Previous
              </Link>
              <Link className="btn-secondary" href={`${appHref}/manufacturing?view=maintenance&month=${next}`}>
                Next ›
              </Link>
            </div>
          }
        >
          <div className="grid grid-cols-7 text-xs">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
              <div key={d} className="border-b border-line bg-gray-50 px-2 py-1 font-medium text-muted">
                {d}
              </div>
            ))}
            {cells.map((d, i) => (
              <div key={i} className={`min-h-24 border-b border-l border-line/60 p-1 ${d === today ? 'bg-blue-50' : ''}`}>
                {d && <div className="text-muted">{Number(d.slice(8))}</div>}
                {d &&
                  cal.items
                    .filter((it) => it.day === d)
                    .map((it, j) => (
                      <Link key={j} href={`${appHref}/${it.object}/${it.id}`} className={`mb-0.5 block truncate rounded px-1 ${KIND[it.kind]}`} title={it.label}>
                        {it.label}
                      </Link>
                    ))}
              </div>
            ))}
          </div>
        </Section>
        {rangeForm(from, to)}
        <Section title="Statistics by equipment" hint="MTBF: hours in the period less downtime, per breakdown. MTTR: average hours to repair a breakdown.">
          {stats.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Equipment</th>
                  <th className={THR}>Breakdowns</th>
                  <th className={THR}>Preventive</th>
                  <th className={THR}>MTBF (h)</th>
                  <th className={THR}>MTTR (h)</th>
                  <th className={THR}>Downtime (h)</th>
                  <th className={THR}>Cost</th>
                  <th className={THR}>Running hours</th>
                  <th className={TH}>Next by date</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((s) => (
                  <tr key={s.eq.id} className="border-b border-line/60">
                    <td className={TD}>
                      {link('Equipment', s.eq.id, s.eq.name)} <span className="text-xs text-muted">{str(s.eq.data.status)}</span>
                    </td>
                    <td className={`${TDR} ${s.breakdowns ? 'text-red-700' : ''}`}>{s.breakdowns}</td>
                    <td className={TDR}>{s.preventive}</td>
                    <td className={TDR}>{s.mtbf ?? '—'}</td>
                    <td className={TDR}>{s.mttr ?? '—'}</td>
                    <td className={TDR}>{s.downtime}</td>
                    <td className={TDR}>{formatINR(s.cost)}</td>
                    <td className={TDR}>{s.everyHours ? `${s.runHours} of ${s.everyHours}` : s.runHours || '—'}</td>
                    <td className={TD}>{s.next ? formatDateIN(s.next) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No equipment yet." />
          )}
        </Section>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  if (view === 'quality') {
    const q = await qualityStats(orgId, 90);
    const bar = (rows: [string, number][]) => {
      const max = Math.max(1, ...rows.map(([, n]) => n));
      return rows.length ? (
        <ul className="space-y-1 px-5 py-3 text-sm">
          {rows.slice(0, 8).map(([k, n]) => (
            <li key={k} className="flex items-center gap-2">
              <span className="w-40 shrink-0 truncate">{k}</span>
              <span className="h-2 rounded bg-el/60" style={{ width: `${Math.max(4, (n / max) * 60)}%` }} />
              <span className="tabular-nums text-muted">{n}</span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty text="Nothing yet." />
      );
    };
    // Control charts: measurements of each control point in time order, with the norm and ±3σ limits.
    const series = new Map<string, { name: string; pts: { v: number; d: string }[]; lo: number | null; hi: number | null }>();
    for (const m of q.measured) {
      const k = str(m.check.data.qualityPoint) || `${str(m.check.data.product)}|${str(m.check.data.measureUnit)}`;
      const s = series.get(k) ?? { name: (await nameOf('QualityPoint', m.check.data.qualityPoint)) || (await nameOf('Product', m.check.data.product)) || 'Measurement', pts: [], lo: m.min === undefined || m.min === null || m.min === '' ? null : num(m.min), hi: m.max === undefined || m.max === null || m.max === '' ? null : num(m.max) };
      s.pts.push({ v: m.value, d: str(m.check.data.checkDate) });
      series.set(k, s);
    }
    const charts = [...series.values()].filter((s) => s.pts.length >= 2).slice(0, 6);
    return (
      <div className="space-y-5">
        {head('Quality checks and alerts by team, last 90 days', <Link className="btn-secondary" href={`${appHref}/QualityAlert?view=board`}>Alerts board</Link>)}
        {tabs}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="Checks" value={q.totals.checks} href={`${appHref}/QualityCheck`} />
          <Tile label="Checks to do" value={q.totals.pending} warn={q.totals.pending > 0} href={`${appHref}/QualityCheck`} />
          <Tile label="Fail rate" value={`${q.totals.failRate}%`} warn={q.totals.failRate > 5} />
          <Tile label="Open alerts" value={q.byTeam.reduce((s, t) => s + t.alertsOpen, 0)} href={`${appHref}/QualityAlert?view=board`} />
        </div>
        <Section title="Teams" hint="Checks and alerts each quality team owns" action={<Link className="text-sm text-el hover:underline" href={`${appHref}/QualityTeam`}>Quality teams</Link>}>
          {q.byTeam.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Team</th>
                  <th className={THR}>Checks</th>
                  <th className={THR}>To do</th>
                  <th className={THR}>Passed</th>
                  <th className={THR}>Failed</th>
                  <th className={THR}>Open alerts</th>
                  <th className={THR}>Closed alerts</th>
                </tr>
              </thead>
              <tbody>
                {q.byTeam.map((t) => (
                  <tr key={t.team?.id ?? 'none'} className="border-b border-line/60">
                    <td className={TD}>{t.team ? link('QualityTeam', t.team.id, t.team.name) : <span className="text-muted">No team</span>}</td>
                    <td className={TDR}>{t.checks}</td>
                    <td className={`${TDR} ${t.pending ? 'text-amber-700' : ''}`}>{t.pending}</td>
                    <td className={TDR}>{t.passed}</td>
                    <td className={`${TDR} ${t.failed ? 'text-red-700' : ''}`}>{t.failed}</td>
                    <td className={TDR}>{t.alertsOpen}</td>
                    <td className={TDR}>{t.alertsClosed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No quality teams or checks yet." />
          )}
        </Section>
        <div className="grid gap-5 md:grid-cols-2">
          <Section title="Check results">{bar(q.byResult)}</Section>
          <Section title="Check types">{bar(q.byType)}</Section>
          <Section title="Alerts by stage">{bar(q.alertsByStage)}</Section>
          <Section title="Root causes of alerts">{bar(q.rootCauses)}</Section>
        </div>
        <Section title="Products failing most" hint="Share of their checks that failed">
          {q.worstProducts.length ? (
            <table className="w-full text-sm">
              <tbody>
                {q.worstProducts.map(([name, r]) => (
                  <tr key={name} className="border-b border-line/60">
                    <td className={TD}>{name}</td>
                    <td className={TDR}>
                      {r.fails} of {r.checks}
                    </td>
                    <td className={`${TDR} text-red-700`}>{pct(r.fails / r.checks)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No failed checks." />
          )}
        </Section>
        {charts.length > 0 && (
          <Section title="Control charts" hint="Each measurement in order. Solid lines: the norm; dashed: the mean ± 3 standard deviations (statistical process control).">
            <div className="grid gap-4 p-4 md:grid-cols-2">
              {charts.map((s) => {
                const vals = s.pts.map((p) => p.v);
                const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
                const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, vals.length - 1));
                const ucl = mean + 3 * sd;
                const lcl = mean - 3 * sd;
                const all = [...vals, ucl, lcl, ...(s.lo !== null ? [s.lo] : []), ...(s.hi !== null ? [s.hi] : [])];
                const top = Math.max(...all);
                const bottom = Math.min(...all);
                const span = top - bottom || 1;
                const W = 320;
                const H = 120;
                const x = (i: number) => 10 + (i / Math.max(1, s.pts.length - 1)) * (W - 20);
                const y = (n: number) => 10 + ((top - n) / span) * (H - 20);
                const out = (n: number) => (s.lo !== null && n < s.lo) || (s.hi !== null && n > s.hi) || n > ucl || n < lcl;
                return (
                  <figure key={s.name} className="rounded border border-line p-2">
                    <figcaption className="mb-1 flex justify-between text-xs">
                      <span className="font-medium">{s.name}</span>
                      <span className="text-muted">
                        mean {Math.round(mean * 1000) / 1000} · σ {Math.round(sd * 1000) / 1000} · {vals.filter(out).length} out of limits
                      </span>
                    </figcaption>
                    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Control chart of ${s.name}`}>
                      {s.lo !== null && <line x1={0} x2={W} y1={y(s.lo)} y2={y(s.lo)} stroke="#b91c1c" strokeWidth={1} />}
                      {s.hi !== null && <line x1={0} x2={W} y1={y(s.hi)} y2={y(s.hi)} stroke="#b91c1c" strokeWidth={1} />}
                      <line x1={0} x2={W} y1={y(ucl)} y2={y(ucl)} stroke="#a3a3a3" strokeDasharray="4 3" />
                      <line x1={0} x2={W} y1={y(lcl)} y2={y(lcl)} stroke="#a3a3a3" strokeDasharray="4 3" />
                      <line x1={0} x2={W} y1={y(mean)} y2={y(mean)} stroke="#d4d4d4" />
                      <polyline fill="none" stroke="currentColor" className="text-el" strokeWidth={1.5} points={s.pts.map((p, i) => `${x(i)},${y(p.v)}`).join(' ')} />
                      {s.pts.map((p, i) => (
                        <circle key={i} cx={x(i)} cy={y(p.v)} r={3} fill={out(p.v) ? '#b91c1c' : '#047857'}>
                          <title>{`${p.d}: ${p.v}`}</title>
                        </circle>
                      ))}
                    </svg>
                  </figure>
                );
              })}
            </div>
          </Section>
        )}
      </div>
    );
  }

  if (view === 'plm') {
    const withBoms = new Set((await rawRecords(orgId, 'BillOfMaterials', undefined, 5000)).map((b) => str(b.data.product)));
    const products = (await rawRecords(orgId, 'Product', undefined, 10000)).filter((p) => withBoms.has(p.id)).sort((a, b) => a.name.localeCompare(b.name));
    const pid = isId(one(sp.product)) ? one(sp.product) : (products[0]?.id ?? '');
    const h = pid ? await versionHistory(orgId, pid) : null;
    const admin = cu.profile?.systemPermissions?.customizeApplication === true || cu.profile?.systemPermissions?.modifyAllData === true;
    const inbound = admin ? `${await siteOrigin()}${inboundPath(orgId, 'changes')}` : null;
    const when = (x: unknown) => {
      const l = localOf(x, tz);
      return l ? `${formatDateIN(l.day)} ${String(Math.floor(l.minute / 60)).padStart(2, '0')}:${String(l.minute % 60).padStart(2, '0')}` : '';
    };
    return (
      <div className="space-y-5">
        {head('Every version of a product’s bill of materials, when each was in production, and the engineering changes behind them')}
        {tabs}
        <form className="flex flex-wrap items-end gap-2" action={`${appHref}/manufacturing`}>
          <input type="hidden" name="view" value="plm" />
          <label className="text-sm">
            <span className="block text-xs text-muted">Product</span>
            <select name="product" defaultValue={pid} className="field-input">
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button className="btn-secondary">Show</button>
        </form>
        {h && (
          <>
            <Section title="BOM versions" hint="In production from release until the next version replaced it">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line">
                    <th className={TH}>Version</th>
                    <th className={TH}>Revision</th>
                    <th className={TH}>In production</th>
                    <th className={THR}>Work orders</th>
                    <th className={TH}>Last made</th>
                    <th className={TH} />
                  </tr>
                </thead>
                <tbody>
                  {h.boms.map((b, i) => {
                    const last = b.orders.map((o) => o.started).filter(Boolean).sort().at(-1);
                    const prev = h.boms[i - 1];
                    return (
                      <tr key={b.bom.id} className="border-b border-line/60">
                        <td className={TD}>
                          {link('BillOfMaterials', b.bom.id, b.bom.name)}
                          {b.bom.data.isActive !== false && <span className="ml-2 rounded bg-emerald-100 px-1.5 text-xs text-emerald-800">in use</span>}
                        </td>
                        <td className={TD}>{str(b.bom.data.revision) || 'A'}</td>
                        <td className={TD}>
                          {when(b.from) || 'from the start'} → {when(b.to) || (b.bom.data.isActive === false ? 'not in use' : 'now')}
                        </td>
                        <td className={TDR}>{b.orders.length}</td>
                        <td className={TD}>{last ? formatDateIN(last) : '—'}</td>
                        <td className={TD}>
                          {prev && (
                            <Link className="text-el hover:underline" href={`${appHref}/manufacturing?view=compare&bom=${prev.bom.id}&bom=${b.bom.id}`}>
                              compare with previous
                            </Link>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Section>
            <Section title="Engineering changes" hint="Every change for this product, newest first" action={<Link className="text-sm text-el hover:underline" href={`${appHref}/EngineeringChange?view=board`}>Changes board</Link>}>
              {h.ecos.length ? (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line">
                      <th className={TH}>Change</th>
                      <th className={TH}>Stage</th>
                      <th className={TH}>Milestone</th>
                      <th className={TH}>Approval</th>
                      <th className={TH}>Raised from</th>
                      <th className={TH}>Revision</th>
                      <th className={TH}>Released</th>
                    </tr>
                  </thead>
                  <tbody>
                    {h.ecos
                      .sort((a, b) => str(b.data.releasedOn || b.data.effectiveDate).localeCompare(str(a.data.releasedOn || a.data.effectiveDate)))
                      .map((e) => (
                        <tr key={e.id} className="border-b border-line/60">
                          <td className={TD}>{link('EngineeringChange', e.id, e.name)}</td>
                          <td className={TD}>{str(e.data.stage)}</td>
                          <td className={TD}>{str(e.data.milestone) || '—'}</td>
                          <td className={TD}>{str(e.data.approvalStatus) || '—'}</td>
                          <td className={TD}>{str(e.data.source) || 'Manual'}</td>
                          <td className={TD}>
                            {str(e.data.fromRevision) && `${str(e.data.fromRevision)} → ${str(e.data.toRevision)}`}
                          </td>
                          <td className={TD}>{str(e.data.releasedOn) ? formatDateIN(e.data.releasedOn) : '—'}{str(e.data.revertedOn) && ' (reverted)'}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              ) : (
                <Empty text="No engineering changes for this product." />
              )}
            </Section>
          </>
        )}
        {inbound && (
          <Section title="Suggest changes by email" hint="Point your inbound email service at this address and give the team an alias for it. Each email from a user becomes a draft change; a product named in the subject (by SKU or name) is linked, attachments are added as files.">
            <code className="block break-all px-5 py-3 text-xs">{inbound}</code>
          </Section>
        )}
      </div>
    );
  }

  if (view === 'compare') {
    const all = (await rawRecords(orgId, 'BillOfMaterials', undefined, 2000)).sort((a, b) => a.name.localeCompare(b.name));
    const ids = many(sp.bom).filter(isId).slice(0, 4);
    const cmp = ids.length ? await compareBoms(orgId, ids) : null;
    const CHANGE = { same: '', changed: 'bg-amber-50', added: 'bg-emerald-50', removed: 'bg-red-50', mixed: 'bg-amber-50' } as const;
    return (
      <div className="space-y-4">
        {head('Bills of materials side by side: components per unit made, cost and operations, with what differs from the first')}
        {tabs}
        <form className="flex flex-wrap items-end gap-2" action={`${appHref}/manufacturing`}>
          <input type="hidden" name="view" value="compare" />
          {[0, 1, 2, 3].map((i) => (
            <label key={i} className="text-sm">
              <span className="block text-xs text-muted">{i === 0 ? 'Compare' : i === 1 ? 'With' : 'And'}</span>
              <select name="bom" defaultValue={ids[i] ?? ''} className="field-input max-w-56">
                <option value="">—</option>
                {all.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} (rev {str(b.data.revision) || 'A'}
                    {b.data.isActive === false ? ', inactive' : ''})
                  </option>
                ))}
              </select>
            </label>
          ))}
          <button className="btn-secondary">Compare</button>
        </form>
        {cmp && (
          <>
            <Section title="Components per unit made" hint="Green: only in a later one · red: not in the later ones · amber: quantity differs">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line">
                    <th className={TH}>Component</th>
                    {cmp.boms.map((b) => (
                      <th key={b.id} className={THR}>
                        {link('BillOfMaterials', b.id, `${b.name} (rev ${str(b.data.revision) || 'A'})`)}
                      </th>
                    ))}
                    <th className={TH}>Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {cmp.rows.map((r) => (
                    <tr key={r.product.id} className={`border-b border-line/60 ${CHANGE[r.change]}`}>
                      <td className={TD}>{link('Product', r.product.id, r.product.name)}</td>
                      {r.qty.map((q, i) => (
                        <td key={i} className={TDR}>
                          {q === null ? '—' : `${q} ${str(r.product.data.unit)}`}
                          {r.cost[i] !== null && <span className="block text-xs text-muted">{formatINR(r.cost[i]!)}</span>}
                        </td>
                      ))}
                      <td className={TD}>{r.change === 'same' ? '' : r.change}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className={TD}>Cost per unit (with labour)</td>
                    {cmp.totals.map((t, i) => (
                      <td key={i} className={TDR}>
                        {formatINR(t)}
                      </td>
                    ))}
                    <td />
                  </tr>
                </tbody>
              </table>
            </Section>
            <Section title="Operations" hint="From each BOM's routing">
              <div className="grid gap-4 p-4" style={{ gridTemplateColumns: `repeat(${cmp.boms.length}, minmax(0, 1fr))` }}>
                {cmp.ops.map((list, i) => (
                  <div key={i}>
                    <div className="mb-1 text-xs font-medium text-muted">{cmp.boms[i].name}</div>
                    {list.length ? (
                      <ol className="space-y-1 text-sm">
                        {list.map((o) => (
                          <li key={o.id}>
                            {num(o.data.sequence)}. {o.name} <span className="text-xs text-muted">· {num(o.data.minutesPerUnit)} min/unit</span>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-sm text-muted">No routing</p>
                    )}
                  </div>
                ))}
              </div>
            </Section>
          </>
        )}
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  // Traceability
  const q = one(sp.q).trim();
  let start: { lot?: string; workOrder?: string } = {};
  if (isId(one(sp.lot))) start = { lot: one(sp.lot) };
  else if (isId(one(sp.wo))) start = { workOrder: one(sp.wo) };
  else if (q) {
    const { records } = await import('@/lib/db/schema');
    const { sql } = await import('drizzle-orm');
    const lot = (await rawRecords(orgId, 'StockLot', sql`lower(${records.name}) = ${q.toLowerCase()}`, 1))[0];
    const wo = lot ? null : (await rawRecords(orgId, 'WorkOrder', sql`lower(${records.name}) = ${q.toLowerCase()}`, 1))[0];
    start = lot ? { lot: lot.id } : wo ? { workOrder: wo.id } : {};
  }
  const nodes = start.lot || start.workOrder ? await upstreamTrace(orgId, start) : [];
  return (
    <div className="space-y-4">
      {head('Upstream traceability: everything that went into a lot or work order, down to the raw material lots and their vendors')}
      {tabs}
      <form className="flex flex-wrap items-end gap-2" action={`${appHref}/manufacturing`}>
        <input type="hidden" name="view" value="trace" />
        <label className="text-sm">
          <span className="block text-xs text-muted">Lot / serial no. or work order no.</span>
          <input name="q" defaultValue={q} className="field-input w-72" placeholder="e.g. WO-00012 or LOT-0042" autoFocus />
        </label>
        <button className="btn-secondary">Trace</button>
      </form>
      {(q || start.lot || start.workOrder) && (
        <Section title="What went into it" hint="Indented: components of components">
          {nodes.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Product</th>
                  <th className={TH}>Lot / serial</th>
                  <th className={THR}>Quantity</th>
                  <th className={TH}>Came from</th>
                </tr>
              </thead>
              <tbody>
                {nodes.map((n, i) => (
                  <tr key={i} className={`border-b border-line/60 ${n.depth === 0 ? 'font-medium' : ''}`}>
                    <td className={TD} style={{ paddingLeft: `${1 + n.depth * 1.5}rem` }}>
                      {n.product ? link('Product', n.product.id, n.product.name) : '—'}
                    </td>
                    <td className={TD}>{n.lot ? link('StockLot', n.lot.id, n.lot.name) : <span className="text-muted">not tracked</span>}</td>
                    <td className={TDR}>{n.qty}</td>
                    <td className={TD}>{n.source ? link(n.source.object, n.source.record.id, n.source.label) : <span className="text-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No lot or work order found with that number, or nothing was consumed for it yet." />
          )}
        </Section>
      )}
    </div>
  );
}
