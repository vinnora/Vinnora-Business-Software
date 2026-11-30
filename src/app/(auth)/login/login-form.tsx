'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { login } from '@/lib/auth/actions';

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(login, undefined);
  return (
    <form action={action} className="mt-8 space-y-4">
      <input type="hidden" name="next" value={next} />
      {state?.error && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Work email</span>
        <input className="field-input" type="email" name="email" autoComplete="email" required defaultValue={state?.fields?.email} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Password</span>
        <input className="field-input" type="password" name="password" autoComplete="current-password" required />
      </label>
      <button className="btn-primary w-full !bg-slate-900" disabled={pending}>
        {pending ? 'Signing in…' : 'Sign in'}
      </button>
      <p className="text-center text-sm text-muted">
        New to Vinnora?{' '}
        <Link href="/signup" className="font-medium text-slate-900 underline-offset-2 hover:underline">
          Create a workspace
        </Link>
      </p>
    </form>
  );
}
