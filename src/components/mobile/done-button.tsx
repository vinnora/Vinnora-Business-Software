'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Check } from 'lucide-react';
import { completeFollowUp } from '@/lib/crm/activity-actions';

export function DoneButton({ appHref, id }: { appHref: string; id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await completeFollowUp(appHref, id);
          if (r.ok) router.refresh();
          else window.alert(r.error);
        })
      }
      className="inline-flex h-10 items-center gap-1 rounded-lg border border-line bg-white px-3 text-sm font-medium text-gray-700 active:bg-gray-100"
    >
      <Check className="h-4 w-4" /> {pending ? '…' : 'Done'}
    </button>
  );
}
