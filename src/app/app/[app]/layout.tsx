import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Settings } from 'lucide-react';
import { ElementIcon } from '@/components/icons';
import { UserMenu } from '@/components/user-menu';
import { MobileTabs } from '@/components/mobile/mobile-tabs';
import { SaveNotices } from '@/components/records/save-notices';
import { AppTabs } from '@/components/shell/app-tabs';
import { GlobalSearch } from '@/components/shell/global-search';
import { ReminderBell } from '@/components/shell/reminder-bell';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { dueReminders } from '@/lib/crm/reminders';
import { objectAccess } from '@/lib/data/access';
import { elementVars } from '@/lib/elements';
import { getApp, listObjects } from '@/lib/metadata/queries';

export default function AppLayout({ children, params }: LayoutProps<'/app/[app]'>) {
  return (
    <Suspense fallback={<div className="h-28 bg-slate-900" />}>
      <Shell params={params}>{children}</Shell>
    </Suspense>
  );
}

/** Height of the fixed header and tab bar, so sticky bars inside a page sit just below them. */
const SHELL_HEIGHT = '103px';

async function Shell({ children, params }: { children: React.ReactNode; params: Promise<{ app: string }> }) {
  const { app: appName } = await params;
  const cu = await requireUser();
  const app = await getApp(cu.org.id, appName);
  if (!app || !(cu.profile?.appAccess || []).includes(app.apiName)) notFound();
  const objs = await listObjects(cu.org.id);
  const byApi = new Map(objs.map((o) => [o.apiName, o]));

  const tabs = app.navItems
    .map((key) => {
      if (key === 'home') return { key, label: 'Home', href: `/app/${app.apiName}`, icon: 'home' };
      if (key === 'reports') return { key, label: 'Reports', href: `/app/${app.apiName}/reports`, icon: 'chart' };
      if (key === 'forecast') return objectAccess(cu, 'Deal').read ? { key, label: 'Forecast', href: `/app/${app.apiName}/forecast`, icon: 'trending-up' } : null;
      const o = byApi.get(key);
      if (!o || !objectAccess(cu, o.apiName).read) return null;
      return { key, label: o.pluralLabel, href: `/app/${app.apiName}/${o.apiName}`, icon: o.icon };
    })
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  const canSetup = hasSystemPermission(cu, 'viewSetup') || hasSystemPermission(cu, 'customizeApplication');
  const reminders = objectAccess(cu, 'FollowUp').read ? await dueReminders(cu) : null;

  return (
    <div className="min-h-screen" style={{ ...elementVars(app.element), '--shell-h': SHELL_HEIGHT } as React.CSSProperties}>
      {/* Header and tabs stay fixed at the top while the page scrolls. */}
      <div className="sticky top-0 z-40 shadow-sm">
        <header className="bg-el-gradient text-white">
          <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
            <Link href={`/app/${app.apiName}`} className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-1 hover:bg-white/10" title="Home">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/15">
                <ElementIcon element={app.element} className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold leading-tight">{app.label}</div>
                <div className="truncate text-[11px] leading-tight text-white/70">{cu.org.name}</div>
              </div>
            </Link>
            <div className="mx-auto hidden w-full max-w-xl md:block">
              <GlobalSearch app={app.apiName} />
            </div>
            <div className="ml-auto flex items-center gap-1.5 md:ml-0">
              {reminders && <ReminderBell items={reminders.items} total={reminders.total} appHref={`/app/${app.apiName}`} />}
              {canSetup && (
                <Link href="/setup" className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/15" title="Settings" aria-label="Settings">
                  <Settings className="h-5 w-5" />
                </Link>
              )}
              <UserMenu name={cu.user.name} email={cu.user.email} />
            </div>
          </div>
        </header>
        <AppTabs tabs={tabs} />
      </div>
      <main className="px-4 pb-24 pt-5 sm:px-6 md:pb-5">
        <Suspense>
          <SaveNotices />
        </Suspense>
        {children}
      </main>
      <MobileTabs base={`/app/${app.apiName}`} />
    </div>
  );
}
