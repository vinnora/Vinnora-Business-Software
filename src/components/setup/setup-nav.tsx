'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { isStdApp, SETTINGS_APPS, type StdAppName } from '@/lib/app-scope';
import { APP_SETTINGS, commonSettingsFor, DEVELOPER_SETTINGS, PLATFORM_SETTINGS, type SettingItem } from '@/lib/settings-catalog';

type Item = SettingItem;
const APP_ITEMS = APP_SETTINGS;

const appsOf = (href: string): StdAppName[] => SETTINGS_APPS[href] ?? [];

/**
 * The Settings menu: the settings of the app the user is working in, then those every app shares.
 * Another app's settings are never listed here; they open from that app.
 */
export function SetupNav({ app, developer, platformAdmin }: { app: { apiName: string; label: string } | null; developer: boolean; platformAdmin?: boolean }) {
  const pathname = usePathname();
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const matches = (i: Item, group: string) => !query || `${i.label} ${i.keywords || ''} ${group}`.toLowerCase().includes(query);
  const appGroups = app && isStdApp(app.apiName) ? [{ title: `${app.label} Settings`, items: APP_ITEMS.filter((i) => appsOf(i.href).includes(app.apiName as StdAppName)) }] : [];

  const renderGroup = (g: { title: string; items: Item[] }) => {
    const items = g.items.filter((i) => matches(i, g.title));
    if (!items.length) return null;
    return (
      <div key={g.title} className="mb-4">
        <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{g.title}</div>
        <ul>
          {items.map((i) => {
            const active = i.href === '/setup' ? pathname === '/setup' : pathname === i.href || (i.href === '/setup/objects' && pathname.startsWith('/setup/objects/')) || (i.href === '/setup/subscribers' && pathname.startsWith('/setup/subscribers/'));
            return (
              <li key={i.href}>
                <Link href={i.href} className={`block rounded-md px-2 py-1.5 text-sm ${active ? 'bg-el-tint font-medium text-el-dark' : 'text-gray-700 hover:bg-gray-50'}`}>
                  {i.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  return (
    <nav className="p-3" aria-label="Settings">
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Quick Find" className="field-input !py-1.5 pl-8" aria-label="Quick Find" />
      </div>
      {appGroups.map(renderGroup)}
      <div className="mb-2 mt-2 border-t border-line px-2 pt-3 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Common to all apps</div>
      {commonSettingsFor(developer).map(renderGroup)}
      {developer && (
        <>
          <div className="mb-2 mt-2 flex items-center gap-2 border-t border-line px-2 pt-3 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            Developer controls
            <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] normal-case tracking-normal text-violet-700">Vinnora only</span>
          </div>
          {DEVELOPER_SETTINGS.map(renderGroup)}
        </>
      )}
      {platformAdmin && (
        <>
          <div className="mb-2 mt-2 border-t border-line pt-3" />
          {PLATFORM_SETTINGS.map(renderGroup)}
        </>
      )}
    </nav>
  );
}

/** Small screens: the same menu, folded above the page. It folds again after each move (the key changes with the page). */
export function SetupNavMobile({ app, developer, platformAdmin }: { app: { apiName: string; label: string } | null; developer: boolean; platformAdmin?: boolean }) {
  const pathname = usePathname();
  return (
    <details key={pathname} className="card group mb-4 md:hidden">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
        Settings menu
        <ChevronDown className="h-4 w-4 text-muted transition group-open:rotate-180" />
      </summary>
      <div className="border-t border-line">
        <SetupNav app={app} developer={developer} platformAdmin={platformAdmin} />
      </div>
    </details>
  );
}
