'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { requestPasswordReset } from '@/lib/auth/actions';

export function ForgotForm() {
  const [state, action, pending] = useActionState(requestPasswordReset, undefined);
  return (
    <form action={action} className="mt-8 space-y-4">
      {state?.error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state?.message && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{state.message}</p>}
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Work email</span>
        <input className="field-input" type="email" name="email" autoComplete="email" required defaultValue={state?.fields?.email} />
      </label>
      <button className="btn-primary w-full !bg-slate-900" disabled={pending}>
        {pending ? 'Sending…' : state?.message ? 'Send again' : 'Email me a reset link'}
      </button>
      <p className="text-center text-sm text-muted">
        Remembered it?{' '}
        <Link href="/login" className="font-medium text-slate-900 underline-offset-2 hover:underline">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
