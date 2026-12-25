import { Suspense } from 'react';
import { ObjectForm } from '@/components/setup/object-form';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { listApps } from '@/lib/metadata/queries';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'New Object' };

export default function NewObjectPage(props: PageProps<'/setup/objects/new'>) {
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">New Custom Object</h1>
        <p className="text-sm text-muted">After saving you can add fields, layouts and rules, exactly as for standard objects.</p>
      </div>
      <Suspense fallback={<div className="card h-96 animate-pulse" />}>
        <Form {...props} />
      </Suspense>
    </div>
  );
}

/** ?app=<apiName> ticks "add to app" for that app (used from a new app's getting-started panel). */
async function Form({ searchParams }: PageProps<'/setup/objects/new'>) {
  const sp = await searchParams;
  const cu = await requireDeveloperSetup();
  const apps = await listApps(cu.org.id);
  return <ObjectForm apps={apps.map((a) => ({ apiName: a.apiName, label: a.label }))} preselectApp={typeof sp.app === 'string' ? sp.app : undefined} />;
}
