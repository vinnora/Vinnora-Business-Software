'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { setAutomationActive } from '@/lib/automation/actions';

/** On/off switch on the automations list. */
export function AutomationToggle({ objectApi, id, isActive }: { objectApi: string; id: string; isActive: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(isActive);
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={on ? 'Turn automation off' : 'Turn automation on'}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const next = !on;
          setOn(next);
          const r = await setAutomationActive(objectApi, id, next);
          if (!r.ok) setOn(!next);
          router.refresh();
        })
      }
      className={`relative h-5 w-9 rounded-full transition ${on ? 'bg-[var(--el-primary)]' : 'bg-gray-300'} disabled:opacity-60`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[1.125rem]' : 'left-0.5'}`} />
    </button>
  );
}
