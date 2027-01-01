'use client';

import { unstable_rethrow } from 'next/navigation';
import { useCallback, useRef } from 'react';

export const newRequestKey = () => {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
};

export const NO_ANSWER = 'No answer came back, so this may or may not be saved. Press the button again: it is never saved twice.';

/**
 * Sends a form's request with a key that stays the same until the server has answered that it is done,
 * so pressing the button again after a lost connection does not do the work twice.
 */
export function useOnce() {
  const key = useRef<string | null>(null);
  return useCallback(async <R extends { ok: boolean }>(send: (key: string) => Promise<R>): Promise<R | { ok: false; error: string }> => {
    key.current ??= newRequestKey();
    try {
      const r = await send(key.current);
      if (r.ok) key.current = null;
      return r;
    } catch (e) {
      unstable_rethrow(e);
      return { ok: false, error: NO_ANSWER };
    }
  }, []);
}
