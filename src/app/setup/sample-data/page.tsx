import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { SampleDataForm } from '@/components/setup/sample-data-form';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Sample Data' };

export default function SampleDataPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <SampleData />
    </Suspense>
  );
}

async function SampleData() {
  const cu = await requireSetupAccess();
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  const s = cu.org.settings?.sampleData;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Sample Data</h1>
        <p className="text-sm text-muted">Fill the workspace with example records to try things out, then remove them before you start real work.</p>
      </div>
      <SampleDataForm loaded={s?.ids?.length ?? 0} loadedAt={s?.loadedAt ?? null} businessType={cu.org.settings?.businessType ?? null} fleet={s?.fleet === true} />
    </div>
  );
}
