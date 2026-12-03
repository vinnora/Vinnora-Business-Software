import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { AppForm } from '@/components/profile/forms';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { getApp, listObjects } from '@/lib/metadata/queries';

export default function AppPage(props: PageProps<'/profile/apps/[app]'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <App {...props} />
    </Suspense>
  );
}

async function App({ params }: PageProps<'/profile/apps/[app]'>) {
  const { app: apiName } = await params;
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/profile');
  const app = await getApp(cu.org.id, apiName);
  if (!app) notFound();
  const objs = await listObjects(cu.org.id);
  const options = [{ key: 'home', label: 'Home' }, ...objs.map((o) => ({ key: o.apiName, label: o.pluralLabel })), { key: 'reports', label: 'Reports' }];
  return (
    <div className="space-y-4">
      <Link href="/profile/apps" className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> App Manager
      </Link>
      <h1 className="text-2xl font-semibold">{app.label}</h1>
      <AppForm apiName={app.apiName} initial={{ label: app.label, description: app.description ?? '', element: app.element, navItems: app.navItems }} options={options} isStandard={app.isStandard} />
    </div>
  );
}
