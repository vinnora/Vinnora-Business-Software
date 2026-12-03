import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { NewAppForm } from '@/components/profile/forms';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';

export default function NewAppPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <NewApp />
    </Suspense>
  );
}

async function NewApp() {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/profile');
  return (
    <div className="space-y-4">
      <Link href="/profile/apps" className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> App Manager
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">Create New App</h1>
        <p className="text-sm text-muted">Just the basics. Objects, fields and rules are set up afterwards in Settings.</p>
      </div>
      <NewAppForm />
    </div>
  );
}
