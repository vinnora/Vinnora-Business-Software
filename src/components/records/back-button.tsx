'use client';

/**
 * Back from a record page: to the page the person came from (a list with its filters, a related
 * record, the dashboard) when they came from inside the app, else to the object's list.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';

export function BackButton({ listHref, listLabel }: { listHref: string; listLabel: string }) {
  const router = useRouter();
  return (
    <Link
      href={listHref}
      className="btn-ghost mt-1.5 shrink-0 !p-1.5"
      title="Back"
      aria-label={`Back (or to ${listLabel})`}
      onClick={(e) => {
        // A page opened in a new tab or from a link outside the app has nowhere to go back to.
        const cameFromApp = window.history.length > 1 && document.referrer.startsWith(window.location.origin);
        if (!cameFromApp || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        router.back();
      }}
    >
      <ArrowLeft className="h-5 w-5" />
    </Link>
  );
}
