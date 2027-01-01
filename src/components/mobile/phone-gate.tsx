'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { desktopOnlyPath, desktopOnlyView } from '@/lib/shell/phone';
import { DesktopNote } from './desktop-only';

/** Shows a page, or on a phone the "open this on a computer" note for pages that need a larger screen (lib/shell/phone). */
export function PhoneGate({ home, homeLabel, children }: { home: string; homeLabel?: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const view = useSearchParams().get('view');
  const blocked = desktopOnlyPath(pathname) || desktopOnlyView(pathname, view);
  return (
    <>
      <div className={blocked ? 'phone:hidden' : undefined}>{children}</div>
      {blocked && <DesktopNote backHref={home} backLabel={homeLabel ?? 'Back to Home'} />}
    </>
  );
}
