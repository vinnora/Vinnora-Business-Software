'use client';

import Link from 'next/link';
import { useActionState, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { PlanCards, PlanSummary, TermToggle, type PlanValue } from '@/components/pricing/plan-picker';
import { signup } from '@/lib/auth/actions';
import { BUSINESS_PRESETS, BUSINESS_TYPES, type BusinessType } from '@/lib/crm/business-type';
import { STATES } from '@/lib/india';
import { INDUSTRIES } from '@/lib/industries';
import { quote, rupees } from '@/lib/pricing';

const STEPS = ['Your business', 'What you sell', 'Your plan'] as const;

interface Business {
  company: string;
  state: string;
  gstin: string;
  name: string;
  email: string;
  password: string;
}

export function SignupForm({ initialPlan, initialIndustry }: { initialPlan: PlanValue; initialIndustry: string }) {
  const [state, action, pending] = useActionState(signup, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const [step, setStep] = useState(0);
  const [biz, setBiz] = useState<Business>({ company: '', state: '', gstin: '', name: '', email: '', password: '' });
  const [industry, setIndustry] = useState(initialIndustry);
  const [sells, setSells] = useState<BusinessType | ''>('');
  const [plan, setPlan] = useState<PlanValue>(initialPlan);

  // A server error sends the person back to the step with the problem.
  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    if (state?.step !== undefined) setStep(state.step);
  }

  const next = () => {
    if (!formRef.current?.reportValidity()) return;
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const set = (k: keyof Business) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setBiz({ ...biz, [k]: e.target.value });
  const q = quote(plan.plan, plan.months);

  return (
    <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <form
        ref={formRef}
        action={action}
        className="min-w-0"
        onSubmit={(e) => {
          // Enter on an early step moves on instead of submitting.
          if (step < STEPS.length - 1) {
            e.preventDefault();
            next();
          }
        }}
      >
        <ol className="mb-6 flex flex-wrap items-center gap-2 text-sm">
          {STEPS.map((label, i) => (
            <li key={label} className="flex items-center gap-2">
              <button
                type="button"
                disabled={i > step}
                onClick={() => setStep(i)}
                aria-current={i === step ? 'step' : undefined}
                className={`flex items-center gap-2 rounded-full px-3 py-1 ${i === step ? 'bg-slate-900 text-white' : i < step ? 'bg-emerald-50 text-emerald-800' : 'bg-white text-muted'}`}
              >
                <span className={`grid h-5 w-5 place-items-center rounded-full text-xs font-semibold ${i === step ? 'bg-white text-slate-900' : i < step ? 'bg-emerald-600 text-white' : 'bg-gray-200'}`}>
                  {i < step ? <Check className="h-3 w-3" /> : i + 1}
                </span>
                {label}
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

        {/* Values of the steps not on screen still go with the form. */}
        {step !== 0 && (Object.keys(biz) as (keyof Business)[]).map((k) => <input key={k} type="hidden" name={k} value={biz[k]} />)}
        {step !== 1 && <input type="hidden" name="industry" value={industry} />}
        {step !== 1 && <input type="hidden" name="sells" value={sells} />}
        <input type="hidden" name="months" value={plan.months} />
        <input type="hidden" name="plan" value={plan.plan} />

        {step === 0 && (
          <section className="card space-y-4 p-6">
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Company name</span>
              <input className="field-input" name="company" required minLength={2} value={biz.company} onChange={set('company')} placeholder="Shree Ganesh Industries Pvt Ltd" />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-sm font-medium">State</span>
                <select className="field-input" name="state" required value={biz.state} onChange={set('state')}>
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
                <input className="field-input uppercase" name="gstin" maxLength={15} value={biz.gstin} onChange={set('gstin')} placeholder="27ABCDE1234F1Z5" />
              </label>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-sm font-medium">Your name</span>
                <input className="field-input" name="name" required minLength={2} autoComplete="name" value={biz.name} onChange={set('name')} />
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-medium">Work email</span>
                <input className="field-input" type="email" name="email" required autoComplete="email" value={biz.email} onChange={set('email')} />
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Password</span>
              <input className="field-input" type="password" name="password" required minLength={8} autoComplete="new-password" value={biz.password} onChange={set('password')} />
              <span className="mt-1 block text-xs text-muted">At least 8 characters.</span>
            </label>
          </section>
        )}

        {step === 1 && (
          <section className="space-y-5">
            <div className="card p-6">
              <h2 className="font-semibold">What do you sell?</h2>
              <p className="text-sm text-muted">Sets your deal stages, units, HSN or SAC codes and quotation terms. You can switch later in Settings.</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {BUSINESS_TYPES.map((t) => {
                  const p = BUSINESS_PRESETS[t];
                  return (
                    <label
                      key={t}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm transition ${sells === t ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900' : 'border-line hover:border-slate-400'}`}
                    >
                      <input type="radio" name="sells" value={t} required checked={sells === t} onChange={() => setSells(t)} className="mt-0.5 h-4 w-4 accent-slate-900" />
                      <span>
                        <span className="font-medium">{p.label}</span>
                        <span className="block text-xs text-muted">{p.hint}</span>
                        <span className="mt-1 block text-xs text-gray-600">{[...p.stages.open, p.stages.won[0]].join(' → ')}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="card p-6">
              <h2 className="font-semibold">What industry is your business in?</h2>
              <p className="text-sm text-muted">We switch on nothing without asking — but we will recommend the ready-made processes businesses like yours follow.</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {INDUSTRIES.map((ind) => (
                  <label
                    key={ind.key}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm transition ${industry === ind.key ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900' : 'border-line hover:border-slate-400'}`}
                  >
                    <input type="radio" name="industry" value={ind.key} required checked={industry === ind.key} onChange={() => setIndustry(ind.key)} className="mt-0.5 h-4 w-4 accent-slate-900" />
                    <span>
                      <span className="font-medium">{ind.label}</span>
                      <span className="block text-xs text-muted">{ind.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              {industry === 'banking' && (
                <p className="mt-3 rounded-lg bg-sky-50 p-3 text-xs text-sky-900">
                  Banking workspaces also get <strong>Bank Accounts</strong> and <strong>Transactions</strong> with a live balance, plus ready-made deposit and withdrawal alerts.
                </p>
              )}
            </div>

          </section>
        )}

        {step === 2 && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="font-semibold">Choose your plan</h2>
                <p className="text-sm text-muted">One price for the whole company, not per user. Start free and upgrade when you need to.</p>
              </div>
              <TermToggle value={plan} onChange={setPlan} />
            </div>
            <PlanCards value={plan} onChange={setPlan} />
            <div className="card p-5 text-sm">
              {q.total === 0 ? (
                <p>
                  <span className="font-semibold">{q.plan.name}</span>, free forever. No card needed.
                </p>
              ) : (
                <>
                  <p>
                    <span className="font-semibold">{q.plan.name}</span> for up to {q.plan.limits.users} users, billed {q.months === 1 ? 'monthly' : 'once a year'}.
                  </p>
                  <p className="mt-1 text-muted">
                    {rupees(q.totalWithGst)} including GST{q.termSaving > 0 ? ` · you save ${rupees(q.termSaving)} against monthly billing` : ''}.
                  </p>
                </>
              )}
            </div>
          </section>
        )}

        <div className="mt-6 flex items-center gap-3">
          {step > 0 && (
            <button type="button" className="btn-secondary" onClick={() => setStep(step - 1)}>
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
          )}
          {step < STEPS.length - 1 ? (
            <button type="button" className="btn-primary !bg-slate-900" onClick={next}>
              Continue <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button type="submit" className="btn-primary !bg-slate-900" disabled={pending}>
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
        <PlanSummary value={plan} onChange={setPlan} />
      </aside>
    </div>
  );
}
