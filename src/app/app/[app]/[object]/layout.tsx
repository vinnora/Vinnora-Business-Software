import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import { homeAppFor, objectInApp } from '@/lib/app-scope';
import { canOpenApp, requireUser } from '@/lib/auth/current';
import { getApp, listApps } from '@/lib/metadata/queries';
import { describeObject } from '@/lib/metadata/describe';

/**
 * Each app shows only its own objects and the ones they connect to (see app-scope). A link to an
 * object the app doesn't show (from a lookup, a related list or an old bookmark) opens the same page
 * in the app that does.
 */
export default function ObjectLayout({ children, params }: LayoutProps<'/app/[app]/[object]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <ScopeGate params={params}>{children}</ScopeGate>
    </Suspense>
  );
}

async function ScopeGate({ children, params }: { children: React.ReactNode; params: Promise<{ app: string; object: string }> }) {
  const { app: appName, object } = await params;
  const cu = await requireUser();
  const [app, obj] = await Promise.all([getApp(cu.org.id, appName), describeObject(cu.org.id, object)]);
  if (!app || !obj || objectInApp(app, obj)) return children;

  const home = homeAppFor((await listApps(cu.org.id)).filter((a) => canOpenApp(cu, a.apiName)), obj);
  if (!home) notFound();
  const path = (await headers()).get('x-vinnora-path') || `/app/${appName}/${object}`;
  const prefix = `/app/${appName}/`;
  redirect(path.startsWith(prefix) ? `/app/${home.apiName}/${path.slice(prefix.length)}` : `/app/${home.apiName}/${obj.apiName}`);
}
