'use client';

import { useFormStatus } from 'react-dom';

/** A form submit button that is disabled and says "Saving…" while the form's action runs. */
export function SubmitButton({ children, className, busy = 'Saving…' }: { children: React.ReactNode; className?: string; busy?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? busy : children}
    </button>
  );
}
