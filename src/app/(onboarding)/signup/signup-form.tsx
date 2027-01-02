'use client';

import Link from 'next/link';
import { useActionState, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, HelpCircle, Sparkles } from 'lucide-react';
import { GoogleButton } from '@/components/auth/google-button';
import { AppPicker, BundlePicker, PlanChoice, PlanSummary, TermToggle, type PlanValue } from '@/components/pricing/plan-picker';
import { APP_CATALOG } from '@/lib/app-catalog';
import { GOALS, suggestApps } from '@/lib/app-suggest';
import { signup } from '@/lib/auth/actions';
import { BUSINESS_PRESETS, BUSINESS_TYPES, type BusinessType } from '@/lib/crm/business-type';
import { STATES } from '@/lib/india';
import { INDUSTRIES } from '@/lib/industries';
import { normaliseApps, OFFERS, quote, rupees, TRIAL_DAYS } from '@/lib/pricing';

const STEPS = ['Your account', 'Your business', 'Apps & plan'] as const;

interface Fields {
  name: string;
  email: string;
  password: string;
  company: string;
  state: string;
  gstin: string;
}

const choice = (on: boolean) => `flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm transition ${on ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900' : 'border-line hover:border-slate-400'}`;

export function SignupForm({
  initialPlan,
  fromPricing,
  initialIndustry,
  google,
  googleEnabled,
  invite,
}: {
  initialPlan: PlanValue;
  fromPricing: boolean;
  initialIndustry: string;
  google: { email: string; name: string } | null;
  googleEnabled: boolean;
  /** The invitation code, while sign-up is by invitation only. */
  invite: string;
}) {
  const [state, action, pending] = useActionState(signup, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const [step, setStep] = useState(0);
  const [f, setF] = useState<Fields>({ name: google?.name ?? '', email: google?.email ?? '', password: '', company: '', state: '', gstin: '' });
  const [industry, setIndustry] = useState(initialIndustry);
  const [sells, setSells] = useState<BusinessType | ''>('');
  const [goals, setGoals] = useState<string[]>([]);
  const [unsure, setUnsure] = useState(false);
  const [plan, setPlan] = useState<PlanValue>(initialPlan.apps.length ? initialPlan : { ...initialPlan, apps: ['crm'] });
  // Once the person picks apps themselves, the suggestion no longer replaces their choice.
  const [picked, setPicked] = useState(fromPricing);

  // A server error sends the person back to the step with the problem.
  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    if (state?.step !== undefined) setStep(state.step);
  }

  const suggestion = suggestApps(unsure ? [] : goals, industry, sells);
  const go = (to: number) => {
    if (to === 2 && !picked) setPlan({ ...plan, apps: suggestion.apps });
    setStep(to);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const next = () => {
    if (!formRef.current?.reportValidity()) return;
    if (step === 1 && !goals.length && !unsure) {
      setUnsure(true);
    }
    go(Math.min(STEPS.length - 1, step + 1));
  };
  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const choose = (v: PlanValue) => {
    setPicked(true);
    setPlan(v);
  };
  const toggleGoal = (k: string) => {
    setUnsure(false);
    setGoals(goals.includes(k) ? goals.filter((g) => g !== k) : [...goals, k]);
  };
  const q = quote(plan);
  const withAddOns = quote({ ...plan, apps: normaliseApps([...new Set([...plan.apps, ...suggestion.addOns])]) });

  return (
    <div className="mt-4 grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <form
        ref={formRef}
        action={action}
        className="min-w-0"
        onSubmit={(e) => {
          // Enter on an early step moves on instead of submitting.
          if (step < STEPS.length - 1) {
            e.preventDefault();
            next();
            return;
          }
          // Only the Create button creates the workspace.
          const by = (e.nativeEvent as SubmitEvent).submitter;
          if (by && by.getAttribute('data-create') === null) e.preventDefault();
        }}
      >
        <ol className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          {STEPS.map((label, i) => (
            <li key={label} className="flex items-center gap-2">
              <button
                type="button"
                disabled={i > step}
                onClick={() => go(i)}
                aria-current={i === step ? 'step' : undefined}
                className={`flex items-center gap-2 rounded-full px-3 py-1 ${i === step ? 'bg-slate-900 text-white' : i < step ? 'bg-emerald-50 text-emerald-800' : 'bg-white text-muted'}`}
              >
                <span className={`grid h-5 w-5 place-items-center rounded-full text-xs font-semibold ${i === step ? 'bg-white text-slate-900' : i < step ? 'bg-emerald-600 text-white' : 'bg-gray-200'}`}>
                  {i < step ? <Check className="h-3 w-3" /> : i + 1}
                </span>
                {/* A phone has room for the name of the current step only. */}
                <span className={i === step ? undefined : 'sr-only sm:not-sr-only'}>{label}</span>
              </button>
              {i < STEPS.length - 1 && <span className="h-px w-6 bg-gray-300" aria-hidden />}
            </li>
          ))}
        </ol>

        {state?.error && (
          <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {state.error}
          </p>
        )}

        {/* Everything the server needs, whichever step is on screen. */}
        {(Object.keys(f) as (keyof Fields)[]).map((k) => (
          <input key={k} type="hidden" name={k} value={f[k]} />
        ))}
        <input type="hidden" name="invite" value={invite} />
        <input type="hidden" name="industry" value={industry} />
        <input type="hidden" name="sells" value={sells} />
        <input type="hidden" name="apps" value={plan.apps.join(',')} />
        <input type="hidden" name="months" value={plan.months} />
        <input type="hidden" name="plan" value={plan.plan} />
        <input type="hidden" name="users" value={plan.users} />

        {step === 0 && (
          <section className="card space-y-4 p-4 sm:p-6">
            {google ? (
              <p className="flex items-center gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
                <Check className="h-4 w-4 shrink-0" /> Signed up with Google as <strong>{google.email}</strong>. No password needed: you will sign in with Google.
              </p>
            ) : (
              googleEnabled && (
                <>
                  <GoogleButton label="Sign up with Google" next="" />
                  <div className="flex items-center gap-3 text-xs uppercase tracking-wider text-muted">
                    <span className="h-px flex-1 bg-gray-200" /> or with your email <span className="h-px flex-1 bg-gray-200" />
                  </div>
                </>
              )
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-sm font-medium">Your name</span>
                <input className="field-input" required minLength={2} autoComplete="name" value={f.name} onChange={set('name')} />
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-medium">Work email</span>
                <input className="field-input disabled:bg-gray-50" type="email" required autoComplete="email" value={f.email} onChange={set('email')} disabled={Boolean(google)} />
              </label>
            </div>
            {!google && (
              <label className="block">
                <span className="mb-1 block text-sm font-medium">Password</span>
                <input className="field-input" type="password" required minLength={8} autoComplete="new-password" value={f.password} onChange={set('password')} />
                <span className="mt-1 block text-xs text-muted">At least 8 characters.</span>
              </label>
            )}
          </section>
        )}

        {step === 1 && (
          <section className="space-y-5">
            <div className="card space-y-4 p-6">
              <h2 className="font-semibold">About your business</h2>
              <label className="block">
                <span className="mb-1 block text-sm font-medium">Company name</span>
                <input className="field-input" required minLength={2} value={f.company} onChange={set('company')} placeholder="Shree Ganesh Industries Pvt Ltd" />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-sm font-medium">State</span>
                  <select className="field-input" required value={f.state} onChange={set('state')}>
                    <option value="" disabled>
                      Choose…
                    </option>
                    {STATES.map((s) => (
                      <option key={s.code} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-sm font-medium">
                    GSTIN <span className="font-normal text-muted">(optional)</span>
                  </span>
                  <input className="field-input uppercase" maxLength={15} value={f.gstin} onChange={set('gstin')} placeholder="27ABCDE1234F1Z5" />
                </label>
              </div>
            </div>

            <div className="card p-6">
              <h2 className="font-semibold">What do you sell?</h2>
              <p className="text-sm text-muted">Sets your deal stages, units, HSN or SAC codes and quotation terms. You can switch later in Settings.</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {BUSINESS_TYPES.map((t) => {
                  const p = BUSINESS_PRESETS[t];
                  return (
                    <label key={t} className={choice(sells === t)}>
                      <input type="radio" name="sells-choice" value={t} required checked={sells === t} onChange={() => setSells(t)} className="mt-0.5 h-4 w-4 accent-slate-900" />
                      <span>
                        <span className="font-medium">{p.label}</span>
                        <span className="block text-xs text-muted">{p.hint}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="card p-6">
              <h2 className="font-semibold">What industry is your business in?</h2>
              <p className="text-sm text-muted">We recommend the apps and ready-made processes businesses like yours use.</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {INDUSTRIES.map((ind) => (
                  <label key={ind.key} className={choice(industry === ind.key)}>
                    <input type="radio" name="industry-choice" value={ind.key} required checked={industry === ind.key} onChange={() => setIndustry(ind.key)} className="mt-0.5 h-4 w-4 accent-slate-900" />
                    <span>
                      <span className="font-medium">{ind.label}</span>
                      <span className="block text-xs text-muted">{ind.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="card p-6">
              <h2 className="font-semibold">What do you want to manage in Vinnora?</h2>
              <p className="text-sm text-muted">Tick all that apply, or let us suggest.</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {GOALS.map((g) => (
                  <label key={g.key} className={choice(goals.includes(g.key) && !unsure)}>
                    <input type="checkbox" checked={goals.includes(g.key) && !unsure} onChange={() => toggleGoal(g.key)} className="mt-0.5 h-4 w-4 accent-slate-900" />
                    <span>
                      <span className="font-medium">{g.label}</span>
                      <span className="block text-xs text-muted">{APP_CATALOG[g.app].name}</span>
                    </span>
                  </label>
                ))}
                <label className={choice(unsure)}>
                  <input
                    type="checkbox"
                    checked={unsure}
                    onChange={() => {
                      setUnsure(!unsure);
                      setGoals([]);
                    }}
                    className="mt-0.5 h-4 w-4 accent-slate-900"
                  />
                  <span>
                    <span className="inline-flex items-center gap-1 font-medium">
                      <HelpCircle className="h-4 w-4" /> Not sure, suggest for me
                    </span>
                    <span className="block text-xs text-muted">From your industry and what you sell</span>
                  </span>
                </label>
              </div>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="space-y-6">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
              <p className="flex items-center gap-2 font-semibold text-emerald-900">
                <Sparkles className="h-4 w-4" /> Suggested for {f.company || 'you'}: {suggestion.apps.map((a) => `${APP_CATALOG[a].name} (${APP_CATALOG[a].subtitle})`).join(' + ')}
              </p>
              <p className="mt-1 text-sm text-emerald-900/80">{suggestion.reason}</p>
              {suggestion.addOns.length > 0 && plan.plan !== 'starter' && suggestion.addOns.some((a) => !plan.apps.includes(a)) && (
                <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-white/70 p-3 text-sm">
                  <span>
                    Add <strong>{suggestion.addOns.filter((a) => !plan.apps.includes(a)).map((a) => APP_CATALOG[a].name).join(' and ')}</strong>
: {withAddOns.plan.name} at {rupees(withAddOns.perMonth)} a month instead of {rupees(q.perMonth)}.
                  </span>
                  <button type="button" className="btn-secondary !py-1 text-xs" onClick={() => choose({ ...plan, apps: withAddOns.apps })}>
                    Add {suggestion.addOns.length > 1 ? 'them' : 'it'}
                  </button>
                </div>
              )}
              {picked && (
                <button type="button" className="mt-2 text-xs font-medium text-emerald-900 underline" onClick={() => setPlan({ ...plan, apps: suggestion.apps })}>
                  Use the suggestion
                </button>
              )}
            </div>

            <div>
              <h2 className="font-semibold">Pick a bundle</h2>
              <p className="text-sm text-muted">Any 2 apps or any 3 cost less together. Not clear which? Take All Apps, with every login free, or ask us.</p>
              <div className="mt-4">
                <BundlePicker value={plan} onChange={choose} />
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="font-semibold">Or choose your own apps</h2>
                  <p className="text-sm text-muted">{plan.plan === 'starter' ? 'The free plan has one app: pick it.' : 'Tick the apps you want. You can add more later from your Plan page.'}</p>
                </div>
                {plan.plan !== 'starter' && <TermToggle value={plan} onChange={choose} />}
              </div>
              <div className="mt-4">
                <AppPicker value={plan} onChange={choose} suggested={suggestion.apps} addOns={suggestion.addOns} />
              </div>
            </div>

            <div>
              <h2 className="font-semibold">Free or paid</h2>
              <p className="text-sm text-muted">Start free with one app, or try a paid plan free for {TRIAL_DAYS} days.</p>
              <div className="mt-4">
                <PlanChoice value={plan} onChange={choose} />
              </div>
            </div>

            <div className="card p-5 text-sm">
              {q.list === 0 ? (
                <p>
                  <span className="font-semibold">{q.plan.key === 'starter' ? 'Free' : q.plan.name}</span>, free for up to {q.plan.key === 'starter' ? 2 : q.users} users. No card needed.
                </p>
              ) : (
                <p>
                  <span className="font-semibold">{q.plan.name}</span> free for {TRIAL_DAYS} days. After that, billed {q.months === 1 ? 'monthly' : 'once a year'}: {rupees(q.totalWithGst)} including GST
                  {q.termSaving > 0 ? `, saving ${rupees(q.termSaving)} against monthly billing` : ''}
                  {q.offer ? `, with ${Math.round(OFFERS[q.offer].discount * 100)}% off your first year as a ${OFFERS[q.offer].label.toLowerCase()}` : ''}.
                </p>
              )}
              <p className="mt-1 text-muted">
                After creating your workspace you will sign in with {google ? 'Google' : 'your email and password'}
                {q.list > 0 ? `. Your apps are open straight away; pay by UPI, card or net banking any time in the ${TRIAL_DAYS} days` : ''}.
              </p>
            </div>
          </section>
        )}

        <div className="mt-6 flex items-center gap-3">
          {step > 0 && (
            <button type="button" className="btn-secondary" onClick={() => go(step - 1)}>
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
          )}
          {step < STEPS.length - 1 ? (
            // Keys: without them React turns this same button into "Create workspace" during the click, and the click submits the form.
            <button key="next" type="button" className="btn-primary !bg-slate-900" onClick={next}>
              {step === 1 ? 'See suggested apps' : 'Continue'} <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button key="create" type="submit" data-create className="btn-primary !bg-slate-900" disabled={pending}>
              {pending ? 'Setting up your workspace…' : 'Create workspace'}
            </button>
          )}
          <p className="ml-auto text-sm text-muted">
            Have an account?{' '}
            <Link href="/login" className="font-medium text-slate-900 underline-offset-2 hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </form>

      <aside className="lg:sticky lg:top-6 lg:self-start">
        {step === 2 ? (
          <PlanSummary value={plan} onChange={choose} />
        ) : (
          <div className="rounded-2xl border border-line bg-white p-5 text-sm shadow-sm">
            <h2 className="font-semibold">Six apps, one business</h2>
            <ul className="mt-3 space-y-2">
              {Object.values(APP_CATALOG).map((a) => (
                <li key={a.key}>
                  <span className="font-medium">{a.name}</span> <span className="text-muted">· {a.subtitle}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted">Tell us about your business and we will suggest where to start.</p>
          </div>
        )}
      </aside>
    </div>
  );
}
