'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

/**
 * The one on/off switch used everywhere: green = Active, red = Inactive, with the word next to it so
 * the state never depends on colour alone.
 */
export function ActiveSwitch({
  checked,
  onChange,
  disabled,
  label,
  showLabel = true,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** What is being switched, for screen readers, e.g. the automation's name. */
  label?: string;
  showLabel?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label ? `${label}: ${checked ? 'Active' : 'Inactive'}` : checked ? 'Active' : 'Inactive'}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:opacity-60 ${
          checked ? 'bg-emerald-500' : 'bg-red-500'
        }`}
      >
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[1.375rem]' : 'left-0.5'}`} />
      </button>
      {showLabel && <span className={`w-14 text-xs font-semibold ${checked ? 'text-emerald-700' : 'text-red-700'}`}>{checked ? 'Active' : 'Inactive'}</span>}
    </span>
  );
}

type ToggleResult = { ok: true } | { ok: false; error: string };

/** ActiveSwitch that saves straight away through a server action, undoing itself if the save fails. */
export function StatusToggle({ isActive, action, label, disabled }: { isActive: boolean; action: (next: boolean) => Promise<ToggleResult>; label?: string; disabled?: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(isActive);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <ActiveSwitch
        checked={on}
        label={label}
        disabled={pending || disabled}
        onChange={(next) =>
          start(async () => {
            setOn(next);
            setError(null);
            const r = await action(next);
            if (!r.ok) {
              setOn(!next);
              setError(r.error);
            }
            router.refresh();
          })
        }
      />
      {error && (
        <span role="alert" className="max-w-xs text-right text-xs text-red-700">
          {error}
        </span>
      )}
    </span>
  );
}
