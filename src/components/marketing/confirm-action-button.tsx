'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { ActionResult } from '@/lib/sales/actions';

/** ActionButton (sales-buttons) that asks first: runs the bound server action only after the person confirms. */
export function ConfirmActionButton({ action, label, busy, confirm, title, primary }: { action: () => Promise<ActionResult>; label: string; busy: string; confirm: string; title?: string; primary?: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        className={primary ? 'btn-primary' : 'btn-secondary'}
        disabled={pending}
        title={title}
        onClick={() => {
          if (!window.confirm(confirm)) return;
          start(async () => {
            setMsg(null);
            const r = await action();
            if (!r.ok) return setMsg({ ok: false, text: r.error });
            if (r.href) router.push(r.href);
            else {
              setMsg({ ok: true, text: r.message ?? 'Done' });
              router.refresh();
            }
          });
        }}
      >
        {pending ? busy : label}
      </button>
      {msg && (
        <span role="status" className={`mt-1 max-w-64 text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {msg.text}
        </span>
      )}
    </span>
  );
}
