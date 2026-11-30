'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  { label: 'Details', path: '' },
  { label: 'Fields & Relationships', path: '/fields' },
  { label: 'Page Layouts', path: '/layouts' },
  { label: 'Record Types', path: '/record-types' },
  { label: 'Validation Rules', path: '/validation-rules' },
];

export function ObjectSubNav({ base }: { base: string }) {
  const pathname = usePathname();
  return (
    <nav className="card h-fit p-2" aria-label="Object settings">
      <ul className="flex gap-1 overflow-x-auto lg:flex-col">
        {ITEMS.map((i) => {
          const href = base + i.path;
          const active = i.path ? pathname.startsWith(href) : pathname === base;
          return (
            <li key={i.label}>
              <Link href={href} className={`block whitespace-nowrap rounded-md px-3 py-2 text-sm ${active ? 'bg-el-tint font-medium text-el-dark' : 'text-gray-700 hover:bg-gray-50'}`}>
                {i.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
