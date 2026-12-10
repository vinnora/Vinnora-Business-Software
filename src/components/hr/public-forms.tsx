'use client';

/**
 * Forms on the People pages opened without signing in: applying for a job, booking an interview,
 * choosing and signing an offer, the attendance kiosk, 360° feedback, signing a document and the
 * new joiner's welcome form.
 */
import { useEffect, useRef, useState, useTransition } from 'react';
import { SignaturePad } from '@/components/sales/quote-acceptance';
import { STATES, formatINR } from '@/lib/india';
import { applyForJob, bookMyInterview, declineOffer, giveFeedback, kioskCheck, previewOffer, signDocument, signOffer, submitWelcome } from '@/lib/hr/public-actions';

type Msg = { ok: boolean; text: string } | null;
const inr = (n: number) => formatINR(n);

function Done({ text }: { text: string }) {
  return (
    <div role="status" className="rounded-lg bg-emerald-50 p-5 text-center text-emerald-800">
      {text}
    </div>
  );
}
function Err({ msg }: { msg: Msg }) {
  return msg && !msg.ok ? (
    <p role="alert" className="text-sm text-red-700">
      {msg.text}
    </p>
  ) : null;
}

export interface Question {
  key: string;
  text: string;
  kind: string;
  options: string[];
}

export function ApplyForm({ token, jobId, questions, source }: { token: string; jobId: string; questions: Question[]; source: string }) {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  if (msg?.ok) return <Done text={msg.text} />;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        start(async () => {
          const r = await applyForJob(token, jobId, fd);
          setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
        });
      }}
    >
      <input type="hidden" name="source" value={source} />
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          Full name *<input name="name" required className="field-input mt-1 w-full" autoComplete="name" />
        </label>
        <label className="block text-sm">
          Email *<input name="email" type="email" required className="field-input mt-1 w-full" autoComplete="email" />
        </label>
        <label className="block text-sm">
          Mobile
          <input name="mobile" className="field-input mt-1 w-full" autoComplete="tel" />
        </label>
        <label className="block text-sm">
          City
          <input name="city" className="field-input mt-1 w-full" />
        </label>
        <label className="block text-sm">
          Experience (years)
          <input name="experienceYears" type="number" min={0} step="0.5" className="field-input mt-1 w-full" />
        </label>
        <label className="block text-sm">
          LinkedIn
          <input name="linkedin" type="url" placeholder="https://linkedin.com/in/…" className="field-input mt-1 w-full" />
        </label>
      </div>
      {questions.map((q) => (
        <label key={q.key} className="block text-sm">
          {q.text}
          {q.kind === 'text' ? (
            <textarea name={q.key} rows={3} className="field-input mt-1 w-full" />
          ) : q.options.length ? (
            <select name={q.key} className="field-input mt-1 w-full" required defaultValue="">
              <option value="" disabled>
                Choose…
              </option>
              {q.options.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          ) : (
            <input name={q.key} type={q.kind === 'number' ? 'number' : 'text'} step="any" className="field-input mt-1 w-full" required />
          )}
        </label>
      ))}
      <label className="block text-sm">
        Resume (PDF, Word or image, up to 5 MB)
        <input name="resume" type="file" accept=".pdf,.doc,.docx,image/*" className="mt-1 block w-full text-sm" />
      </label>
      <Err msg={msg} />
      <button className="btn-primary w-full sm:w-auto" disabled={pending}>
        {pending ? 'Sending…' : 'Apply'}
      </button>
    </form>
  );
}

export function BookInterview({ token, slots }: { token: string; slots: { iso: string; day: string; label: string; time: string }[] }) {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  if (msg?.ok) return <Done text={msg.text} />;
  const days = [...new Set(slots.map((s) => s.day))];
  return (
    <div className="space-y-4">
      {days.map((d) => (
        <div key={d}>
          <p className="mb-1 text-sm font-medium">{slots.find((s) => s.day === d)?.label}</p>
          <div className="flex flex-wrap gap-2">
            {slots
              .filter((s) => s.day === d)
              .map((s) => (
                <button
                  key={s.iso}
                  type="button"
                  className="btn-secondary"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const r = await bookMyInterview(token, s.iso);
                      setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
                    })
                  }
                >
                  {s.time}
                </button>
              ))}
          </div>
        </div>
      ))}
      {!slots.length && <p className="text-sm text-gray-600">No free times in the next two weeks. We will contact you.</p>}
      <Err msg={msg} />
    </div>
  );
}

export interface OfferCar {
  id: string;
  name: string;
  lease: number;
  perquisite: number;
}
type Sim = Awaited<ReturnType<typeof previewOffer>>;

