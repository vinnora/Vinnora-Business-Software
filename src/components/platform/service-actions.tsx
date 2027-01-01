'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { allowAddress, sendTestAlert, sendTestEmail } from '@/lib/ops/actions';

const ACTIONS = { alert: sendTestAlert, email: sendTestEmail };

function Run({ label, fn }: { label: string; fn: () => Promise<{ ok: boolean; message: string }> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [r, setR] = useState<{ ok: boolean; message: string } | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="btn-secondary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setR(await fn().catch(() => ({ ok: false, message: 'Something went wrong. Please try again.' })));
            router.refresh();
          })
        }
      >
        {pending ? 'Please wait…' : label}
      </button>
      {r && (
        <span role={r.ok ? 'status' : 'alert'} className={`text-sm ${r.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {r.message}
        </span>
      )}
    </span>
  );
}

export const TestButton = ({ kind, label }: { kind: keyof typeof ACTIONS; label: string }) => <Run label={label} fn={ACTIONS[kind]} />;
export const AllowButton = ({ email }: { email: string }) => <Run label="Allow again" fn={() => allowAddress(email)} />;
