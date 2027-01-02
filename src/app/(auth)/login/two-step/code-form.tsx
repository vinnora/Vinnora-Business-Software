'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';
import { RecoveryCodes, SetupKey } from '@/components/auth/recovery-codes';
import { confirmFirstCode, goOn, skipSetup, submitCode } from '@/lib/auth/second-step-actions';

function Problem({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      {text}
    </p>
  );
}

const OtherUser = () => (
  <p className="text-center text-sm text-muted">
    <Link href="/login" className="font-medium text-slate-900 underline-offset-2 hover:underline">
      Sign in as someone else
    </Link>
  </p>
);

export function CodeForm() {
  const [state, action, pending] = useActionState(submitCode, undefined);
  const [recovery, setRecovery] = useState(false);
  return (
    <div className="mt-5 space-y-4">
      <form action={action} className="space-y-4">
        <Problem text={state?.error} />
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{recovery ? 'Recovery code' : 'Code from your authenticator app'}</span>
          <input key={String(recovery)} className="field-input font-mono tracking-widest" name="code" required autoFocus autoComplete={recovery ? 'off' : 'one-time-code'} inputMode={recovery ? 'text' : 'numeric'} maxLength={recovery ? 20 : 7} />
          {recovery && <span className="mt-1 block text-xs text-muted">One of the codes you saved when you set this up. Each works once.</span>}
        </label>
        <button className="btn-primary w-full !bg-slate-900" disabled={pending}>
          {pending ? 'Checking…' : 'Sign in'}
        </button>
      </form>
      <button type="button" className="block w-full text-center text-sm font-medium underline-offset-2 hover:underline" onClick={() => setRecovery(!recovery)}>
        {recovery ? 'Use my authenticator app' : 'I don’t have my phone: use a recovery code'}
      </button>
      {recovery && <p className="text-center text-xs text-muted">No recovery codes either? Ask another administrator of your company to reset your two-step sign-in, or contact Vinnora.</p>}
      <OtherUser />
    </div>
  );
}

export function FirstCodeForm({ qr, secret }: { qr: string; secret: string }) {
  const [state, action, pending] = useActionState(confirmFirstCode, undefined);
  if (state?.codes) {
    return (
      <form action={goOn} className="mt-5 space-y-5">
        <input type="hidden" name="proof" value={state.proof} />
        <RecoveryCodes codes={state.codes} />
        <button className="btn-primary w-full !bg-slate-900">I have saved them, continue</button>
      </form>
    );
  }
  return (
    <div className="mt-5 space-y-4">
      <SetupKey qr={qr} secret={secret} />
      <form action={action} className="space-y-4">
        <Problem text={state?.error} />
        <label className="block">
          <span className="mb-1 block text-sm font-medium">6-digit code</span>
          <input className="field-input font-mono tracking-widest" name="code" required autoComplete="one-time-code" inputMode="numeric" maxLength={7} />
        </label>
        <button className="btn-primary w-full !bg-slate-900" disabled={pending}>
          {pending ? 'Checking…' : 'Turn on and sign in'}
        </button>
      </form>
      <form action={skipSetup} className="text-center">
        <button className="btn-secondary w-full">Skip for now</button>
        <p className="mt-1 text-xs text-muted">We’ll ask again the next time you sign in.</p>
      </form>
      <OtherUser />
    </div>
  );
}
