import type { Metadata } from 'next';
import { Suspense } from 'react';
import { googleConfigured } from '@/lib/auth/google';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in' };

const NOTICES: Record<string, { tone: 'ok' | 'error'; text: string }> = {
  'created:1': { tone: 'ok', text: 'Your workspace is ready. We sent you an email: open the link in it to confirm your address, then sign in.' },
  'created:unsent': { tone: 'error', text: 'Your workspace is ready, but the email to confirm your address could not be sent. Sign in to get a new one.' },
  'confirmed:1': { tone: 'ok', text: 'Your email is confirmed. Sign in to start.' },
  'confirmed:changed': { tone: 'ok', text: 'Your email is changed. Sign in with the new one.' },
  'created:google': { tone: 'ok', text: 'Your workspace is ready. Continue with Google to start.' },
  'reset:1': { tone: 'ok', text: 'Your password has been changed. Sign in with the new one.' },
  'error:google-off': { tone: 'error', text: 'Google sign-in is not set up on this server.' },
  'error:google-cancelled': { tone: 'error', text: 'Google sign-in was cancelled.' },
  'error:google-connect': { tone: 'error', text: 'This email already has a Vinnora user. Sign in with your password once to connect Google. No password yet? Use “Forgot password?”.' },
  'error:google-failed': { tone: 'error', text: 'Google sign-in did not complete. Try again.' },
  'error:code-expired': { tone: 'error', text: 'That took too long. Sign in again.' },
  'error:network': { tone: 'error', text: 'Sign-in is not allowed from this network. Ask your administrator.' },
  'error:inactive': { tone: 'error', text: 'Your user has been deactivated. Ask your administrator.' },
};

export default function LoginPage(props: PageProps<'/login'>) {
  return (
    <div>
      {/* As tall as the pangolin that stands at its right (LoginForm). */}
      <div className="sm:flex sm:min-h-28 sm:flex-col sm:justify-end">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
        <p className="mt-1 text-sm text-muted">Sign in to your Vinnora workspace.</p>
      </div>
      <Suspense>
        <LoginFormWithNext searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function LoginFormWithNext({ searchParams }: { searchParams: PageProps<'/login'>['searchParams'] }) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const notice = NOTICES[`created:${one('created')}`] ?? NOTICES[`reset:${one('reset')}`] ?? NOTICES[`confirmed:${one('confirmed')}`] ?? NOTICES[`error:${one('error')}`] ?? null;
  return <LoginForm next={one('next')} notice={notice} googleEnabled={googleConfigured()} />;
}
