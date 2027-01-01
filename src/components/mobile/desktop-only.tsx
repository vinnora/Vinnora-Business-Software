import Link from 'next/link';
import { Monitor } from 'lucide-react';

/** What a phone shows in place of a page or tool that needs a larger screen. */
export function DesktopNote({ backHref, backLabel = 'Back' }: { backHref: string; backLabel?: string }) {
  return (
    <div className="card p-6 text-center desk:hidden" role="note">
      <Monitor className="mx-auto h-9 w-9 text-el" aria-hidden />
      <p className="mt-3 font-semibold">Open this on a computer</p>
      <p className="mt-1 text-sm text-muted">This page needs a larger screen. Sign in on a computer or tablet to use it.</p>
      <Link href={backHref} className="btn-primary mt-4">
        {backLabel}
      </Link>
    </div>
  );
}