export function OfferConfigurator({ token, cars, initial, ctc }: { token: string; cars: OfferCar[]; initial: NonNullable<Sim>; ctc: number }) {
  const [choice, setChoice] = useState<{ meal: boolean; mobile: boolean; extraLeave: number; car: string }>({ meal: false, mobile: false, extraLeave: 0, car: '' });
  const [sim, setSim] = useState<NonNullable<Sim>>(initial);
  const [name, setName] = useState('');
  const [sig, setSig] = useState('');
  const [agree, setAgree] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let live = true;
    previewOffer(token, choice).then((s) => {
      if (live && s) setSim(s);
    });
    return () => {
      live = false;
    };
  }, [token, choice]);
  if (msg?.ok) return <Done text={msg.text} />;
  const rows: [string, number][] = [
    ['Monthly wage', sim.wage],
    ['Benefits', sim.benefits],
    ['PF (your 12%)', -sim.pf],
    ['ESI', -sim.esi],
    ['Professional tax', -sim.pt],
    ['Income tax (estimate)', -sim.tds],
  ];
  return (
    <div className="space-y-5">
      <section>
        <h2 className="mb-2 font-semibold">Choose your package</h2>
        <p className="text-sm text-gray-600">Your yearly cost to the company is {inr(ctc)}. Benefits and a car come out of it; the rest is paid as salary.</p>
        <div className="mt-3 space-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={choice.meal} onChange={(e) => setChoice({ ...choice, meal: e.target.checked })} /> Meal card, ₹2,200 a month (tax-saving)
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={choice.mobile} onChange={(e) => setChoice({ ...choice, mobile: e.target.checked })} /> Mobile & internet, ₹1,000 a month
          </label>
          <label className="flex items-center gap-2">
            Extra days off a year
            <select className="field-input w-auto" value={choice.extraLeave} onChange={(e) => setChoice({ ...choice, extraLeave: Number(e.target.value) })}>
              {[0, 1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <span className="text-xs text-gray-500">each costs a day’s wage</span>
          </label>
          {cars.length > 0 && (
            <label className="block">
              Company car
              <select className="field-input mt-1 w-full" value={choice.car} onChange={(e) => setChoice({ ...choice, car: e.target.value })}>
                <option value="">No car</option>
                {cars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.lease ? ` · ${inr(c.lease)}/month from your CTC` : ''} · taxable value {inr(c.perquisite)}/month
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </section>
      <section className="rounded-lg bg-gray-50 p-4 text-sm">
        {rows.map(([k, n]) => (
          <div key={k} className="flex justify-between">
            <span className="text-gray-600">{k}</span>
            <span>{n < 0 ? `− ${inr(-n)}` : inr(n)}</span>
          </div>
        ))}
        <div className="mt-2 flex justify-between border-t pt-2 text-base font-semibold">
          <span>Take-home each month</span>
          <span>{inr(sim.net)}</span>
        </div>
        <p className="mt-1 text-xs text-gray-500">
          Estimate under the new tax regime. Cost to company {inr(sim.costYearly + sim.car * 12)} a year{sim.car ? ` including the car lease of ${inr(sim.car)}/month` : ''}.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">Accept and sign</h2>
        <label className="block text-sm">
          Your full name
          <input className="field-input mt-1 w-full" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </label>
        <SignaturePad onChange={setSig} />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I accept this offer with the package above.
        </label>
        <Err msg={msg} />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await signOffer(token, { name, signature: sig, agree, choice });
                setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
              })
            }
          >
            {pending ? 'Signing…' : 'Accept and sign'}
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={pending}
            onClick={() => {
              const why = window.prompt('Sorry to hear that. Would you tell us why? (optional)');
              if (why === null) return;
              start(async () => {
                const r = await declineOffer(token, why);
                setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
              });
            }}
          >
            Decline
          </button>
        </div>
      </section>
    </div>
  );
}

