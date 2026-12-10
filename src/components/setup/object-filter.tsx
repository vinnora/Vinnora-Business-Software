'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';

/** Filters the Object Manager list as you type. */
export function ObjectFilter({ defaultValue, app }: { defaultValue: string; app?: string }) {
  const router = useRouter();
  const [q, setQ] = useState(defaultValue);
  useEffect(() => {
    if (q === defaultValue) return;
    const u = new URLSearchParams();
    if (app) u.set('app', app);
    if (q) u.set('q', q);
    const t = setTimeout(() => router.replace(`/setup/objects${u.size ? `?${u}` : ''}`), 250);
    return () => clearTimeout(t);
  }, [q, router, defaultValue, app]);
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Quick Find" className="field-input w-56 pl-9" aria-label="Filter objects" />
    </div>
  );
}
