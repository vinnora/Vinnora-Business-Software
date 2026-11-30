import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage(props: PageProps<'/login'>) {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
      <p className="mt-1 text-sm text-muted">Sign in to your workspace.</p>
      <Suspense>
        <LoginFormWithNext searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function LoginFormWithNext({ searchParams }: { searchParams: PageProps<'/login'>['searchParams'] }) {
  const next = (await searchParams).next;
  return <LoginForm next={typeof next === 'string' ? next : ''} />;
}
