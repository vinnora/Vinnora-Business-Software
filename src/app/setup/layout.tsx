import Link from 'next/link';
import { Suspense } from 'react';
import { LayoutGrid } from 'lucide-react';
import { UserMenu } from '@/components/user-menu';
import { SetupNav } from '@/components/setup/setup-nav';
import { requireSetupAccess } from '@/lib/auth/current';
import { elementVars } from '@/lib/elements';

export default function SetupLayout({ children }: LayoutProps<'/setup'>) {
  return (
    <div className="min-h-screen" style={elementVars('core')}>
      <Suspense fallback={<div className="h-14 bg-slate-900" />}>
        <SetupHeader />
      </Suspense>
      <div className="flex">
        <aside className="sticky top-0 hidden h-[calc(100vh-3.5rem)] w-64 shrink-0 overflow-y-auto border-r border-line bg-white md:block">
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
    <header className="bg-el-gradient text-white">
      <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
        <Link href="/" className="grid h-9 w-9 place-items-center rounded-lg bg-white/15 hover:bg-white/25" title="App Launcher" aria-label="App Launcher">
          <LayoutGrid className="h-5 w-5" />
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
