import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { APP_CATALOG, isAppKey } from '@/lib/app-catalog';
import { after } from 'next/server';
import { Suspense } from 'react';
import { Search, Settings } from 'lucide-react';
import { ElementIcon } from '@/components/icons';
import { UserMenu } from '@/components/user-menu';
import { MobileTabs, type PhoneLink } from '@/components/mobile/mobile-tabs';
import { PhoneGate } from '@/components/mobile/phone-gate';
import { onPhoneMenu, PHONE_FIRST } from '@/lib/shell/phone';
import { SaveNotices } from '@/components/records/save-notices';
import { AppSwitcher } from '@/components/shell/app-switcher';
import { objectInApp, PAGE_LABELS, pageInApp } from '@/lib/app-scope';
import { subscribedApps } from '@/lib/pricing';
import { AppTabs, type Tab } from '@/components/shell/app-tabs';
import { viewPairs } from '@/lib/shell/view-pairs';
import { GlobalSearch } from '@/components/shell/global-search';
import { ReminderBell } from '@/components/shell/reminder-bell';
import { SandboxBadge } from '@/components/shell/sandbox-badge';
import { HeaderTimer } from '@/components/service/service-ui';
import { billingLocked, canOpenApp, hasSystemPermission, isDeveloper, requireUser } from '@/lib/auth/current';
import { BillingNotice } from '@/components/billing/billing-notice';
import { dueReminders } from '@/lib/crm/reminders';
import { siteOrigin } from '@/lib/crm/share-link';
import { objectAccess } from '@/lib/data/access';
import { elementVars } from '@/lib/elements';
import { financeOf } from '@/lib/finance/settings';
import { CRM_APP } from '@/lib/metadata/standard-objects';
import { MascotCompanion } from '@/components/mascot/companion';
import { getApp, listApps, listObjects } from '@/lib/metadata/queries';
import { reportError } from '@/lib/ops/report';

/** The app's name, for pages without a title of their own (e.g. its home). */
export async function generateMetadata({ params }: LayoutProps<'/app/[app]'>): Promise<Metadata> {
  const { app } = await params;
  const cu = await requireUser();
  const row = await getApp(cu.org.id, app);
  return { title: { default: row ? `${row.label} · Vinnora` : 'Vinnora', template: '%s · Vinnora' } };
}

export default function AppLayout({ children, params }: LayoutProps<'/app/[app]'>) {
  return (
    <Suspense fallback={<div className="h-28 bg-slate-900" />}>
      <Shell params={params}>{children}</Shell>
    </Suspense>
  );
}

/** Height of the fixed header and tab bar (phones have no tab bar), so sticky bars inside a page sit just below them. */
const SHELL_HEIGHT = '[--shell-h:103px] phone:[--shell-h:3.5rem]';

