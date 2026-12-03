'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ObjectIcon } from '@/components/icons';

export interface Tab {
  key: string;
  label: string;
  href: string;
  icon: string;
}

/** Cloud navigation bar; the current tab is underlined in the element colour. */
export function AppTabs({ tabs }: { tabs: Tab[] }) {
  const pathname = usePathname();
  const home = tabs.find((t) => t.key === 'home')?.href;
  const isActive = (t: Tab) => (t.href === home ? pathname === home : pathname === t.href || pathname.startsWith(`${t.href}/`));
  return (
    <nav className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur">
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
      </ul>
    </nav>
  );
}
