'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import type { Reminder } from '@/lib/crm/reminders';
import { formatDateIN } from '@/lib/india';

/** Header bell: follow-ups due today or overdue, newest problems first. */
export function ReminderBell({ items, total, appHref }: { items: Reminder[]; total: number; appHref: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const [seenPath, setSeenPath] = useState(pathname);
  if (pathname !== seenPath) {
    setSeenPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="relative grid h-9 w-9 place-items-center rounded-lg hover:bg-white/15"
        aria-label={total ? `${total} follow-up${total > 1 ? 's' : ''} due` : 'No follow-ups due'}
        aria-expanded={open}
        title="Reminders"
      >
        <Bell className="h-5 w-5" />
        {total > 0 && <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold leading-none text-white">{total > 99 ? '99+' : total}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-line bg-white text-ink shadow-xl">
          <div className="border-b border-line px-4 py-2.5 text-sm font-semibold">Due follow-ups</div>
          {items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted">You&apos;re all caught up.</p>
          ) : (
            <ul className="max-h-96 divide-y divide-line overflow-y-auto">
              {items.map((r) => (
                <li key={r.id}>
                  <Link href={r.related ? `${appHref}/${r.related.object}/${r.related.id}` : `${appHref}/FollowUp/${r.id}`} className="block px-4 py-2.5 hover:bg-gray-50">
                    <span className="block truncate text-sm font-medium">{r.name}</span>
                    <span className={`text-xs ${r.overdue ? 'font-medium text-red-600' : 'text-muted'}`}>
                      {r.overdue ? 'Overdue' : 'Due'}
                      {r.dueDate ? ` · ${formatDateIN(r.dueDate)}` : ''}
                      {r.type ? ` · ${r.type}` : ''}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link href={`${appHref}/FollowUp`} className="block border-t border-line px-4 py-2 text-center text-xs font-medium text-el hover:bg-gray-50">
            All follow-ups
          </Link>
        </div>
      )}
    </div>
  );
}