async function Shell({ children, params }: { children: React.ReactNode; params: Promise<{ app: string }> }) {
  const { app: appName } = await params;
  const cu = await requireUser();
  const app = await getApp(cu.org.id, appName);
  // Finance's daily jobs (overdue invoices, reminders, subscriptions…) run after the first visit of the day.
  if (app?.navItems.includes('Invoice') && app.apiName !== CRM_APP) {
    const last = financeOf(cu.org.settings).lastDailyRun;
    const { org } = cu;
    const origin = await siteOrigin();
    after(async () => {
      const { runDailyIfDue } = await import('@/lib/finance/daily');
      await runDailyIfDue(org.id, org.timezone, last, origin).catch((e) => reportError('finance daily', e, '', { org: org.id }));
    });
  }
  // Contract renewals and renewal reminders, once a day from any app.
  {
    const { org } = cu;
    after(async () => {
      const { runSalesDailyIfDue } = await import('@/lib/sales/renewals');
      await runSalesDailyIfDue(org.id, org.timezone);
      const { runInventoryDailyIfDue } = await import('@/lib/inventory/daily');
      await runInventoryDailyIfDue(org.id, org.timezone).catch((e) => reportError('inventory daily', e, '', { org: org.id }));
      const { runHrDailyIfDue } = await import('@/lib/hr/daily');
      await runHrDailyIfDue(org.id, org.timezone).catch((e) => reportError('people daily', e, '', { org: org.id }));
      const { runFleetDailyIfDue } = await import('@/lib/fleet/core');
      await runFleetDailyIfDue(org.id, org.timezone).catch((e) => reportError('fleet daily', e, '', { org: org.id }));
    });
  }
  // Marketing (queued messages, campaigns, journeys, social streams) and service (SLA breaches,
  // booking and timesheet reminders): at most once a minute.
  {
    const orgId = cu.org.id;
    const origin = await siteOrigin();
    after(async () => {
      const { runMarketingIfDue } = await import('@/lib/marketing/runner');
      await runMarketingIfDue(orgId, origin).catch((e) => reportError('marketing', e, '', { org: orgId }));
      const { runServiceIfDue } = await import('@/lib/service/runner');
      await runServiceIfDue(orgId).catch((e) => reportError('service', e, '', { org: orgId }));
    });
  }
  if (!app || !(cu.profile?.appAccess || []).includes(app.apiName)) notFound();
  // A plan that isn't paid: the checkout. Apps the workspace does not subscribe to: the Plan page, to add them.
  if (billingLocked(cu)) redirect('/profile/plan/checkout');
  if (!canOpenApp(cu, app.apiName)) redirect(`/profile/plan?add=${app.apiName}`);
  const [objs, allApps] = await Promise.all([listObjects(cu.org.id), listApps(cu.org.id)]);
  const switcher = allApps.filter((a) => canOpenApp(cu, a.apiName)).map((a) => ({ apiName: a.apiName, label: a.label, element: a.element, description: a.description ?? '' }));
  const byApi = new Map(objs.map((o) => [o.apiName, o]));

  const plan = subscribedApps(cu.org.subscription);
  const tabs = app.navItems
    .map((key) => {
      if (key === 'home') return { key, label: 'Home', href: `/app/${app.apiName}`, icon: 'home' };
      // Reports were replaced by each app's home dashboard; older apps may still list the tab.
      if (key === 'reports') return null;
      if (key === 'statements') return objectAccess(cu, 'LedgerAccount').read ? { key, label: 'Statements', href: `/app/${app.apiName}/statements`, icon: 'book-text' } : null;
      if (key === 'scan') return objectAccess(cu, 'VendorBill').create && objectAccess(cu, 'CapturedDocument').read ? { key, label: 'Scan Bills', href: `/app/${app.apiName}/scan`, icon: 'scan' } : null;
      if (key === 'expenses') return objectAccess(cu, 'Expense').read ? { key, label: 'Expense Review', href: `/app/${app.apiName}/expenses`, icon: 'list-checks' } : null;
      if (key === 'calls') return objectAccess(cu, 'FollowUp').read ? { key, label: 'Call Queue', href: `/app/${app.apiName}/calls`, icon: 'phone-call' } : null;
      if (key === 'analysis') return objectAccess(cu, 'Deal').read ? { key, label: 'Sales Analysis', href: `/app/${app.apiName}/analysis`, icon: 'chart' } : null;
      if (key === 'inventory') return objectAccess(cu, 'StockMove').read ? { key, label: 'Inventory', href: `/app/${app.apiName}/inventory`, icon: 'warehouse' } : null;
      if (key === 'manufacturing') return objectAccess(cu, 'WorkOrder').read ? { key, label: 'Manufacturing', href: `/app/${app.apiName}/manufacturing`, icon: 'factory' } : null;
      if (key === 'myspace') return { key, label: 'My Space', href: `/app/${app.apiName}/myspace`, icon: 'user' };
      if (key === 'hr') return objectAccess(cu, 'Employee').read ? { key, label: 'People', href: `/app/${app.apiName}/hr`, icon: 'network' } : null;
      if (key === 'timeoff') return objectAccess(cu, 'LeaveRequest').read ? { key, label: 'Time Off', href: `/app/${app.apiName}/timeoff`, icon: 'calendar-off' } : null;
      if (key === 'payroll') return objectAccess(cu, 'PayrollRun').read ? { key, label: 'Payroll', href: `/app/${app.apiName}/payroll`, icon: 'banknote' } : null;
      if (key === 'mailings') return objectAccess(cu, 'EmailCampaign').read ? { key, label: 'Mailings', href: `/app/${app.apiName}/mailings`, icon: 'chart' } : null;
      if (key === 'audience') return objectAccess(cu, 'MailingList').read ? { key, label: 'Audience', href: `/app/${app.apiName}/audience`, icon: 'users' } : null;
      if (key === 'social') return objectAccess(cu, 'SocialAccount').read ? { key, label: 'Social', href: `/app/${app.apiName}/social`, icon: 'share-2' } : null;
      if (key === 'whatsapp') return objectAccess(cu, 'WhatsappAccount').read ? { key, label: 'WhatsApp', href: `/app/${app.apiName}/whatsapp`, icon: 'message-square' } : null;
      if (key === 'shopfloor') return objectAccess(cu, 'MfgOperation').read ? { key, label: 'Shop Floor', href: `/app/${app.apiName}/shopfloor`, icon: 'gauge' } : null;
      if (key === 'barcode') return objectAccess(cu, 'Product').read ? { key, label: 'Barcode', href: `/app/${app.apiName}/barcode`, icon: 'scan' } : null;
      if (key === 'projects') return objectAccess(cu, 'Project').read ? { key, label: 'Projects', href: `/app/${app.apiName}/projects`, icon: 'kanban' } : null;
      if (key === 'timesheets') return objectAccess(cu, 'Timesheet').read ? { key, label: 'Timesheets', href: `/app/${app.apiName}/timesheets`, icon: 'timer' } : null;
      if (key === 'planning') return objectAccess(cu, 'Shift').read ? { key, label: 'Planning', href: `/app/${app.apiName}/planning`, icon: 'calendar-range' } : null;
      if (key === 'booking') return objectAccess(cu, 'Appointment').read ? { key, label: 'Booking', href: `/app/${app.apiName}/booking`, icon: 'calendar-clock' } : null;
      if (key === 'livechat') return objectAccess(cu, 'ChatConversation').read ? { key, label: 'Live Chat', href: `/app/${app.apiName}/livechat`, icon: 'chat' } : null;
      if (key === 'helpdesk') return objectAccess(cu, 'Ticket').read ? { key, label: 'Helpdesk', href: `/app/${app.apiName}/helpdesk`, icon: 'lifebuoy' } : null;
      if (key === 'forecast') return objectAccess(cu, 'Deal').read ? { key, label: 'Forecast', href: `/app/${app.apiName}/forecast`, icon: 'trending-up' } : null;
      const o = byApi.get(key);
      if (!o || !objectAccess(cu, o.apiName).read) return null;
      return { key, label: o.pluralLabel, href: `/app/${app.apiName}/${o.apiName}`, icon: o.icon };
    })
    .filter((t): t is NonNullable<typeof t> => Boolean(t))
    // Tabs of another app that is not in the plan show only for its look-up enabled objects (see app-scope).
    .filter((t) => (t.key in PAGE_LABELS ? pageInApp(app, t.key, plan) : !byApi.has(t.key) || objectInApp(app, byApi.get(t.key)!, plan)));

  // A summary page and its record list share one tab, which opens the summary; the switch in their headers moves between them.
  const pairs = (await viewPairs(cu, app.apiName)).filter((p) => tabs.some((t) => t.href === p.overview));
  for (const t of tabs) {
    const p = pairs.find((x) => x.overview === t.href);
    if (p) (t as Tab).also = [p.list];
  }
  const merged = new Set(pairs.map((p) => p.list));
  const navTabs = tabs.filter((t) => !merged.has(t.href));

  // A phone's own menu: no tab bar and no Overview | List switch there, so both pages of a pair are listed.
  const own = (key: string) => tabs.find((t) => t.key === key);
  const home = own('home') ?? { label: 'Home', href: `/app/${app.apiName}`, icon: 'home' };
  const phoneMenu: PhoneLink[] = [
    ...tabs.filter((t) => t.key !== 'home' && onPhoneMenu(t.key)),
    ...pairs.filter((p) => !tabs.some((t) => t.href === p.list) && onPhoneMenu(p.list.split('/')[3])).map((p) => ({ label: p.listLabel, href: p.list, icon: byApi.get(p.list.split('/')[3])?.icon ?? 'box' })),
  ].map(({ label, href, icon }) => ({ label, href, icon }));
  const isCrm = app.apiName === CRM_APP;
  const phoneNew: PhoneLink[] = app.navItems
    .map((k) => byApi.get(k))
    .filter((o) => o !== undefined && onPhoneMenu(o.apiName) && objectAccess(cu, o.apiName).create && tabs.some((t) => t.key === o.apiName))
    .map((o) => ({ label: o!.label, href: isCrm && o!.apiName === 'Enquiry' ? `/app/${app.apiName}/quick` : `/app/${app.apiName}/${o!.apiName}/new`, icon: o!.icon }));
  // Field sales start with today's calls and sharing a quotation; other apps with their first pages.
  const phoneFirst: PhoneLink[] = isCrm
    ? [
        ...(objectAccess(cu, 'FollowUp').read ? [{ label: 'Today', href: `/app/${app.apiName}/today`, icon: 'calendar-clock' }] : []),
        ...(objectAccess(cu, 'Quotation').read ? [{ label: 'Share Quote', href: `/app/${app.apiName}/share`, icon: 'send' }] : []),
      ]
    : [...(PHONE_FIRST[app.apiName] ?? []).map((k) => phoneMenu.find((m) => m.href === `/app/${app.apiName}/${k}`)).filter((m) => m !== undefined), ...phoneMenu].filter((m, i, all) => all.indexOf(m) === i).slice(0, 2);

  const canSetup = hasSystemPermission(cu, 'viewSetup') || hasSystemPermission(cu, 'customizeApplication');
  const reminders = objectAccess(cu, 'FollowUp').read ? await dueReminders(cu) : null;
  // A timer for logging time from any page (see Timesheets).
  const timer = objectAccess(cu, 'Timesheet').create ? await (await import('@/lib/service/timesheets')).runningTimer(cu.org.id, cu.user.id) : null;

  return (
    <div className={`min-h-screen ${SHELL_HEIGHT}`} style={elementVars(app.element) as React.CSSProperties}>
      {/* Header and tabs stay fixed at the top while the page scrolls. */}
      <div className="sticky top-0 z-40 shadow-sm">
        <header className="bg-el-gradient text-white">
          <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
            <AppSwitcher apps={switcher} current={app.apiName} />
            <Link href={`/app/${app.apiName}`} className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-1 hover:bg-white/10" title="Home">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/15">
                <ElementIcon element={app.element} className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold leading-tight">
                  {app.label}
                  {isAppKey(app.apiName) && <span className="font-normal text-white/75 phone:hidden"> · {APP_CATALOG[app.apiName].subtitle}</span>}
                </div>
                <div className="truncate text-[11px] leading-tight text-white/70">{cu.org.name}</div>
              </div>
            </Link>
            <div className="mx-auto hidden w-full max-w-xl md:block">
              <GlobalSearch app={app.apiName} />
            </div>
            <div className="ml-auto flex items-center gap-1.5 md:ml-0">
              {/* Phones have no room for the search box: an icon to the search page instead. */}
              <Link href={`/app/${app.apiName}/search`} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/15 md:hidden" title="Search" aria-label="Search">
                <Search className="h-5 w-5" />
              </Link>
              {cu.org.parentOrgId && <SandboxBadge name={cu.org.sandboxName ?? ''} canDeploy={hasSystemPermission(cu, 'customizeApplication') && isDeveloper(cu)} />}
              {objectAccess(cu, 'Timesheet').create && (
                // On a phone only while one is running, to stop it; starting one is on the task's page.
                <span className={timer ? undefined : 'phone:hidden'}>
                  <HeaderTimer running={timer ? { since: String(timer.data.timerStartedAt ?? ''), label: String(timer.data.description || timer.name) } : null} />
                </span>
              )}
              {reminders && <ReminderBell items={reminders.items} total={reminders.total} appHref={`/app/${app.apiName}`} />}
              {canSetup && (
                <Link href={`/setup?app=${app.apiName}`} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/15 phone:hidden" title="Settings" aria-label="Settings">
                  <Settings className="h-5 w-5" />
                </Link>
              )}
              <UserMenu name={cu.user.name} email={cu.user.email} />
            </div>
          </div>
        </header>
        <div className="phone:hidden">
          <AppTabs tabs={navTabs} editHref={hasSystemPermission(cu, 'customizeApplication') ? `/setup/navigation?app=${app.apiName}` : undefined} />
        </div>
      </div>
      <main className="px-4 pb-5 pt-5 sm:px-6 phone:pb-24 phone:pt-4 phone:[html[data-form-open]_&]:pb-0">
        <BillingNotice subscription={cu.org.subscription} isAdmin={hasSystemPermission(cu, 'customizeApplication')} />
        <Suspense>
          <SaveNotices />
        </Suspense>
        <PhoneGate home={`/app/${app.apiName}`}>{children}</PhoneGate>
      </main>
      <MobileTabs tabs={[home, ...phoneFirst].map(({ label, href, icon }) => ({ label, href, icon }))} create={phoneNew} menu={phoneMenu} />
      <div className="phone:hidden">
        <MascotCompanion />
      </div>
    </div>
  );
}
