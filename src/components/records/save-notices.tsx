'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { getSaveNotices } from '@/lib/data/actions';
import { MessageBar, Toasts, type ToastItem } from '@/components/ui/messages';

/**
 * Confirms a save, the same way on every page: a green toast "<Record> saved successfully." that
 * closes by itself (the save redirects with ?saved=<what>). Success messages of alert rules come
 * with ?notice=<rule ids> and show as a toast or a bar at the top of the page. The URL is tidied after.
 */
export function SaveNotices() {
  const params = useSearchParams();
  const pathname = usePathname();
  const notice = params.get('notice');
  const saved = params.get('saved');
  // The bar belongs to the page it was shown on; moving to another page hides it.
  const [bannerState, setBannerState] = useState<{ path: string; items: { id: string; text: string }[] }>({ path: '', items: [] });
  const banner = bannerState.path === pathname ? bannerState.items : [];
  const setBanner = useCallback((items: { id: string; text: string }[]) => setBannerState({ path: pathname, items }), [pathname]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    if (!saved) return;
    // Shown from an effect on purpose: it reacts to the address the save redirected to.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToasts((t) => [...t, { id: `saved-${Date.now()}`, text: `${saved.slice(0, 60)} saved successfully.`, tone: 'success' }]);
    if (notice) return; // the notices effect tidies the address
    const rest = new URLSearchParams(params.toString());
    rest.delete('saved');
    window.history.replaceState(null, '', rest.size ? `${pathname}?${rest}` : pathname);
  }, [saved, notice, params, pathname]);

  useEffect(() => {
    if (!notice) return;
    let cancelled = false;
    getSaveNotices(notice.split(',')).then((list) => {
      if (cancelled) return;
      const stamp = Date.now();
      setBanner(list.filter((n) => n.display === 'banner').map((n) => ({ id: `${n.id}-${stamp}`, text: n.text })));
      setToasts((t) => [...t, ...list.filter((n) => n.display === 'toast').map((n) => ({ id: `${n.id}-${stamp}`, text: n.text, tone: 'success' as const }))]);
      const rest = new URLSearchParams(params.toString());
      rest.delete('notice');
      rest.delete('saved');
      window.history.replaceState(null, '', rest.size ? `${pathname}?${rest}` : pathname);
    });
    return () => {
      cancelled = true;
    };
  }, [notice, params, pathname, setBanner]);

  const closeToast = useCallback((id: string) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  return (
    <>
      {banner.length > 0 && (
        <div className="mb-4">
          <MessageBar tone="success" items={banner} onClose={() => setBanner([])} />
        </div>
      )}
      <Toasts items={toasts} onClose={closeToast} />
    </>
  );
}
