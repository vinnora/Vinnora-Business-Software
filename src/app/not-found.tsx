import Link from 'next/link';
import { Pangolin } from '@/components/mascot/pangolin-mood';

/** Any address that doesn't exist, and records that were deleted or aren't shared with the user. */
export default function NotFound() {
  return (
    <main className="grid min-h-[70vh] place-items-center px-6 py-16 text-center">
      <div>
        <Pangolin mood="curious" size={180} />
        <h1 className="mt-4 text-2xl font-semibold tracking-tight">We looked everywhere</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted">This page isn&apos;t here. It may have been deleted, moved, or not shared with you.</p>
        <Link href="/" className="btn-primary mt-6">
          Back to Vinnora
        </Link>
      </div>
    </main>
  );
}
