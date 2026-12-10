import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { ResetForm } from './reset-form';

export const metadata: Metadata = { title: 'Choose a new password' };

export default function ResetPasswordPage(props: PageProps<'/reset-password'>) {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mt-1 text-sm text-muted">The link from your email works for one hour, once.</p>
      <Suspense>
        <WithToken searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function WithToken({ searchParams }: { searchParams: PageProps<'/reset-password'>['searchParams'] }) {
  const token = (await searchParams).token;
  if (typeof token !== 'string' || !token) {
    return (
      <p className="mt-8 text-sm text-muted">
        This page needs the link from your email.{' '}
        <Link href="/forgot-password" className="font-medium text-slate-900 underline">
          Ask for a new link
        </Link>
        .
      </p>
    );
  }
  return <ResetForm token={token} />;
}
