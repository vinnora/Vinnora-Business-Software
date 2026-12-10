'use client';

import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';

/** Header search box; results page lists matches across objects. */
export function GlobalSearch({ app }: { app: string }) {
  const router = useRouter();
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const q = String(new FormData(e.currentTarget).get('q') || '').trim();
        if (q) router.push(`/app/${app}/search?q=${encodeURIComponent(q)}`);
      }}
      className="relative"
    >
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/60" />
      <input
        name="q"
        type="search"
        aria-label="Search all records"
        placeholder="Search customers, deals, tickets…"
        className="w-full rounded-lg border border-white/20 bg-white/10 py-1.5 pl-9 pr-3 text-sm text-white placeholder:text-white/60 outline-none focus:border-white/50 focus:bg-white/20"
      />
    </form>
  );
}
