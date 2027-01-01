'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CalendarCheck, Send, UserPlus } from 'lucide-react';

/** Phone-only tab bar for field sales: today's follow-ups, quick add enquiry, share a quotation. */
export function MobileTabs({ base }: { base: string }) {
  const pathname = usePathname();
  const tabs = [
    { href: `${base}/today`, label: 'Today', icon: CalendarCheck },
    { href: `${base}/quick`, label: 'Quick Add', icon: UserPlus },
    { href: `${base}/share`, label: 'Share Quotation', icon: Send },
  ];
  return (
    <nav aria-label="Quick actions" // Hidden while a record form is open: the form's Save bar sits at the bottom of the screen.
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden [html[data-form-open]_&]:hidden">
      <ul className="grid grid-cols-3">
        {tabs.map((t) => {
          const active = pathname === t.href;
          return (
            <li key={t.href}>
              <Link href={t.href} aria-current={active ? 'page' : undefined} className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active ? 'text-el' : 'text-gray-600'}`}>
                <t.icon className="h-5 w-5" aria-hidden />
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
