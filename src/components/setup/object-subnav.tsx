'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';

/** An object's settings, in the order they are usually set up: data, page, automation, templates, security. */
const ITEMS = [
  { label: 'Details', path: '' },
  { label: 'Fields & Relationships', path: '/fields' },
  { label: 'Page Layouts', path: '/layouts' },
  { label: 'Automations', path: '/automations' },
  { label: 'Alerts', path: '/alert-rules' },
  { label: 'Duplicate Rules', path: '/duplicate-rules' },
  { label: 'Templates', path: '/templates' },
  { label: 'Access', path: '/access' },
];

/** Where the user is inside an object's settings: the section, and whether it's one item's page. */
function useLocation(base: string) {
  const pathname = usePathname();
  const segs = pathname.slice(base.length).split('/').filter(Boolean);
  const section = ITEMS.find((i) => i.path === (segs[0] ? `/${segs[0]}` : '')) ?? ITEMS[0];
  return { section, isItem: segs.length >= 2 };
}

/** "← Object Manager" on section pages; "← Automations" (etc.) on one item's page. */
export function ObjectBackLink({ base }: { base: string }) {
  const { section, isItem } = useLocation(base);
  const href = isItem ? base + section.path : '/setup/objects';
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-sm text-el hover:underline">
      <ChevronLeft className="h-4 w-4" /> {isItem ? section.label : 'Object Manager'}
    </Link>
  );
}

/** Section tabs across the page; hidden on one item's page so it gets the whole canvas. */
export function ObjectTabs({ base }: { base: string }) {
  const { section, isItem } = useLocation(base);
  if (isItem) return null;
  return (
    <nav className="-mb-px overflow-x-auto border-b border-line" aria-label="Object settings">
      <ul className="flex gap-1">
        {ITEMS.map((i) => {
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
