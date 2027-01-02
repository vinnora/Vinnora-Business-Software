'use client';

/**
 * People controls inside the app: the payroll assistant, checking in and out, an employee's own
 * details, answering an appraisal, and a new pay run.
 */
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { LogIn, LogOut, Sparkles } from 'lucide-react';
import { askPayrollAssistant, clockInOut, newPayRun, saveAppraisalAnswers, updateMyProfile } from '@/lib/hr/actions';

function Note({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <p role="status" className={`whitespace-pre-line text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {msg.text}
    </p>
  );
}

export function PayrollAssistant({ runId }: { runId: string }) {
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ask = (text: string) =>
    start(async () => {
      setErr(null);
      setAnswer(null);
      const r = await askPayrollAssistant(runId, text);
      if (r.ok) setAnswer(r.answer);
      else setErr(r.error);
    });
  return (
    <section className="card p-4">
      <h2 className="flex items-center gap-2 font-semibold">
        <Sparkles className="h-4 w-4 text-el" /> Payroll assistant
      </h2>
      <p className="text-xs text-muted">Ask about this run: it reads the payslips, their checks and last month’s pay. Guidance only: check before you approve.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {['Anything unusual compared with last month?', 'Whose net pay changed the most, and why?', 'What must be fixed before I approve?'].map((s) => (
          <button key={s} type="button" className="rounded-full border border-line px-3 py-1 text-xs hover:bg-el-tint" disabled={pending} onClick={() => ask(s)}>
            {s}
          </button>
        ))}
      </div>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) ask(q);
        }}
      >
        <input className="field-input flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Why is Priya’s TDS higher this month?" aria-label="Question" />
        <button className="btn-primary" disabled={pending}>
          {pending ? 'Thinking…' : 'Ask'}
        </button>
      </form>
      {answer && <div className="mt-3 whitespace-pre-line rounded-lg bg-el-tint/50 p-3 text-sm">{answer}</div>}
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
    </section>
  );
}

export function ClockButton({ appHref, checkedIn, since }: { appHref: string; checkedIn: boolean; since?: string }) {
  const router = useRouter();
  const [mode, setMode] = useState('Office');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!checkedIn && (
        <select className="field-input w-auto" value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Where you work today">
          <option value="Office">At the office</option>
          <option value="Home">From home</option>
          <option value="Field / Remote">On the field</option>
        </select>
      )}
      <button
        type="button"
        className={checkedIn ? 'btn-secondary' : 'btn-primary'}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await clockInOut(appHref, mode);
            setMsg(r.ok ? { ok: true, text: r.message ?? 'Done' } : { ok: false, text: r.error });
            if (r.ok) router.refresh();
          })
        }
      >
        {checkedIn ? <LogOut className="h-4 w-4" /> : <LogIn className="h-4 w-4" />} {pending ? 'Saving…' : checkedIn ? 'Check out' : 'Check in'}
      </button>
      {checkedIn && since && <span className="text-sm text-muted">In since {since}</span>}
      <Note msg={msg} />
    </div>
  );
}

const PROFILE_FIELDS: [string, string][] = [
  ['mobile', 'Mobile'],
  ['personalEmail', 'Personal email'],
  ['addressStreet', 'Address'],
  ['addressCity', 'City'],
  ['addressState', 'State'],
  ['addressPincode', 'PIN code'],
  ['emergencyContact', 'Emergency contact'],
  ['emergencyPhone', 'Emergency phone'],
  ['bloodGroup', 'Blood group'],
  ['pan', 'PAN'],
  ['uan', 'UAN (PF)'],
  ['ifsc', 'IFSC'],
  ['bankAccount', 'Salary account no. (blank keeps it)'],
];

export function MyProfileForm({ appHref, initial }: { appHref: string; initial: Record<string, string> }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="grid gap-3 p-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await updateMyProfile(appHref, v);
          setMsg(r.ok ? { ok: true, text: r.message ?? 'Saved' } : { ok: false, text: r.error });
          if (r.ok) router.refresh();
        });
      }}
    >
      {PROFILE_FIELDS.map(([k, label]) => (
        <label key={k} className="block text-sm">
          <span className="block text-xs text-muted">{label}</span>
          <input className="field-input w-full" value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} autoComplete="off" />
        </label>
      ))}
      <div className="flex items-center gap-3 sm:col-span-2">
        <button className="btn-primary" disabled={pending}>
          {pending ? 'Saving…' : 'Save my details'}
        </button>
        <Note msg={msg} />
      </div>
    </form>
  );
}

export function AppraisalAnswers({ appHref, id, role, initial }: { appHref: string; id: string; role: 'self' | 'manager'; initial: { employeeAnswers: string; feedbackOnManager: string; managerAnswers: string; privateNotes: string; selfRating: number; managerRating: number; status: string } }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = (status?: string) =>
    start(async () => {
      const r = await saveAppraisalAnswers(appHref, id, role === 'self' ? { employeeAnswers: v.employeeAnswers, feedbackOnManager: v.feedbackOnManager, selfRating: v.selfRating || undefined, status } : { managerAnswers: v.managerAnswers, privateNotes: v.privateNotes, managerRating: v.managerRating || undefined, status });
      setMsg(r.ok ? { ok: true, text: r.message ?? 'Saved' } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  const area = (k: 'employeeAnswers' | 'feedbackOnManager' | 'managerAnswers' | 'privateNotes', label: string, hint?: string) => (
    <label className="block text-sm">
      <span className="block font-medium">{label}</span>
      {hint && <span className="block text-xs text-muted">{hint}</span>}
      <textarea className="field-input mt-1 w-full" rows={7} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
    </label>
  );
  const rating = (k: 'selfRating' | 'managerRating', label: string) => (
    <label className="text-sm">
      {label}{' '}
      <select className="field-input w-auto" value={v[k] || ''} onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })}>
        <option value="">—</option>
        {[1, 2, 3, 4, 5].map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="space-y-3 p-4">
      {role === 'self' ? (
        <>
          {area('employeeAnswers', 'Your self-assessment')}
          {area('feedbackOnManager', 'Feedback on your manager', 'Your manager sees this with your appraisal.')}
          {rating('selfRating', 'Your rating (1–5)')}
        </>
      ) : (
        <>
          {initial.employeeAnswers && (
            <div className="rounded-lg bg-el-tint/40 p-3 text-sm">
              <p className="font-medium">Their self-assessment</p>
              <p className="whitespace-pre-line text-xs">{initial.employeeAnswers}</p>
              {initial.feedbackOnManager && (
                <>
                  <p className="mt-2 font-medium">Their feedback on you</p>
                  <p className="whitespace-pre-line text-xs">{initial.feedbackOnManager}</p>
                </>
              )}
            </div>
          )}
          {area('managerAnswers', 'Your assessment', 'The employee sees this once the appraisal is completed.')}
          {area('privateNotes', 'Private notes', 'Only managers and HR see these, never the employee.')}
          {rating('managerRating', 'Your rating (1–5)')}
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary" disabled={pending} onClick={() => save()}>
          Save draft
        </button>
        {role === 'self' && initial.status === 'Self Review' && (
          <button type="button" className="btn-primary" disabled={pending} onClick={() => save('Manager Review')}>
            Send to my manager
          </button>
        )}
        {role === 'manager' && initial.status !== 'Completed' && (
          <button type="button" className="btn-primary" disabled={pending} onClick={() => save('Completed')}>
            Complete appraisal
          </button>
        )}
        <Note msg={msg} />
      </div>
    </div>
  );
}

export function NewPayRun({ appHref, departments, jobs, month }: { appHref: string; departments: { id: string; name: string }[]; jobs: { id: string; name: string }[]; month: string }) {
  const router = useRouter();
  const [v, setV] = useState({ month, runType: 'Regular', department: '', jobPosition: '', structureType: '', payDate: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-wrap items-end gap-2 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await newPayRun(appHref, v);
          setMsg(r.ok ? { ok: true, text: r.message ?? 'Done' } : { ok: false, text: r.error });
          if (r.ok && 'id' in r && r.id) router.push(`${appHref}/PayrollRun/${r.id}`);
        });
      }}
    >
      <label className="text-sm">
        <span className="block text-xs text-muted">Month</span>
        <input type="month" className="field-input" value={v.month} onChange={(e) => setV({ ...v, month: e.target.value })} required />
      </label>
      <label className="text-sm" title="Regular pays the month’s salary, once per employee. Off-cycle pays only waiting inputs and expense claims, such as a bonus or arrears.">
        <span className="block text-xs text-muted">Run type</span>
        <select className="field-input" value={v.runType} onChange={(e) => setV({ ...v, runType: e.target.value })}>
          <option value="Regular">Regular (salary)</option>
          <option value="Off-cycle">Off-cycle (bonus, arrears)</option>
        </select>
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">Department</span>
        <select className="field-input" value={v.department} onChange={(e) => setV({ ...v, department: e.target.value })}>
          <option value="">Everyone</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">Job position</span>
        <select className="field-input" value={v.jobPosition} onChange={(e) => setV({ ...v, jobPosition: e.target.value })}>
          <option value="">Any</option>
          {jobs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">Structure type</span>
        <select className="field-input" value={v.structureType} onChange={(e) => setV({ ...v, structureType: e.target.value })}>
          <option value="">Any</option>
          {['Employee', 'Worker', 'Intern', 'Consultant'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="block text-xs text-muted">Pay date</span>
        <input type="date" className="field-input" value={v.payDate} onChange={(e) => setV({ ...v, payDate: e.target.value })} />
      </label>
      <button className="btn-primary" disabled={pending}>
        {pending ? 'Computing payslips…' : 'New pay run'}
      </button>
      <Note msg={msg} />
    </form>
  );
}
