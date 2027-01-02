import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { sql } from 'drizzle-orm';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { num, rawRecords, str, type RawRecord } from '@/lib/finance/system';
import { copyWeekAction, sendScheduleAction, shiftFromTemplateAction, takeOpenShiftAction } from '@/lib/service/actions';
import { addDays, isDay, mondayOf } from '@/lib/service/common';
import { istAt, istDay, planningData, type GroupBy } from '@/lib/service/planning';
import { hoursByPerson } from '@/lib/service/timesheets';
import { dayIndex, daysFrom, holidaysIn, today } from '@/lib/service/views';
import { ActionButton } from '@/components/sales/sales-buttons';
import { MiniForm } from '@/components/manufacturing/mfg-controls';
import { DayChart, type ChartBar, type ChartRow } from '@/components/service/service-ui';
import { Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Planning' };

const VIEWS = [
  ['employee', 'By employee'],
  ['role', 'By role'],
  ['project', 'By project'],
  ['list', 'List'],
  ['analysis', 'Analysis'],
] as const;

export default function PlanningPage(props: PageProps<'/app/[app]/planning'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Planning {...props} />
    </Suspense>
  );
}

type CUser = Awaited<ReturnType<typeof requireUser>>;
const STATUS_TONE: Record<string, ChartBar['tone']> = { Planned: 'grey', Published: 'blue', Confirmed: 'green', 'Swap Requested': 'amber', Done: 'green' };

async function Planning({ params, searchParams }: PageProps<'/app/[app]/planning'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Shift').read) notFound();
  const appHref = `/app/${app}`;
  const base = `${appHref}/planning`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'employee';
  const span = one(sp.span) === 'month' ? 28 : one(sp.span) === 'day' ? 1 : 7;
  const from = span === 7 || span === 28 ? mondayOf(isDay(one(sp.from)) ? one(sp.from) : today()) : isDay(one(sp.from)) ? one(sp.from) : today();
  const can = objectAccess(cu, 'Shift');
  const templates = (await rawRecords(cu.org.id, 'ShiftTemplate', undefined, 200)).filter((t) => t.data.isActive !== false);
  return (
    <div className="space-y-5">
      <Head
        title="Planning"
        text="Who works when, on which role and project. Drag shifts to another day or person; open shifts can be taken by anyone with the role."
        action={
          can.create ? (
            <div className="flex flex-wrap gap-2">
              <Link href={`${appHref}/Shift/new`} className="btn-primary">
                New shift
              </Link>
              {templates.length > 0 && (
                <MiniForm
                  action={shiftFromTemplateAction}
                  label="From a template"
                  submit="Add"
                  busy="Adding…"
                  fields={[
                    { name: 'template', label: 'Template', type: 'select', options: templates.map((t) => ({ value: t.id, label: `${t.name} (${str(t.data.startTime)}–${str(t.data.endTime)})` })) },
                    { name: 'day', label: 'Day', type: 'date', defaultValue: from, required: true },
                  ]}
                />
              )}
              <ActionButton action={copyWeekAction.bind(null, mondayOf(from))} label="Copy previous week" busy="Copying…" title="Copies last week's shifts into this week (people on leave are left open)." />
              <ActionButton action={sendScheduleAction.bind(null, from, span)} label="Send schedule" busy="Sending…" title="Publishes the shifts shown and emails everyone their own." />
              <Link href={`${appHref}/ShiftTemplate`} className="btn-secondary">
                Templates
              </Link>
            </div>
          ) : undefined
        }
      />
      <Tabs base={base} views={VIEWS} current={view} label="Planning views" />
      {(view === 'employee' || view === 'role' || view === 'project') && <Chart cu={cu} appHref={appHref} base={`${base}?view=${view}`} group={view} from={from} span={span} canEdit={can.edit} />}
      {view === 'list' && <ShiftList cu={cu} appHref={appHref} base={`${base}?view=list`} from={from} span={span} />}
      {view === 'analysis' && <Analysis cu={cu} from={from} span={span} base={`${base}?view=analysis`} />}
    </div>
  );
}

