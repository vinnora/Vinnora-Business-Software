import { subscribedApps } from '@/lib/pricing';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { NavigationForm } from '@/components/setup/navigation-form';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { objectInApp, PAGE_LABELS, pageInApp } from '@/lib/app-scope';
import { listApps, listObjects } from '@/lib/metadata/queries';
import { currentSetupApp } from '@/lib/setup/current-app';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Navigation' };

export default function NavigationPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Navigation />
    </Suspense>
  );
}

/** Choose which tabs the current app's navigation bar shows, and their order. */
async function Navigation() {
  const cu = await requireSetupAccess();
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  const [appList, objs] = await Promise.all([listApps(cu.org.id), listObjects(cu.org.id)]);
  // The app the user is working in; other apps' tabs are changed from those apps.
  const current = await currentSetupApp(cu);
  const app = appList.find((a) => a.apiName === current?.apiName);
  if (!app) redirect('/setup');
  // Only what belongs in this app: its own objects and pages, the common ones and the objects its
  // records connect to (see app-scope). Tabs already in the app always stay available.
  const objOptions = objs
    .filter((o) => objectInApp(app, o, subscribedApps(cu.org.subscription)))
    .map((o) => ({ key: o.apiName, label: o.pluralLabel }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const pageOptions = Object.keys(PAGE_LABELS)
    .filter((k) => k !== 'home' && pageInApp(app, k, subscribedApps(cu.org.subscription)))
    .map((k) => ({ key: k, label: PAGE_LABELS[k] }));
  const options = [{ key: 'home', label: 'Home' }, ...objOptions, ...pageOptions];
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Navigation</h1>
        <p className="text-sm text-muted">Choose the tabs everyone sees across the top of {app.label}, and their order. Each app offers its own objects and pages, the ones common to every app, and the objects its records connect to. A tab can be in several apps; its records are the same everywhere.</p>
      </div>
      <NavigationForm key={app.id} apiName={app.apiName} initial={{ label: app.label, description: app.description ?? '', navItems: app.navItems.filter((k) => k !== 'reports') }} options={options} />
    </div>
  );
}
