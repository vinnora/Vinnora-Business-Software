'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';

/**
 * An object's settings, in the order they are usually set up: data, page, automation, templates, security.
 * `user` marks the user controls subscribers get; the rest are developer controls.
 */
const ITEMS = [
  { label: 'Details', path: '' },
  { label: 'Fields & Relationships', path: '/fields' },
  { label: 'Page Layouts', path: '/layouts', user: true },
  { label: 'Field Labels', path: '/labels', user: true },
  { label: 'Automations', path: '/automations' },
  { label: 'Alerts', path: '/alert-rules' },
  { label: 'Duplicate Rules', path: '/duplicate-rules' },
  { label: 'Templates', path: '/templates', user: true },
  { label: 'Access', path: '/access' },
];

const itemsFor = (developer: boolean) => ITEMS.filter((i) => developer || i.user);

/** Where the user is inside an object's settings: the section, and whether it's one item's page. */
function useLocation(base: string, developer: boolean) {
  const pathname = usePathname();
  const segs = pathname.slice(base.length).split('/').filter(Boolean);
  const items = itemsFor(developer);
  const section = items.find((i) => i.path === (segs[0] ? `/${segs[0]}` : '')) ?? items[0];
  return { items, section, isItem: segs.length >= 2 };
}

/** "← Object Manager" (or "← Page Layouts & Labels") on section pages; "← Automations" (etc.) on one item's page. */
export function ObjectBackLink({ base, developer }: { base: string; developer: boolean }) {
  const { section, isItem } = useLocation(base, developer);
  const href = isItem ? base + section.path : '/setup/objects';
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-sm text-el hover:underline">
      <ChevronLeft className="h-4 w-4" /> {isItem ? section.label : developer ? 'Object Manager' : 'Page Layouts & Labels'}
    </Link>
  );
}

/** Section tabs across the page; hidden on one item's page so it gets the whole canvas. */
export function ObjectTabs({ base, developer }: { base: string; developer: boolean }) {
  const { items, section, isItem } = useLocation(base, developer);
  if (isItem) return null;
  return (
    <nav className="-mb-px overflow-x-auto border-b border-line" aria-label="Object settings">
      <ul className="flex gap-1">
        {items.map((i) => {
          const active = i === section;
          return (
            <li key={i.label}>
              <Link
                href={base + i.path}
                aria-current={active ? 'page' : undefined}
                className={`block whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition ${
                  active ? 'border-[var(--el-primary)] font-medium text-el-dark' : 'border-transparent text-gray-600 hover:border-gray-300 hover:text-ink'
                }`}
              >
                {i.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
