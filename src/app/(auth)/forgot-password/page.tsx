import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { emailConfigured } from '@/lib/automation/senders';
import { resetCodeEmail } from '@/lib/auth/password-reset';
import { CodeForm, ForgotForm } from './forgot-form';

export const metadata: Metadata = { title: 'Forgot password' };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Forgot your password?</h1>
      <Suspense fallback={<div className="mt-8 h-40 animate-pulse rounded-lg bg-gray-50" />}>
        <Body />
      </Suspense>
    </>
  );
}

async function Body() {
  // Read at request time: whether email is set up is a server setting, not part of the build.
  await connection();
  // Without an email service a reset link can't reach anyone (in development it goes to the server log).
  if (!emailConfigured() && process.env.NODE_ENV === 'production') {
    return (
      <>
        <p className="mt-3 text-sm text-gray-700">Password reset by email isn&apos;t switched on yet. Ask your administrator to set a new password for you in Settings → Users.</p>
        <p className="mt-6 text-center text-sm text-muted">
          <Link href="/login" className="font-medium text-gray-900 hover:underline">
            Back to sign in
          </Link>
        </p>
      </>
    );
  }
  const email = await resetCodeEmail();
  if (email) {
    return (
      <>
        <p className="mt-1 text-sm text-muted">
          If <b className="break-all font-medium text-slate-900">{email}</b> has an account, we sent it an email. Type the 6-digit code from it here, or open the link in it.
        </p>
        <CodeForm email={email} />
      </>
    );
  }
  return (
    <>
      <p className="mt-1 text-sm text-muted">Enter the email you sign in with. We will send you a code and a link to choose a new one.</p>
      <ForgotForm />
    </>
  );
}
