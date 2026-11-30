'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { signup } from '@/lib/auth/actions';
import { STATES } from '@/lib/india';

export function SignupForm() {
  const [state, action, pending] = useActionState(signup, undefined);
  const f = state?.fields || {};
  return (
    <form action={action} className="mt-8 space-y-4">
      {state?.error && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Company name</span>
        <input className="field-input" name="company" required defaultValue={f.company} placeholder="Shree Ganesh Industries Pvt Ltd" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">State</span>
          <select className="field-input" name="state" required defaultValue={f.state || ''}>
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
          <input className="field-input uppercase" name="gstin" maxLength={15} defaultValue={f.gstin} placeholder="27ABCDE1234F1Z5" />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Your name</span>
        <input className="field-input" name="name" required autoComplete="name" defaultValue={f.name} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Work email</span>
        <input className="field-input" type="email" name="email" required autoComplete="email" defaultValue={f.email} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Password</span>
        <input className="field-input" type="password" name="password" required minLength={8} autoComplete="new-password" />
        <span className="mt-1 block text-xs text-muted">At least 8 characters.</span>
      </label>
      <button className="btn-primary w-full !bg-slate-900" disabled={pending}>
        {pending ? 'Setting up your workspace…' : 'Create workspace'}
      </button>
      <p className="text-center text-sm text-muted">
        Already have an account?{' '}
        <Link href="/login" className="font-medium text-slate-900 underline-offset-2 hover:underline">
          Sign in
        </Link>
      </p>
    </form>
  );
}
