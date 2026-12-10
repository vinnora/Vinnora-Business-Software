'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Plus } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';

export interface Tab {
  key: string;
  label: string;
  href: string;
  icon: string;
  /** Other pages this tab stands for (a summary's record list), so it stays underlined there. */
  also?: string[];
}

/**
 * Cloud navigation bar; the current tab is underlined in the element colour. `editHref` (admins): the
 * app's Navigation settings, where more of its objects can be added as tabs.
 */
export function AppTabs({ tabs, editHref }: { tabs: Tab[]; editHref?: string }) {
  const pathname = usePathname();
  const home = tabs.find((t) => t.key === 'home')?.href;
  const under = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const isActive = (t: Tab) => (t.href === home ? pathname === home : under(t.href) || (t.also ?? []).some(under));
  return (
    <nav className="border-b border-line bg-white">
      <ul className="flex gap-1 overflow-x-auto px-3 sm:px-5 [scrollbar-width:none]">
        {tabs.map((t) => {
          const active = isActive(t);
          return (
            <li key={t.key}>
              <Link
                href={t.href}
                className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-3 text-sm transition ${
                  active ? 'border-el font-semibold text-el-dark' : 'border-transparent text-gray-600 hover:border-gray-300 hover:text-ink'
                }`}
                aria-current={active ? 'page' : undefined}
              >
                <ObjectIcon name={t.icon} className={`h-4 w-4 ${active ? 'text-el' : 'text-gray-400'}`} />
                {t.label}
              </Link>
            </li>
          );
        })}
        {editHref && (
          <li className="ml-auto">
            <Link href={editHref} className="flex items-center gap-1 whitespace-nowrap px-3 py-3 text-xs text-gray-500 hover:text-el" title="Add or remove this app's objects and pages">
              <Plus className="h-3.5 w-3.5" /> Objects
            </Link>
          </li>
        )}
      </ul>
    </nav>
  );
}
