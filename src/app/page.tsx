import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { UserMenu } from '@/components/user-menu';
import { requireUser } from '@/lib/auth/current';
import { listApps } from '@/lib/metadata/queries';

/** There is one app, so the home address opens it straight away. */
export default function Home() {
  return (
    <div className="min-h-screen">
      <Suspense fallback={<div className="h-16 bg-slate-950" />}>
        <OpenApp />
      </Suspense>
    </div>
  );
}

async function OpenApp() {
  const cu = await requireUser();
  const allowed = new Set(cu.profile?.appAccess || []);
  const app = (await listApps(cu.org.id)).find((a) => allowed.has(a.apiName));
  if (app) redirect(`/app/${app.apiName}`);
  return (
    <>
      <header className="flex h-16 items-center justify-end bg-slate-950 px-6 text-white">
        <UserMenu name={cu.user.name} email={cu.user.email} />
      </header>
      <p className="card mx-auto mt-10 max-w-lg p-8 text-center text-muted">Your profile doesn&apos;t give you access to Vinnora CRM yet. Ask your administrator.</p>
    </>
  );
}
