import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { ConfirmForm } from './confirm-form';

export const metadata: Metadata = { title: 'Confirm your email' };

/** The link asks for a click: mail scanners open links by themselves. */
export default function ConfirmEmailPage(props: PageProps<'/confirm-email'>) {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Confirm your email</h1>
      <p className="mt-1 text-sm text-muted">One click, then sign in with this address.</p>
      <Suspense>
        <WithToken searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function WithToken({ searchParams }: { searchParams: PageProps<'/confirm-email'>['searchParams'] }) {
  const token = (await searchParams).token;
  if (typeof token !== 'string' || !token) {
    return (
      <p className="mt-8 text-sm text-muted">
        This page needs the link from your email.{' '}
        <Link href="/login" className="font-medium text-slate-900 underline">
          Sign in
        </Link>{' '}
        to get a new one.
      </p>
    );
  }
  return <ConfirmForm token={token} />;
}
