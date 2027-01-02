'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { confirmEmail } from '@/lib/auth/actions';

export function ConfirmForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(confirmEmail, undefined);
  return (
    <form action={action} className="mt-5 space-y-4">
      <input type="hidden" name="token" value={token} />
      {state?.error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}{' '}
          <Link href="/login" className="font-medium underline">
            Sign in
          </Link>
        </p>
      )}
      <button className="btn-primary w-full !bg-slate-900" disabled={pending}>
        {pending ? 'Confirming…' : 'Confirm my email'}
      </button>
    </form>
  );
}
