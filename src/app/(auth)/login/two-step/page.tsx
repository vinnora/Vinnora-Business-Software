import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { qrOf } from '@/lib/auth/qr';
import { pendingSecondStep } from '@/lib/auth/second-step';
import { CodeForm, FirstCodeForm } from './code-form';

export const metadata: Metadata = { title: 'Two-step sign-in' };

/** The step after the password: a code, or setting up the app that gives one. */
export default function TwoStepPage() {
  return (
    <Suspense>
      <Step />
    </Suspense>
  );
}

async function Step() {
  const p = await pendingSecondStep();
  if (!p) redirect('/login?error=code-expired');
  if (p.setup) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Set up two-step sign-in</h1>
        <p className="mt-1 text-sm text-muted">You can change your company’s setup, so a password alone isn’t enough. Signing in also takes a code from your phone.</p>
        <FirstCodeForm qr={await qrOf(p.setup, p.user.email)} secret={p.setup} />
      </>
    );
  }
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Enter your code</h1>
      <p className="mt-1 text-sm text-muted">Signing in as {p.user.email}</p>
      <CodeForm />
    </>
  );
}
