import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ElementIcon } from '@/components/icons';
import { UserMenu } from '@/components/user-menu';
import { APP_CATALOG, isAppKey } from '@/lib/app-catalog';
import { billingClosed, billingLocked, canOpenApp, requireUser } from '@/lib/auth/current';
import { elementOf } from '@/lib/elements';
import { CompanyBrand } from '@/components/shell/company-brand';
import { listApps } from '@/lib/metadata/queries';
import { SETUP_APP_COOKIE } from '@/lib/app-scope';
import { subscribedApps } from '@/lib/pricing';

/**
 * The home address opens the user's app straight away: the one they last worked in, else the first
 * app of the workspace's plan. The App Launcher (every app this user can open) shows at /?apps=1,
 * which is where the app switcher's "All apps" goes.
 */
export default function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <div className="min-h-screen">
      <Suspense fallback={<div className="h-16 bg-slate-950" />}>
        <Launcher searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Launcher({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const cu = await requireUser();
  // ?view: a locked workspace opened to read, from the link on the checkout page.
  if (billingLocked(cu) && (billingClosed(cu) || (await searchParams).view === undefined)) redirect('/profile/plan/checkout');
  const visible = (await listApps(cu.org.id)).filter((a) => canOpenApp(cu, a.apiName));
  if (visible.length === 1) redirect(`/app/${visible[0].apiName}`);
  if (visible.length > 1 && (await searchParams).apps === undefined) {
    const last = (await cookies()).get(SETUP_APP_COOKIE)?.value;
    // Subscribed apps come in the order of the catalogue; the admin's own apps after them.
    const first = subscribedApps(cu.org.subscription).map((k) => visible.find((a) => a.apiName === k)).find(Boolean) ?? visible[0];
    redirect(`/app/${(visible.find((a) => a.apiName === last) ?? first).apiName}`);
  }

  return (
    <>
      <header className="bg-slate-950 text-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
          <CompanyBrand name={cu.org.name} logo={cu.org.settings?.logo} />
          <UserMenu name={cu.user.name} email={cu.user.email} />
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-10">
        <p className="text-xs uppercase tracking-[0.25em] text-muted">Apps</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Welcome, {cu.user.name.split(' ')[0]}</h1>
        <p className="mt-1 text-muted">Choose where to start. Customers, products and people are shared across every app.</p>

        {visible.length === 0 ? (
          <p className="card mt-8 p-8 text-center text-muted">Your profile doesn&apos;t give you access to any app yet. Ask your administrator.</p>
        ) : (
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((a) => {
              const e = elementOf(a.element);
              return (
                <Link key={a.id} href={`/app/${a.apiName}`} className="group card relative overflow-hidden p-6 transition hover:-translate-y-0.5 hover:shadow-lg">
                  <div className="absolute inset-x-0 top-0 h-1.5" style={{ background: e.gradient }} />
                  <span className="grid h-12 w-12 place-items-center rounded-xl text-white" style={{ background: e.gradient }}>
                    <ElementIcon element={a.element} className="h-6 w-6" />
                  </span>
                  <h2 className="mt-4 text-lg font-semibold" style={{ color: e.dark }}>
                    {a.label}
                    {isAppKey(a.apiName) && <span className="text-sm font-normal text-muted"> · {APP_CATALOG[a.apiName].subtitle}</span>}
                  </h2>
                  <p className="mt-1 text-sm text-muted">{a.description}</p>
                  {e.key !== 'core' && (
                    <p className="mt-3 text-xs italic" style={{ color: e.primary }}>
                      {e.tagline}
                    </p>
                  )}
                  <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium transition group-hover:gap-2" style={{ color: e.primary }}>
                    Open <span aria-hidden>→</span>
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </main>
    </>
  );
}
