'use client';

/** Search-as-you-type for Link fields: the matches, and whether the user may create a record there. */
import { useEffect, useState } from 'react';

export interface LookupMatch {
  id: string;
  name: string;
  sub?: string;
}

export function useLookup(object: string | undefined, q: string, open: boolean) {
  const [results, setResults] = useState<LookupMatch[]>([]);
  /** What a new record is called ("Employee"), when the user may create one. */
  const [create, setCreate] = useState('');
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (!open) return;
    let live = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await fetch(`/api/lookup?object=${encodeURIComponent(object || '')}&q=${encodeURIComponent(q)}`);
        const list: LookupMatch[] = r.ok ? await r.json() : [];
        if (!live) return;
        setResults(list);
        setCreate(decodeURIComponent(r.headers.get('X-Create-Label') || ''));
        setActive(0);
      } finally {
        if (live) setLoading(false);
      }
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, open, object]);

  const last = results.length - 1 + (create ? 1 : 0);
  return {
    results,
    create,
    loading,
    active,
    move: (by: 1 | -1) => setActive((a) => Math.max(0, Math.min(a + by, last))),
    /** The highlighted match, 'create' for the line under them, or nothing while searching. */
    chosen: (): LookupMatch | 'create' | null => results[active] ?? (create && !loading ? 'create' : null),
  };
}
