import Link from 'next/link';
import { Suspense } from 'react';
import { ChevronLeft, LogOut } from 'lucide-react';
import { ProfileNav } from '@/components/profile/profile-nav';
import { UserMenu } from '@/components/user-menu';
import { logout } from '@/lib/auth/actions';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { elementVars } from '@/lib/elements';

/** Profile: the user's own details plus business-wide settings (company, apps). */
export default function ProfileLayout({ children }: LayoutProps<'/profile'>) {
  return (
    <div className="min-h-screen" style={elementVars('core')}>
      <Suspense fallback={<div className="h-16 bg-slate-950" />}>
        <Shell>{children}</Shell>
      </Suspense>
    </div>
  );
}

async function Shell({ children }: { children: React.ReactNode }) {
  const cu = await requireUser();
  const isAdmin = hasSystemPermission(cu, 'customizeApplication');
  return (
    <>
      <header className="bg-slate-950 text-white">
        <div className="flex h-16 items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2.5" title="Back to apps">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/10 font-bold">V</span>
            <div>
              <div className="text-[11px] uppercase tracking-[0.25em] text-white/50">Vinnora</div>
              <div className="-mt-0.5 text-sm font-semibold">{cu.org.name}</div>
            </div>
          </Link>
          <UserMenu name={cu.user.name} email={cu.user.email} />
        </div>
      </header>
      <div className="flex">
        <aside className="sticky top-0 hidden h-[calc(100vh-4rem)] w-64 shrink-0 flex-col border-r border-line bg-white p-3 md:flex">
          <Link href="/" className="mb-3 inline-flex items-center gap-1 px-1 text-sm text-el hover:underline">
            <ChevronLeft className="h-4 w-4" /> Apps
          </Link>
          <div className="mb-3 flex items-center gap-2.5 rounded-lg bg-gray-50 p-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-900 text-sm font-semibold text-white">
              {cu.user.name
                .split(/\s+/)
                .map((p) => p[0])
                .slice(0, 2)
                .join('')
                .toUpperCase()}
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{cu.user.name}</div>
              <div className="truncate text-xs text-muted">{cu.profile?.name ?? cu.user.email}</div>
            </div>
          </div>
          <ProfileNav isAdmin={isAdmin} />
          <form action={logout} className="mt-auto border-t border-line pt-3">
            <button className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-gray-700 hover:bg-red-50 hover:text-red-700">
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </form>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8">
          {/* Small screens: the menu sits above the page. */}
          <div className="mb-4 md:hidden">
            <ProfileNav isAdmin={isAdmin} />
            <form action={logout} className="mt-2">
              <button className="flex items-center gap-2 px-2.5 py-2 text-sm text-red-700">
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            </form>
          </div>
          <div className="mx-auto max-w-4xl">{children}</div>
        </main>
      </div>
    </>
  );
}
