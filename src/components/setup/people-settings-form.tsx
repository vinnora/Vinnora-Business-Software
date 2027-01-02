'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { BadgeCheck, Briefcase, CalendarClock, Landmark, UserPen } from 'lucide-react';
import { ActiveSwitch } from '@/components/ui/status-toggle';
import { saveHrSettings, type HrSettingsInput } from '@/lib/crm/settings-actions';
import { loadPeopleSetup } from '@/lib/hr/actions';

export function PeopleSettingsForm({ initial, states, withSlabs, kioskUrl, careersUrl }: { initial: HrSettingsInput; states: string[]; withSlabs: string[]; kioskUrl: string; careersUrl: string }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof HrSettingsInput>(k: K, val: HrSettingsInput[K]) => setV({ ...v, [k]: val });
  const row = (icon: React.ReactNode, title: string, text: React.ReactNode, control: React.ReactNode) => (
    <section className="card p-5">
      <div className="flex flex-wrap items-start gap-3">
        {icon}
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{title}</h2>
          <div className="text-sm text-muted">{text}</div>
        </div>
        {control}
      </div>
    </section>
  );
  return (
    <div className="space-y-4">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await saveHrSettings(v);
            setMsg(r.ok ? { ok: true, text: r.message ?? 'Saved' } : { ok: false, text: r.error });
            if (r.ok) router.refresh();
          });
        }}
      >
        {row(
          <UserPen className="mt-0.5 h-5 w-5 text-el" />,
          'Employees edit their own details',
          'From My Space, employees change their mobile, personal email, address, emergency contact, blood group, PAN, UAN and bank account. Everything else stays with HR.',
          <ActiveSwitch checked={v.employeeEditing} onChange={(x) => set('employeeEditing', x)} label="Employees edit their own details" />,
        )}
        {row(
          <Landmark className="mt-0.5 h-5 w-5 text-el" />,
          'Professional tax',
          <>
            The state most people work in. Someone working elsewhere has their own Work State on their employee record. Slabs are ready for {withSlabs.join(', ')}.
            <details className="mt-2">
              <summary className="cursor-pointer text-el">States with no professional tax{v.ptNone.length ? ` (${v.ptNone.length})` : ''}</summary>
              <p className="mt-1">Tick a state only after your accountant confirms it has none. Payslips for any other state without slabs can’t be approved.</p>
              <div className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
                {states
                  .filter((s) => !withSlabs.includes(s))
                  .map((s) => (
                    <label key={s} className="flex items-center gap-2">
                      <input type="checkbox" checked={v.ptNone.includes(s)} onChange={(e) => set('ptNone', e.target.checked ? [...v.ptNone, s] : v.ptNone.filter((x) => x !== s))} /> {s}
                    </label>
                  ))}
              </div>
            </details>
          </>,
          <select className="field-input w-56" value={v.ptState} onChange={(e) => set('ptState', e.target.value)} aria-label="Professional tax state">
            <option value="">Not chosen</option>
            {states.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>,
        )}
        {row(
          <CalendarClock className="mt-0.5 h-5 w-5 text-el" />,
          'Pay day',
          'Day of the month salaries are paid. The payroll page lists what is left to do before it.',
          <input type="number" min={1} max={31} className="field-input w-24" value={v.payDay || ''} onChange={(e) => set('payDay', Number(e.target.value))} placeholder="Day" aria-label="Pay day" />,
        )}
        {row(
          <BadgeCheck className="mt-0.5 h-5 w-5 text-el" />,
          'Attendance kiosk',
          <>
            A page for a tablet at the entrance: employees check in and out with their employee ID or badge and a 4–6 digit PIN (set on their employee record).
            {v.kiosk && (
              <span className="mt-1 block break-all">
                Open on the tablet:{' '}
                <a className="text-el underline" href={kioskUrl} target="_blank" rel="noreferrer">
                  {kioskUrl}
                </a>
              </span>
            )}
          </>,
          <ActiveSwitch checked={v.kiosk} onChange={(x) => set('kiosk', x)} label="Attendance kiosk" />,
        )}
        {row(
          <Briefcase className="mt-0.5 h-5 w-5 text-el" />,
          'Careers page',
          <>
            Published job openings, with an application form and the job’s screening questions. Link to it from your website, or share it on job sites with <code>?source=LinkedIn</code> (or Naukri, Indeed…) so applications are counted by site.
            {v.careers && (
              <span className="mt-1 block break-all">
                <a className="text-el underline" href={careersUrl} target="_blank" rel="noreferrer">
                  {careersUrl}
                </a>
              </span>
            )}
          </>,
          <ActiveSwitch checked={v.careers} onChange={(x) => set('careers', x)} label="Careers page" />,
        )}
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </button>
          {msg && (
            <span role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
              {msg.text}
            </span>
          )}
        </div>
      </form>
      <section className="card flex flex-wrap items-center gap-3 p-5">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">Load the usual set-up</h2>
          <p className="text-sm text-muted">Work entry types, two working schedules, a salary structure, casual / sick / earned leave and more, onboarding and offboarding plans, an appraisal template and skill types. Only what is missing is added.</p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await loadPeopleSetup();
              setMsg(r.ok ? { ok: true, text: r.message ?? 'Done' } : { ok: false, text: r.error });
              if (r.ok) router.refresh();
            })
          }
        >
          Load defaults
        </button>
      </section>
    </div>
  );
}
