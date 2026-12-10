/**
 * Settings show only the app the user is working in. When a page of another app is opened directly
 * (an old link or a typed URL), show where it lives instead of its settings: switch to that app if the
 * user has it, otherwise add it to the plan. Server-only.
 */
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { appTitle, isAppKey } from '@/lib/app-catalog';
import { settingsHomeFor, isStdApp, objectSettingsInApp, SETTINGS_APPS } from '@/lib/app-scope';
import { canOpenApp, type CurrentUser } from '@/lib/auth/current';
import { listApps } from '@/lib/metadata/queries';
import { APP_SETTINGS } from '@/lib/settings-catalog';
import { currentSetupApp } from '@/lib/setup/current-app';

type CU = NonNullable<CurrentUser>;

const nameOf = (app: { apiName: string; label: string }) => (isAppKey(app.apiName) ? appTitle(app.apiName) : app.label);

/** The notice to show instead of an app-specific settings page outside the current app, else null. */
export async function settingOutsideApp(cu: CU, href: string) {
  const owners = SETTINGS_APPS[href];
  const current = await currentSetupApp(cu);
  if (!owners || !current || !isStdApp(current.apiName) || owners.includes(current.apiName)) return null;
  const label = APP_SETTINGS.find((i) => i.href === href)?.label ?? 'This setting';
  const target = owners.find((a) => canOpenApp(cu, a)) ?? owners[0];
  return <OtherApp what={label} current={nameOf(current)} target={target} targetName={appTitle(target)} href={href} canOpen={canOpenApp(cu, target)} />;
}

/** The same for an object's settings when the current app doesn't include the object. */
export async function objectOutsideApp(cu: CU, obj: { apiName: string; label: string; element: string; isCustom?: boolean }, href: string) {
  const current = await currentSetupApp(cu);
  if (!current || objectSettingsInApp(current, obj)) return null;
  const all = await listApps(cu.org.id);
  const home = settingsHomeFor(all.filter((a) => canOpenApp(cu, a.apiName)), obj) ?? settingsHomeFor(all, obj);
  if (!home) return null;
  return <OtherApp what={obj.label} current={nameOf(current)} target={home.apiName} targetName={nameOf(home)} href={href} canOpen={canOpenApp(cu, home.apiName)} />;
}

function OtherApp({ what, current, target, targetName, href, canOpen }: { what: string; current: string; target: string; targetName: string; href: string; canOpen: boolean }) {
  return (
    <div className="card mx-auto max-w-xl space-y-3 p-6 text-center">
      <h2 className="text-lg font-semibold">{what} is not part of {current}</h2>
      {canOpen ? (
        <>
          <p className="text-sm text-muted">It belongs to {targetName}. Switch to that app to change it.</p>
          {/* Full page load: the Settings menu and header change app too. */}
          <a href={`${href}?app=${encodeURIComponent(target)}`} className="btn-primary inline-flex items-center gap-1">
            Switch to {targetName} <ArrowRight className="h-4 w-4" />
          </a>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">It belongs to {targetName}, which isn&apos;t on your plan.</p>
          <Link href={`/profile/plan?add=${encodeURIComponent(target)}`} className="btn-secondary inline-flex items-center gap-1">
            See {targetName} <ArrowRight className="h-4 w-4" />
          </Link>
        </>
      )}
    </div>
  );
}
