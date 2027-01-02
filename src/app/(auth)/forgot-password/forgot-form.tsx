'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { otherResetEmail, requestPasswordReset, submitResetCode } from '@/lib/auth/actions';

const Problem = ({ text }: { text?: string }) =>
  text ? (
    <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      {text}
    </p>
  ) : null;

const LINK = 'font-medium text-slate-900 underline-offset-2 hover:underline';

export function ForgotForm() {
  const [state, action, pending] = useActionState(requestPasswordReset, undefined);
  return (
    <form action={action} className="mt-5 space-y-4">
      <Problem text={state?.error} />
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Work email</span>
        <input className="field-input" type="email" name="email" autoComplete="email" required defaultValue={state?.fields?.email} />
      </label>
      <button className="btn-primary w-full !bg-slate-900" disabled={pending}>
        {pending ? 'Sending…' : 'Email me a code'}
      </button>
      <p className="text-center text-sm text-muted">
        Remembered it?{' '}
        <Link href="/login" className={LINK}>
          Back to sign in
        </Link>
      </p>
    </form>
  );
}

/** Shown once the email is on its way. */
export function CodeForm({ email }: { email: string }) {
  const [state, action, pending] = useActionState(submitResetCode, undefined);
  const [again, resend, sending] = useActionState(requestPasswordReset, undefined);
  return (
    <div className="mt-5 space-y-4">
      <form action={action} className="space-y-4">
        <Problem text={again?.error ?? state?.error} />
        {again?.message && !state?.error && (
          <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            Sent again. Only the newest code works.
          </p>
        )}
        <label className="block">
          <span className="mb-1 block text-sm font-medium">6-digit code</span>
          <input className="field-input font-mono tracking-widest" name="code" required autoFocus autoComplete="one-time-code" inputMode="numeric" maxLength={7} />
          <span className="mt-1 block text-xs text-muted">The code works for 10 minutes. Look in your spam folder too.</span>
        </label>
        <button className="btn-primary w-full !bg-slate-900" disabled={pending}>
          {pending ? 'Checking…' : 'Continue'}
        </button>
      </form>
      <div className="flex justify-center gap-4 text-sm">
        <form action={resend}>
          <input type="hidden" name="email" value={email} />
          <button className={LINK} disabled={sending}>
            {sending ? 'Sending…' : 'Send again'}
          </button>
        </form>
        <form action={otherResetEmail}>
          <button className={LINK}>Use another email</button>
        </form>
      </div>
      <p className="text-center text-sm text-muted">
        <Link href="/login" className={LINK}>
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
