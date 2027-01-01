'use client';

/**
 * The phone's bar at the bottom of every app: Home, two everyday pages, New and Menu. New and Menu open
 * a sheet with the records to add and the pages of the app that suit a phone (lib/shell/phone).
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef, useState } from 'react';
import { LayoutGrid, Plus, X } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';
import { useDialogFocus } from '@/components/ui/popover';

export interface PhoneLink {
  label: string;
  href: string;
  icon: string;
}

export function MobileTabs({ tabs, create, menu }: { tabs: PhoneLink[]; create: PhoneLink[]; menu: PhoneLink[] }) {
  const pathname = usePathname();
  const [sheet, setSheet] = useState<'new' | 'menu' | null>(null);
  const item = 'flex w-full flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-medium';
  const link = (t: PhoneLink) => {
    const active = pathname === t.href;
    return (
      <li key={t.href} className="min-w-0">
        <Link href={t.href} aria-current={active ? 'page' : undefined} className={`${item} ${active ? 'text-el' : 'text-gray-600'}`}>
          <ObjectIcon name={t.icon} className="h-5 w-5" />
          <span className="max-w-full truncate">{t.label}</span>
        </Link>
      </li>
    );
  };
  return (
    <>
      <nav
        aria-label="Phone menu"
        // Hidden while a record form is open: the form's Save bar sits at the bottom of the screen.
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur desk:hidden print:hidden [html[data-form-open]_&]:hidden"
      >
        <ul className="grid auto-cols-fr grid-flow-col">
          {tabs.slice(0, 2).map(link)}
          {create.length > 0 && (
            <li>
              <button type="button" className={`${item} text-gray-600`} aria-haspopup="dialog" aria-expanded={sheet === 'new'} onClick={() => setSheet('new')}>
                <span className="grid h-5 w-9 place-items-center rounded-full bg-el text-white">
                  <Plus className="h-4 w-4" aria-hidden />
                </span>
                New
              </button>
            </li>
          )}
          {tabs.slice(2).map(link)}
          <li>
            <button type="button" className={`${item} text-gray-600`} aria-haspopup="dialog" aria-expanded={sheet === 'menu'} onClick={() => setSheet('menu')}>
              <LayoutGrid className="h-5 w-5" aria-hidden />
              Menu
            </button>
          </li>
        </ul>
      </nav>
      {sheet && <Sheet title={sheet === 'new' ? 'Add new' : 'Menu'} links={sheet === 'new' ? create : menu} onClose={() => setSheet(null)} />}
    </>
  );
}

function Sheet({ title, links, onClose }: { title: string; links: PhoneLink[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box, onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40 desk:hidden" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} role="dialog" aria-modal aria-label={title} className="max-h-[80dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)]">
        <div className="sticky top-0 flex items-center justify-between border-b border-line bg-white px-4 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button type="button" className="grid h-9 w-9 place-items-center rounded-lg text-gray-500 active:bg-gray-100" aria-label="Close" onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </div>
        <ul className="grid grid-cols-3 gap-1 p-3">
          {links.map((l) => (
            <li key={l.href}>
              <Link href={l.href} onClick={onClose} className="flex h-full flex-col items-center gap-1.5 rounded-xl px-1 py-3 text-center text-xs font-medium text-gray-700 active:bg-el-tint">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-el-tint text-el">
                  <ObjectIcon name={l.icon} className="h-5 w-5" />
                </span>
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
