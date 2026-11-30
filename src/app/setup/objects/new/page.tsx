import { Suspense } from 'react';
import { ObjectForm } from '@/components/setup/object-form';
import { requireSetupAccess } from '@/lib/auth/current';
import { listApps } from '@/lib/metadata/queries';

export default function NewObjectPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">New Custom Object</h1>
        <p className="text-sm text-muted">After saving you can add fields, layouts and rules, exactly as for standard objects.</p>
      </div>
      <Suspense fallback={<div className="card h-96 animate-pulse" />}>
        <Form />
      </Suspense>
    </div>
  );
}

async function Form() {
  const cu = await requireSetupAccess();
  const apps = await listApps(cu.org.id);
  return <ObjectForm apps={apps.map((a) => ({ apiName: a.apiName, label: a.label }))} />;
}
