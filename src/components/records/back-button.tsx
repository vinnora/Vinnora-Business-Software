'use client';

/**
 * Back from a record page: always to the object's list, as the person last had it (view, search, page),
 * never to an edit page or through the pages seen before it. The list leaves its address in this tab.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ArrowLeft } from 'lucide-react';

const key = (listHref: string) => `list:${listHref}`;

/** On a list page: remembers how the list is being looked at. */
export function RememberList({ listHref, href }: { listHref: string; href: string }) {
  useEffect(() => {
    try {
      sessionStorage.setItem(key(listHref), href);
    } catch {
      // Storage is off in this browser: Back opens the plain list.
    }
  }, [listHref, href]);
  return null;
}

export function BackButton({ listHref, listLabel }: { listHref: string; listLabel: string }) {
  const router = useRouter();
  return (
    <Link
      href={listHref}
      className="btn-ghost mt-1.5 shrink-0 !p-1.5"
      title={`Back to ${listLabel}`}
      aria-label={`Back to ${listLabel}`}
      onClick={(e) => {
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey) return;
        let last: string | null = null;
        try {
          last = sessionStorage.getItem(key(listHref));
        } catch {}
        if (!last?.startsWith(`${listHref}?`)) return;
        e.preventDefault();
        router.push(last);
      }}
    >
      <ArrowLeft className="h-5 w-5" />
    </Link>
  );
}
