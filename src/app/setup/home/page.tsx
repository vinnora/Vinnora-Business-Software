import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { requireSetupAccess } from '@/lib/auth/current';
import { currentSetupApp } from '@/lib/setup/current-app';

export const metadata: Metadata = { title: 'Home Dashboard' };

export default function HomeDashboardSetting() {
  return (
    <Suspense fallback={<div className="card h-32 animate-pulse" />}>
      <OpenHome />
    </Suspense>
  );
}

/** Settings → Home Dashboard: the dashboard is arranged on the app's Home itself, so open it there. */
async function OpenHome(): Promise<React.ReactNode> {
  const cu = await requireSetupAccess();
  const app = await currentSetupApp(cu);
  redirect(app ? `/app/${app.apiName}?customize=1` : '/setup');
}
