'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { resetPassword } from '@/lib/auth/actions';

export function ResetForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(resetPassword, undefined);
  return (
    <form action={action} className="mt-8 space-y-4">
      <input type="hidden" name="token" value={token} />
      {state?.error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}{' '}
          {state.error.includes('expired') && (
            <Link href="/forgot-password" className="font-medium underline">
              Get a new link
            </Link>
          )}
        </p>
      )}
      <label className="block">
        <span className="mb-1 block text-sm font-medium">New password</span>
        <input className="field-input" type="password" name="password" autoComplete="new-password" required minLength={8} />
        <span className="mt-1 block text-xs text-muted">At least 8 characters, or what your workspace&apos;s password policy asks for.</span>
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Type it again</span>
        <input className="field-input" type="password" name="confirm" autoComplete="new-password" required minLength={8} />
      </label>
      <button className="btn-primary w-full !bg-slate-900" disabled={pending}>
        {pending ? 'Saving…' : 'Set new password'}
      </button>
    </form>
  );
}
