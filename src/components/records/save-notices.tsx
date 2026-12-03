'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { getSaveNotices } from '@/lib/data/actions';
import { MessageBar, Toasts, type ToastItem } from '@/components/ui/messages';

/**
 * Shows success alert-rule messages after a save. The save redirects with ?notice=<rule ids>;
 * this reads them, shows each as a toast or a bar at the top of the page, then tidies the URL.
 */
export function SaveNotices() {
  const params = useSearchParams();
  const pathname = usePathname();
  const notice = params.get('notice');
  // The bar belongs to the page it was shown on; moving to another page hides it.
  const [bannerState, setBannerState] = useState<{ path: string; items: { id: string; text: string }[] }>({ path: '', items: [] });
  const banner = bannerState.path === pathname ? bannerState.items : [];
  const setBanner = useCallback((items: { id: string; text: string }[]) => setBannerState({ path: pathname, items }), [pathname]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    if (!notice) return;
    let cancelled = false;
    getSaveNotices(notice.split(',')).then((list) => {
      if (cancelled) return;
      const stamp = Date.now();
      setBanner(list.filter((n) => n.display === 'banner').map((n) => ({ id: `${n.id}-${stamp}`, text: n.text })));
      setToasts(list.filter((n) => n.display === 'toast').map((n) => ({ id: `${n.id}-${stamp}`, text: n.text, tone: 'success' })));
      const rest = new URLSearchParams(params.toString());
      rest.delete('notice');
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