function Nav({ base, from, span }: { base: string; from: string; span: number }) {
  const s = span === 1 ? 'day' : span === 28 ? 'month' : 'week';
  const unit = s === 'month' ? '4 weeks' : s;
  return (
    <div className="flex flex-wrap gap-1 text-sm">
      {(['day', 'week', 'month'] as const).map((k) => (
        <Link key={k} href={`${base}&span=${k}&from=${from}`} className={`rounded-full border px-2 py-0.5 text-xs ${s === k ? 'border-el text-el' : 'border-line'}`}>
          {k === 'day' ? 'Day' : k === 'week' ? 'Week' : '4 weeks'}
        </Link>
      ))}
      <Link href={`${base}&span=${s}&from=${addDays(from, -span)}`} className="btn-secondary !py-0.5" aria-label={`Previous ${unit}`} title={`Previous ${unit}`}>
        ‹
      </Link>
      <Link href={`${base}&span=${s}`} className="btn-secondary !py-0.5">
        Today
      </Link>
      <Link href={`${base}&span=${s}&from=${addDays(from, span)}`} className="btn-secondary !py-0.5" aria-label={`Next ${unit}`} title={`Next ${unit}`}>
        ›
      </Link>
    </div>
  );
}

async function Chart({ cu, appHref, base, group, from, span, canEdit }: { cu: CUser; appHref: string; base: string; group: GroupBy; from: string; span: number; canEdit: boolean }) {
  const days = Math.max(span, 7);
  const [data, holidays] = await Promise.all([planningData(cu.org.id, from, days, group), holidaysIn(cu.org.id, from, addDays(from, days - 1))]);
  const cols = daysFrom(from, days, holidays);
  const rows: ChartRow[] = data.rows.map((r) => {
    const off = new Set<number>();
    for (const o of r.off) for (let d = o.from < from ? from : o.from, i = 0; d <= o.to && i < 60; d = addDays(d, 1), i++) off.add(dayIndex(from, d));
    return {
      key: r.key,
      label: r.label,
      sub: [r.sub, `${r.hours} h planned`].filter(Boolean).join(' · '),
      href: group === 'employee' && r.key !== 'open' ? `${appHref}/Employee/${r.key}` : group === 'project' && r.key !== 'none' ? `${appHref}/projects/${r.key}` : undefined,
      off: [...off],
      bars: r.shifts.map((s) => ({
        id: s.id,
        start: dayIndex(from, s.day),
        span: 1,
        label: `${s.start}–${s.end}${group !== 'employee' ? ` ${s.who}` : s.role ? ` ${s.role}` : ''}`,
        title: [`${s.day} ${s.start}–${s.end} (${s.hours} h)`, s.who, s.role, s.project, s.status, s.conflict].filter(Boolean).join(' · '),
        tone: s.open ? 'purple' : (STATUS_TONE[s.status] ?? 'grey'),
        href: `${appHref}/Shift/${s.id}`,
        movable: canEdit,
        warn: Boolean(s.conflict),
      })),
    };
  });
  const conflicts = data.rows.flatMap((r) => r.shifts).filter((s) => s.conflict);
  const open = data.rows.find((r) => r.key === 'open')?.shifts ?? [];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Tile label="Shifts" value={data.rows.reduce((a, r) => a + r.shifts.length, 0)} />
        <Tile label="Hours planned" value={Math.round(data.rows.reduce((a, r) => a + r.hours, 0) * 10) / 10} />
        <Tile label="Open shifts" value={open.length} warn={open.length > 0} />
        <Tile label="Clashes" value={conflicts.length} warn={conflicts.length > 0} hint="Overlaps or time off" />
      </div>
      <Section title={`${from} to ${addDays(from, days - 1)}`} hint="Purple: open shifts. Red ring: a clash with another shift or time off. Striped: on leave. Drag onto another row to give the shift to that person, role or project." action={<Nav base={base} from={from} span={span} />}>
        {rows.length ? <DayChart days={cols} rows={rows} mode="shift" group={group} today={today()} /> : <Empty text="No shifts in this period." />}
      </Section>
      {open.length > 0 && (
        <Section title="Open shifts" hint="Anyone with the role can take these from My Space; you can also give them out here.">
          <table className="w-full text-sm">
            <tbody>
              {open.map((s) => (
                <tr key={s.id} className="border-t border-line">
                  <td className={TD}>
                    <Link className="text-el hover:underline" href={`${appHref}/Shift/${s.id}`}>
                      {s.day} {s.start}–{s.end}
                    </Link>
                  </td>
                  <td className={TD}>{s.role}</td>
                  <td className={TD}>{s.project}</td>
                  <td className={`${TD} text-right`}>
                    <ActionButton action={takeOpenShiftAction.bind(null, s.id)} label="Take it myself" busy="Taking…" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
    </div>
  );
}

async function ShiftList({ cu, appHref, base, from, span }: { cu: CUser; appHref: string; base: string; from: string; span: number }) {
  const days = Math.max(span, 7);
  const data = await planningData(cu.org.id, from, days, 'employee');
  const shifts = data.rows.flatMap((r) => r.shifts).sort((a, b) => `${a.day}${a.start}`.localeCompare(`${b.day}${b.start}`));
  return (
    <Section title={`${shifts.length} shifts`} action={<Nav base={base} from={from} span={span} />}>
      {shifts.length ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Day</th>
              <th className={TH}>Time</th>
              <th className={TH}>Who</th>
              <th className={TH}>Role</th>
              <th className={TH}>Project</th>
              <th className={TH}>Status</th>
              <th className={THR}>Hours</th>
            </tr>
          </thead>
          <tbody>
            {shifts.map((s) => (
              <tr key={s.id} className="border-t border-line">
                <td className={TD}>
                  <Link className="text-el hover:underline" href={`${appHref}/Shift/${s.id}`}>
                    {s.day}
                  </Link>
                </td>
                <td className={TD}>
                  {s.start}–{s.end}
                </td>
                <td className={TD}>{s.who}</td>
                <td className={TD}>{s.role}</td>
                <td className={TD}>{s.project}</td>
                <td className={`${TD} ${s.conflict ? 'text-red-700' : ''}`}>{s.conflict ? `${s.status}: ${s.conflict}` : s.status}</td>
                <td className={TDR}>{s.hours}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty text="No shifts in this period." />
      )}
    </Section>
  );
}

async function Analysis({ cu, from, span, base }: { cu: CUser; from: string; span: number; base: string }) {
  const days = Math.max(span, 7);
  const to = addDays(from, days - 1);
  const [people, shifts] = await Promise.all([hoursByPerson(cu.org.id, from, to, cu.org.timezone || undefined), rawRecords(cu.org.id, 'Shift', sql`${records.data}->>'startAt' >= ${istAt(from, '00:00')} and ${records.data}->>'startAt' < ${istAt(addDays(to, 1), '00:00')} and coalesce(${records.data}->>'status', '') <> 'Cancelled'`, 20000)]);
  const byRole = new Map<string, RawRecord[]>();
  for (const s of shifts) byRole.set(str(s.data.role) || 'No role', [...(byRole.get(str(s.data.role) || 'No role') ?? []), s]);
  const hrs = (l: RawRecord[]) => Math.round(l.reduce((a, s) => a + num(s.data.plannedHours), 0) * 10) / 10;
  const byDay = new Map<string, number>();
  for (const s of shifts) byDay.set(istDay(str(s.data.startAt)), (byDay.get(istDay(str(s.data.startAt))) ?? 0) + num(s.data.plannedHours));
  const peak = Math.max(1, ...byDay.values());
  return (
    <div className="space-y-5">
      <Nav base={base} from={from} span={span} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Planned hours per day">
          <div className="flex h-40 items-end gap-1 p-4">
            {daysFrom(from, days, new Set()).map((d) => (
              <div key={d.day} className="flex flex-1 flex-col items-center gap-1" title={`${d.day}: ${Math.round((byDay.get(d.day) ?? 0) * 10) / 10} h`}>
                <div className="w-full rounded-t bg-el" style={{ height: `${((byDay.get(d.day) ?? 0) / peak) * 100}%`, minHeight: byDay.get(d.day) ? 2 : 0 }} />
                <span className="text-[10px] text-muted">{d.day.slice(8)}</span>
              </div>
            ))}
          </div>
        </Section>
        <Section title="By role">
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Role</th>
                <th className={THR}>Shifts</th>
                <th className={THR}>Hours</th>
                <th className={THR}>Open</th>
              </tr>
            </thead>
            <tbody>
              {[...byRole.entries()].map(([r, l]) => (
                <tr key={r} className="border-t border-line">
                  <td className={TD}>{r}</td>
                  <td className={TDR}>{l.length}</td>
                  <td className={TDR}>{hrs(l)}</td>
                  <td className={TDR}>{l.filter((s) => !s.data.employee).length || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>
      <Section title="Planned against worked" hint="Per person: hours planned in shifts, attended and logged in timesheets.">
        {people.length ? (
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Employee</th>
                <th className={THR}>Expected</th>
                <th className={THR}>Planned</th>
                <th className={THR}>Attended</th>
                <th className={THR}>Logged</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.employee.id} className="border-t border-line">
                  <td className={TD}>{p.employee.name}</td>
                  <td className={TDR}>{p.expected}</td>
                  <td className={`${TDR} ${p.planned > p.expected ? 'text-amber-700' : ''}`}>{p.planned}</td>
                  <td className={TDR}>{p.attended}</td>
                  <td className={TDR}>{p.logged}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty text="Nothing planned or worked in this period." />
        )}
      </Section>
    </div>
  );
}