export function KioskPad({ token, orgName }: { token: string; orgName: string }) {
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const [now, setNow] = useState('');
  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
    tick();
    const t = setInterval(tick, 10000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 6000);
    return () => clearTimeout(t);
  }, [msg]);
  const press = (d: string) => setPin((p) => (d === '⌫' ? p.slice(0, -1) : p.length < 6 ? p + d : p));
  return (
    <div className="mx-auto max-w-sm space-y-4 text-center">
      <p className="text-sm text-gray-500">{orgName}</p>
      <p className="text-5xl font-semibold tabular-nums">{now}</p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await kioskCheck(token, code, pin);
            setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
            if (r.ok) {
              setCode('');
              setPin('');
            } else setPin('');
          });
        }}
      >
        <input className="field-input w-full text-center text-lg" placeholder="Employee ID or badge" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoFocus aria-label="Employee ID or badge" />
        <input className="field-input w-full text-center text-2xl tracking-[0.5em]" value={pin.replace(/./g, '•')} readOnly placeholder="PIN" aria-label="PIN" />
        <div className="grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0'].map((d) => (
            <button key={d} type="button" className="btn-secondary min-h-14 text-xl" onClick={() => press(d)}>
              {d}
            </button>
          ))}
          <button className="btn-primary min-h-14 text-lg" disabled={pending}>
            {pending ? 'Checking…' : 'OK'}
          </button>
        </div>
      </form>
      {msg && (
        <p role="status" className={`rounded-lg p-4 text-lg ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}

export function FeedbackForm({ token, questions }: { token: string; questions: string[] }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [rating, setRating] = useState(0);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  if (msg?.ok) return <Done text={msg.text} />;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await giveFeedback(token, { answers, rating: rating || undefined });
          setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
        });
      }}
    >
      {questions.map((q, i) => (
        <label key={q} className="block text-sm">
          {q}
          <textarea className="field-input mt-1 w-full" rows={4} value={answers[`q${i + 1}`] ?? ''} onChange={(e) => setAnswers({ ...answers, [`q${i + 1}`]: e.target.value })} />
        </label>
      ))}
      <div className="text-sm">
        Overall
        <div className="mt-1 flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" aria-label={`${n} of 5`} className={`text-2xl ${n <= rating ? 'text-amber-500' : 'text-gray-300'}`} onClick={() => setRating(n)}>
              ★
            </button>
          ))}
        </div>
      </div>
      <Err msg={msg} />
      <div className="flex gap-2">
        <button className="btn-primary" disabled={pending}>
          {pending ? 'Sending…' : 'Send feedback'}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={pending}
          onClick={() => {
            if (!window.confirm(Object.values(answers).some((a) => a.trim()) ? 'Skip this feedback? What you have typed will not be sent.' : 'Skip this feedback?')) return;
            start(async () => {
              const r = await giveFeedback(token, { answers: {}, decline: true });
              setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
            });
          }}
        >
          I’d rather not
        </button>
      </div>
    </form>
  );
}

export function SignForm({ token, defaultName }: { token: string; defaultName: string }) {
  const [name, setName] = useState(defaultName);
  const [sig, setSig] = useState('');
  const [agree, setAgree] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  if (msg?.ok) return <Done text={msg.text} />;
  return (
    <div className="space-y-2">
      <label className="block text-sm">
        Your full name
        <input className="field-input mt-1 w-full" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <SignaturePad onChange={setSig} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I have read the document and sign it.
      </label>
      <Err msg={msg} />
      <button
        type="button"
        className="btn-primary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await signDocument(token, { name, signature: sig, agree });
            setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
          })
        }
      >
        {pending ? 'Signing…' : 'Sign'}
      </button>
    </div>
  );
}

const WELCOME: [string, string, string?][] = [
  ['mobile', 'Mobile', 'tel'],
  ['personalEmail', 'Personal email', 'email'],
  ['dateOfBirth', 'Date of birth', 'date'],
  ['gender', 'Gender'],
  ['bloodGroup', 'Blood group'],
  ['addressStreet', 'Home address'],
  ['addressCity', 'City'],
  ['addressState', 'State'],
  ['addressPincode', 'PIN code'],
  ['emergencyContact', 'Emergency contact (name)'],
  ['emergencyPhone', 'Emergency phone', 'tel'],
  ['pan', 'PAN *'],
  ['aadhaar', 'Aadhaar'],
  ['uan', 'UAN (if you had PF before)'],
  ['bankAccount', 'Salary bank account no. *'],
  ['ifsc', 'IFSC *'],
];

const CHOICES: Record<string, string[]> = {
  gender: ['Female', 'Male', 'Other', 'Prefer not to say'],
  bloodGroup: ['A+', 'A−', 'B+', 'B−', 'AB+', 'AB−', 'O+', 'O−'],
  addressState: STATES.map((x) => x.name),
};

export function WelcomeForm({ token, initial }: { token: string; initial: Record<string, string> }) {
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  if (msg?.ok) return <Done text={msg.text} />;
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await submitWelcome(token, v);
          setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
        });
      }}
    >
      {WELCOME.map(([k, label, type]) => (
        <label key={k} className="block text-sm">
          {label}
          {CHOICES[k] ? (
            <select className="field-input mt-1 w-full" value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })}>
              <option value="" />
              {CHOICES[k].map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          ) : (
            <input className="field-input mt-1 w-full" type={type ?? 'text'} value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} autoComplete="off" />
          )}
        </label>
      ))}
      <div className="sm:col-span-2">
        <Err msg={msg} />
        <button className="btn-primary mt-2" disabled={pending}>
          {pending ? 'Sending…' : 'Send my details'}
        </button>
      </div>
    </form>
  );
}
