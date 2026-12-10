import Link from 'next/link';
import { ElementIcon } from '@/components/icons';
import { APP_CATALOG, APP_KEYS } from '@/lib/app-catalog';
import { ELEMENTS } from '@/lib/elements';

/** Sign-in frame: the form on the left, the Vinnora apps on the right. Shared by sign-in, forgot and reset password. */
export default function AuthLayout({ children }: LayoutProps<'/'>) {
  const fire = ELEMENTS.fire;
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col justify-center bg-white px-6 py-10 sm:px-12 lg:px-20">
        <Link href="/pricing" className="mb-10 flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-slate-900 font-bold text-white">V</span>
          <span className="text-lg font-semibold tracking-tight">Vinnora</span>
        </Link>
        <div className="w-full max-w-md">{children}</div>
      </div>
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-slate-950 p-12 text-white lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{ background: `radial-gradient(circle at 20% 20%, ${fire.primary}66, transparent 40%), radial-gradient(circle at 80% 85%, ${ELEMENTS.tide.primary}44, transparent 40%)` }}
        />
        <div className="relative">
          <h2 className="text-3xl font-semibold leading-tight">
            Your whole business,
            <br />
            one Vinnora workspace.
          </h2>
          <p className="mt-3 max-w-md text-white/70">Built for how Indian businesses sell, make, account and hire, with GST at its core.</p>
        </div>
        <ul className="relative mt-10 grid gap-3">
          {APP_KEYS.map((k) => {
            const a = APP_CATALOG[k];
            return (
              <li key={k} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-3.5 backdrop-blur">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg" style={{ background: ELEMENTS[a.element].gradient }}>
                  <ElementIcon element={a.element} className="h-4.5 w-4.5" />
                </span>
                <span>
                  <span className="font-medium">{a.name}</span> <span className="text-sm text-white/60">· {a.subtitle}</span>
                  <span className="block text-sm text-white/60">{a.summary}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </aside>
    </div>
  );
}
