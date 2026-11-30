import Link from 'next/link';
import { Suspense } from 'react';
import { Boxes, Plus } from 'lucide-react';
import { requireSetupAccess } from '@/lib/auth/current';
import { listObjects } from '@/lib/metadata/queries';

export default function SetupHome() {
  return (
    <Suspense fallback={<div className="card h-48 animate-pulse" />}>
      <Home />
    </Suspense>
  );
}

async function Home() {
  const cu = await requireSetupAccess();
  const objs = await listObjects(cu.org.id);
  const custom = objs.filter((o) => o.isCustom).length;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-muted">Shape the CRM around how {cu.org.name} works.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Link href="/setup/objects" className="card p-5 transition hover:shadow-md">
          <Boxes className="h-6 w-6 text-el" />
          <h2 className="mt-3 font-semibold">Object Manager</h2>
          <p className="mt-1 text-sm text-muted">
            {objs.length} objects ({custom} custom). Add fields, edit dropdown values, design page layouts, record types and validation rules.
          </p>
        </Link>
        <Link href="/setup/objects/new" className="card p-5 transition hover:shadow-md">
          <Plus className="h-6 w-6 text-el" />
          <h2 className="mt-3 font-semibold">New Custom Object</h2>
          <p className="mt-1 text-sm text-muted">Track anything your business needs: vehicles, site surveys, tenders, shipments…</p>
        </Link>
      </div>
    </div>
  );
}
