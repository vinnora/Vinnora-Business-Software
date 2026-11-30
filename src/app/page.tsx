import Link from 'next/link';
import { Suspense } from 'react';
import { Settings } from 'lucide-react';
import { ElementIcon } from '@/components/icons';
import { UserMenu } from '@/components/user-menu';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { elementOf } from '@/lib/elements';
import { listApps } from '@/lib/metadata/queries';

/** App Launcher: the clouds this user can open, plus Settings for admins. */
export default function Home() {
  return (
    <div className="min-h-screen">
      <Suspense fallback={<div className="h-16 bg-slate-950" />}>
        <Launcher />
      </Suspense>
    </div>
  );
}

async function Launcher() {
  const cu = await requireUser();
  const all = await listApps(cu.org.id);
  const allowed = new Set(cu.profile?.appAccess || []);
  const visible = all.filter((a) => allowed.has(a.apiName));
  const canSetup = hasSystemPermission(cu, 'viewSetup') || hasSystemPermission(cu, 'customizeApplication');

  return (
    <>
      <header className="bg-slate-950 text-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/10 font-bold">V</span>
            <div>
              <div className="text-[11px] uppercase tracking-[0.25em] text-white/50">Vinnora</div>
              <div className="-mt-0.5 text-sm font-semibold">{cu.org.name}</div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {canSetup && (
              <Link href="/setup" className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-white/80 hover:bg-white/10 hover:text-white">
                <Settings className="h-4 w-4" /> Settings
              </Link>
            )}
            <UserMenu name={cu.user.name} email={cu.user.email} />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-10">
        <p className="text-xs uppercase tracking-[0.25em] text-muted">App Launcher</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Namaste, {cu.user.name.split(' ')[0]}</h1>
        <p className="mt-1 text-muted">Choose a cloud to start working.</p>

        {visible.length === 0 ? (
          <p className="card mt-8 p-8 text-center text-muted">Your profile doesn&apos;t give you access to any app yet. Ask your administrator.</p>
        ) : (
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((a) => {
              const e = elementOf(a.element);
              return (
                <Link
                  key={a.id}
                  href={`/app/${a.apiName}`}
                  className="group card relative overflow-hidden p-6 transition hover:-translate-y-0.5 hover:shadow-lg"
                >
                  <div className="absolute inset-x-0 top-0 h-1.5" style={{ background: e.gradient }} />
                  <div className="flex items-start justify-between">
                    <span className="grid h-12 w-12 place-items-center rounded-xl text-white" style={{ background: e.gradient }}>
                      <ElementIcon element={a.element} className="h-6 w-6" />
                    </span>
                    <span className="rounded-full px-2.5 py-1 text-[11px] font-medium" style={{ background: e.tint, color: e.dark }}>
                      {e.name} · {e.meaning}
                    </span>
                  </div>
                  <h2 className="mt-4 text-lg font-semibold">{a.label}</h2>
                  <p className="mt-1 text-sm text-muted">{a.description}</p>
                  <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium transition group-hover:gap-2" style={{ color: e.primary }}>
                    Open <span aria-hidden>→</span>
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </main>
    </>
  );
}
