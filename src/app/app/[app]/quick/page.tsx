import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { QuickAddForm } from '@/components/mobile/quick-add-form';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { describeObject } from '@/lib/metadata/describe';

export const metadata: Metadata = { title: 'Quick Add Enquiry' };

export default function QuickAddPage(props: PageProps<'/app/[app]/quick'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <QuickAdd {...props} />
    </Suspense>
  );
}

async function QuickAdd({ params }: PageProps<'/app/[app]/quick'>) {
  const { app } = await params;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Enquiry').create) redirect(`/app/${app}`);
  const obj = await describeObject(cu.org.id, 'Enquiry');
  const sources = (obj?.byApi.source?.settings.values ?? []).filter((v) => v.isActive !== false).map((v) => v.value);
  return (
    <div className="mx-auto max-w-md space-y-3">
      <h1 className="text-xl font-semibold">Quick Add Enquiry</h1>
      <QuickAddForm appHref={`/app/${app}`} sources={sources} />
    </div>
  );
}
