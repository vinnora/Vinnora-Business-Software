'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';
import { GoogleButton } from '@/components/auth/google-button';
import { Mascot, type MascotMood } from '@/components/auth/mascot';
import { login } from '@/lib/auth/actions';

export function LoginForm({ next, notice, googleEnabled }: { next: string; notice: { tone: 'ok' | 'error'; text: string } | null; googleEnabled: boolean }) {
  const [state, action, pending] = useActionState(login, undefined);
  // The pangolin follows the form: it asks for the email, looks away from the password, cheers while
  // signing in and shows "Oops" when sign-in fails, until the user types again.
  const [field, setField] = useState<'email' | 'password' | null>(null);
  const [seenError, setSeenError] = useState<typeof state>(undefined);
  const mood: MascotMood = pending ? 'working' : state?.error && seenError !== state ? 'oops' : field === 'password' ? 'peek' : field === 'email' ? 'email' : 'hello';
  const typed = () => setSeenError(state);
  return (
    <div className="relative mt-8 space-y-4">
      <Mascot mood={mood} className="pointer-events-auto absolute bottom-full right-0 -mb-3 hidden h-44 w-44 sm:block" />
      {notice && !state?.error && (
        <p role={notice.tone === 'ok' ? 'status' : 'alert'} className={`rounded-md border px-3 py-2 text-sm ${notice.tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'}`}>{notice.text}</p>
      )}
      {googleEnabled && (
        <>
          <GoogleButton label="Continue with Google" next={next} />
          <div className="flex items-center gap-3 text-xs uppercase tracking-wider text-muted">
            <span className="h-px flex-1 bg-gray-200" /> or <span className="h-px flex-1 bg-gray-200" />
          </div>
        </>
      )}
      <form action={action} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        {state?.error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
        <label className="block">
          <span className="mb-1 block text-sm font-medium">Work email</span>
          <input className="field-input" type="email" name="email" autoComplete="email" required defaultValue={state?.fields?.email} onFocus={() => setField('email')} onBlur={() => setField(null)} onInput={typed} />
        </label>
        <label className="block">
          <span className="mb-1 flex items-baseline justify-between text-sm font-medium">
            Password
            <Link href="/forgot-password" className="text-xs font-normal text-slate-700 underline-offset-2 hover:underline">
              Forgot password?
            </Link>
          </span>
          <input className="field-input" type="password" name="password" autoComplete="current-password" required onFocus={() => setField('password')} onBlur={() => setField(null)} onInput={typed} />
        </label>
        <button className="btn-primary w-full !bg-slate-900" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="text-center text-sm text-muted">
        New to Vinnora?{' '}
        <Link href="/signup" className="font-medium text-slate-900 underline-offset-2 hover:underline">
          Create a workspace
        </Link>{' '}
        ·{' '}
        <Link href="/pricing" className="font-medium text-slate-900 underline-offset-2 hover:underline">
          Apps &amp; pricing
        </Link>
      </p>
    </div>
  );
}
