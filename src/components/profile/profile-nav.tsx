'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Building2, CreditCard, ShieldCheck, UserRound } from 'lucide-react';

/** Profile is about the person and the business; how the app works lives in Settings. */
const ITEMS = [
  { label: 'Personal Information', href: '/profile', icon: UserRound },
  { label: 'Sign-in & Security', href: '/profile/security', icon: ShieldCheck },
  { label: 'Company Details', href: '/profile/company', icon: Building2 },
  { label: 'Subscription Plan', href: '/profile/plan', icon: CreditCard },
];

export function ProfileNav() {
  const pathname = usePathname();
  return (
    <ul className="space-y-0.5">
      {ITEMS.map((i) => {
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
