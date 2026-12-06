import Link from 'next/link';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { UserMenu } from '@/components/user-menu';
import { SetupNav } from '@/components/setup/setup-nav';
import { requireSetupAccess } from '@/lib/auth/current';
import { elementVars } from '@/lib/elements';

export default function SetupLayout({ children }: LayoutProps<'/setup'>) {
  return (
    <div className="min-h-screen" style={{ ...elementVars('core'), '--shell-h': '3.5rem' } as React.CSSProperties}>
      <Suspense fallback={<div className="h-14 bg-slate-900" />}>
        <SetupHeader />
      </Suspense>
      <div className="flex">
        <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-64 shrink-0 overflow-y-auto border-r border-line bg-white md:block">
          <Suspense fallback={<div className="p-3 text-sm text-muted">Loading…</div>}>
            <SetupNav />
          </Suspense>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-5 sm:px-8">{children}</main>
      </div>
    </div>
  );
}

async function SetupHeader() {
  const cu = await requireSetupAccess();
  return (
    <header className="sticky top-0 z-40 bg-el-gradient text-white shadow-sm">
      <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
        <Link href="/" className="inline-flex h-9 items-center gap-1 rounded-lg bg-white/15 px-2.5 text-sm hover:bg-white/25" title="Back to Vinnora CRM">
          <ChevronLeft className="h-4 w-4" /> Back
        </Link>
        <div>
          <div className="text-sm font-semibold leading-tight">Settings</div>
          <div className="text-[11px] leading-tight text-white/70">{cu.org.name}</div>
        </div>
        <div className="ml-auto">
          <UserMenu name={cu.user.name} email={cu.user.email} />
        </div>
      </div>
    </header>
  );
}
