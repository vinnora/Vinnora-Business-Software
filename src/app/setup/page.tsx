import Link from 'next/link';
import { Suspense } from 'react';
import { Box, History, ShieldCheck, TextCursorInput, Zap, type LucideIcon } from 'lucide-react';
import { isStdApp, objectSettingsInApp, SETTINGS_APPS } from '@/lib/app-scope';
import { isDeveloper, requireSetupAccess } from '@/lib/auth/current';
import { listObjects } from '@/lib/metadata/queries';
import { currentSetupApp } from '@/lib/setup/current-app';
import { APP_SETTINGS, commonSettingsFor, DEVELOPER_SETTINGS, type SettingGroup } from '@/lib/settings-catalog';
import { recentSettings, type SettingKind } from '@/lib/setup/recent';
import { formatDateTimeIN } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Settings' };

const KINDS: Record<SettingKind, { label: string; icon: LucideIcon }> = {
  object: { label: 'Object', icon: Box },
  field: { label: 'Field', icon: TextCursorInput },
  validationRule: { label: 'Alert', icon: ShieldCheck },
  automation: { label: 'Automation', icon: Zap },
};

export default function SetupHome() {
  return (
    <Suspense fallback={<div className="card h-48 animate-pulse" />}>
      <Home />
    </Suspense>
  );
}

function timeAgo(d: Date, now = Date.now()) {
  const s = Math.max(0, Math.round((now - d.getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`;
  const days = Math.round(h / 24);
  if (days < 30) return `${days} day${days > 1 ? 's' : ''} ago`;
  return formatDateTimeIN(d);
}

async function Home() {
  const cu = await requireSetupAccess();
  const developer = isDeveloper(cu);
  const [recent, current, objs] = await Promise.all([developer ? recentSettings(cu.org, 40) : Promise.resolve([]), currentSetupApp(cu), listObjects(cu.org.id)]);
  // Recent changes on this app's objects only.
  const byApi = new Map(objs.map((o) => [o.apiName, o]));
  const items = recent
    .filter((i) => {
      const o = byApi.get(i.href.split('/')[3] ?? '');
      return !current || !o || objectSettingsInApp(current, o);
    })
    .slice(0, 9);
  // Only the app the user is working in; another app's settings open from that app.
  const apps = current && isStdApp(current.apiName) ? [current] : [];
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-muted">
          {current ? `Shape ${current.label} around how ${cu.org.name} works. For another app's settings, switch to that app and open Settings there.` : `Shape Vinnora around how ${cu.org.name} works.`}
        </p>
      </div>

      {/* Development only: how to make this workspace the developer workspace. */}
      {!developer && process.env.NODE_ENV === 'development' && !process.env.VINNORA_DEVELOPER_ORG_ID?.trim() && (
        <div className="card border-violet-200 bg-violet-50/60 p-4 text-sm">
          <p className="font-semibold text-violet-900">Developer controls are off</p>
          <p className="mt-1 text-violet-900/80">
            No developer workspace is set, so you see Settings as a subscriber does. To make this workspace Vinnora&apos;s developer workspace, add this line to <code>.env.local</code> and restart the dev server:
          </p>
          <code className="mt-2 block select-all rounded bg-white px-2 py-1.5 font-mono text-xs">VINNORA_DEVELOPER_ORG_ID={cu.org.parentOrgId ?? cu.org.id}</code>
        </div>
      )}

      {/* Where each setting lives: per app first, then what every app shares. */}
      <section className="space-y-3">
        {apps.length > 0 && <h2 className="font-semibold">{apps[0].label} settings</h2>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {apps.map((a) => (
            <div key={a.apiName} className="card p-4">
              <div className="mb-2 font-semibold">{a.label}</div>
              <ul className="space-y-1 text-sm">
                {APP_SETTINGS.filter((i) => (SETTINGS_APPS[i.href] || []).includes(a.apiName as never)).map((i) => (
                  <li key={i.href}>
                    <Link href={i.href} className="text-el hover:underline">
                      {i.label}
                    </Link>
                  </li>
                ))}
                <li>
                  <Link href="/setup/objects" className="text-el hover:underline">
                    {developer ? `Objects in ${a.label}` : `Page layouts & labels in ${a.label}`}
                  </Link>
                </li>
                <li>
                  <Link href="/setup/navigation" className="text-el hover:underline">
                    Tabs of {a.label}
                  </Link>
                </li>
              </ul>
            </div>
          ))}
        </div>
        <h2 className="pt-2 font-semibold">Common to all apps</h2>
        <GroupCards groups={commonSettingsFor(developer).filter((g) => g.title !== 'Overview')} />
        <p className="text-xs text-muted">
          {developer
            ? 'Per object (fields, page layout, rules, automations, access): Object Manager → the object. Per record page: open a record and choose Edit page.'
            : 'Per record page: open a record and choose Edit page. List columns: open a list and choose Columns. Each person can also arrange their own Home dashboard and list columns.'}
        </p>
      </section>

      {developer && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 font-semibold">
            Developer controls <span className="rounded bg-violet-50 px-1.5 py-0.5 text-xs font-normal text-violet-700">Vinnora only</span>
          </h2>
          <GroupCards groups={DEVELOPER_SETTINGS} />
        </section>
      )}

      {developer && <section className="space-y-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-muted" />
          <h2 className="font-semibold">Recently created &amp; updated</h2>
        </div>
        {items.length === 0 ? (
          <div className="card p-8 text-center">
            <p className="font-medium">No changes yet</p>
            <p className="mt-1 text-sm text-muted">Fields, alerts and automations you create or edit will show up here for quick access.</p>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((i) => {
              const k = KINDS[i.kind];
              return (
                <Link key={`${i.kind}:${i.href}`} href={i.href} className="card group flex flex-col p-4 transition hover:shadow-md">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted">
                    <span className="grid h-7 w-7 place-items-center rounded-md bg-el-tint text-el-dark">
                      <k.icon className="h-4 w-4" aria-hidden />
                    </span>
                    {k.label}
                  </div>
                  <div className="mt-2 truncate font-semibold group-hover:text-el">{i.title}</div>
                  <div className="truncate text-sm text-muted">{i.objectLabel ? `on ${i.objectLabel}` : 'Object'}</div>
                  <div className="mt-3 text-xs text-gray-500">
                    <span className={i.action === 'Created' ? 'text-emerald-700' : 'text-blue-700'}>{i.action}</span> · {timeAgo(i.at)}
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>}
    </div>
  );
}

function GroupCards({ groups }: { groups: SettingGroup[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {groups.map((g) => (
        <div key={g.title} className="card p-4">
          <div className="mb-2 font-semibold">{g.title}</div>
          <ul className="space-y-1 text-sm">
            {g.items.map((i) => (
              <li key={i.href}>
                <Link href={i.href} className="text-el hover:underline">
                  {i.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
