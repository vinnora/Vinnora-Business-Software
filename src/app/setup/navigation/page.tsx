import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { NavigationForm } from '@/components/setup/navigation-form';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { listApps, listObjects } from '@/lib/metadata/queries';

export default function NavigationPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Navigation />
    </Suspense>
  );
}

/** Choose which tabs the app's navigation bar shows, and their order. */
async function Navigation() {
  const cu = await requireSetupAccess();
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  const [[app], objs] = await Promise.all([listApps(cu.org.id), listObjects(cu.org.id)]);
  if (!app) redirect('/setup');
  const options = [
    { key: 'home', label: 'Home' },
    ...objs.map((o) => ({ key: o.apiName, label: o.pluralLabel })).sort((a, b) => a.label.localeCompare(b.label)),
    { key: 'forecast', label: 'Forecast' },
    { key: 'reports', label: 'Reports' },
  ];
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Navigation</h1>
        <p className="text-sm text-muted">Choose the tabs everyone sees across the top of {app.label}, and their order.</p>
      </div>
      <NavigationForm apiName={app.apiName} initial={{ label: app.label, description: app.description ?? '', navItems: app.navItems }} options={options} />
    </div>
  );
}
