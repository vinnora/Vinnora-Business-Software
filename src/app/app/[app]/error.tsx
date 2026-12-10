'use client'; // Error boundaries must be client components.

import { useEffect } from 'react';
import { Pangolin } from '@/components/mascot/pangolin-mood';

/** A page inside an app that failed to load: say so kindly and offer to try again. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="grid min-h-[60vh] place-items-center px-6 py-16 text-center">
      <div>
        <Pangolin mood="sad" size={170} />
        <h1 className="mt-4 text-xl font-semibold tracking-tight">Something went wrong</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted">This page didn&apos;t load. Your data is safe. Try again, and if it keeps happening, tell your administrator.</p>
        <button type="button" onClick={() => retry()} className="btn-primary mt-6">
          Try again
        </button>
      </div>
    </div>
  );
}
