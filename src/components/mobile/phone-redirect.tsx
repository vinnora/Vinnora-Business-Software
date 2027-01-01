'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

/** Sends a phone on to the version of this page that suits it (a saved link to a board opens the list). Nothing on larger screens. */
export function PhoneRedirect({ to }: { to: string }) {
  const router = useRouter();
  const mark = useRef<HTMLSpanElement>(null);
  // The mark is drawn only on phones, so the stylesheet alone decides what a phone is.
  useEffect(() => {
    if (mark.current && getComputedStyle(mark.current).display !== 'none') router.replace(to);
  }, [router, to]);
  return <span ref={mark} className="block h-px desk:hidden" aria-hidden />;
}
