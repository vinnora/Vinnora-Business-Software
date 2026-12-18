'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { LayoutGrid } from 'lucide-react';
import { ElementIcon } from '@/components/icons';
import { elementOf } from '@/lib/elements';

export interface SwitcherApp {
  apiName: string;
  label: string;
  element: string;
  description: string;
}

/** Header grid button: jump to another app. Each app keeps its own element colours. */
export function AppSwitcher({ apps, current }: { apps: SwitcherApp[]; current: string }) {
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

  if (apps.length < 2) return null;
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen(!open)} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/15" aria-label="Switch app" aria-expanded={open} title="Apps">
        <LayoutGrid className="h-5 w-5" />
      </button>
      {open && (
        <div className="absolute left-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-line bg-white text-ink shadow-xl">
          <div className="border-b border-line px-4 py-2.5 text-sm font-semibold">Apps</div>
          <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto">
            {apps.map((a) => {
              const e = elementOf(a.element);
              const active = a.apiName === current;
              return (
                <li key={a.apiName}>
                  <Link href={`/app/${a.apiName}`} aria-current={active ? 'page' : undefined} className={`flex items-start gap-3 px-4 py-2.5 hover:bg-gray-50 ${active ? 'bg-gray-50' : ''}`}>
                    <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white" style={{ background: e.gradient }}>
                      <ElementIcon element={a.element} className="h-4 w-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium" style={{ color: e.dark }}>
                        {a.label}
                      </span>
                      <span className="line-clamp-2 text-xs text-muted">{a.description}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <Link href="/?apps=1" className="block border-t border-line px-4 py-2 text-center text-xs font-medium text-gray-600 hover:bg-gray-50">
            All apps
          </Link>
        </div>
      )}
    </div>
  );
}
