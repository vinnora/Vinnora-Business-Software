'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AppWindow, Building2, UserRound } from 'lucide-react';

const ITEMS = [
  { label: 'My Profile', href: '/profile', icon: UserRound },
  { label: 'Company', href: '/profile/company', icon: Building2 },
  { label: 'App Manager', href: '/profile/apps', icon: AppWindow, adminOnly: true },
];

export function ProfileNav({ isAdmin }: { isAdmin: boolean }) {
  const pathname = usePathname();
  return (
    <ul className="space-y-0.5">
      {ITEMS.filter((i) => !i.adminOnly || isAdmin).map((i) => {
        const active = i.href === '/profile' ? pathname === '/profile' : pathname.startsWith(i.href);
        return (
          <li key={i.href}>
            <Link href={i.href} className={`flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm ${active ? 'bg-el-tint font-medium text-el-dark' : 'text-gray-700 hover:bg-gray-50'}`}>
              <i.icon className="h-4 w-4" aria-hidden /> {i.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
