import Link from 'next/link';
import { ElementIcon } from '@/components/icons';
import { APP_CATALOG, APP_KEYS } from '@/lib/app-catalog';
import { ELEMENTS } from '@/lib/elements';

/** Sign-in frame: the form on the left, the Vinnora apps on the right. Shared by sign-in, forgot and reset password. */
export default function AuthLayout({ children }: LayoutProps<'/'>) {
  const fire = ELEMENTS.fire;
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      {/* The logo in the top-left corner; the form near the top, where people look first. */}
      <div className="flex min-h-screen flex-col bg-white px-6 py-6 sm:px-10">
        <Link href="/pricing" className="self-start" aria-label="Vinnora: apps and pricing">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/vinnora-logo.svg" alt="Vinnora" width={124} height={32} className="h-8 w-auto" />
        </Link>
        <div className="flex flex-1 items-start justify-center pb-8 pt-8 sm:pt-[7vh]">
          <div className="w-full max-w-md">{children}</div>
        </div>
      </div>
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-slate-950 px-10 py-6 text-white lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{ background: `radial-gradient(circle at 20% 20%, ${fire.primary}66, transparent 40%), radial-gradient(circle at 80% 85%, ${ELEMENTS.tide.primary}44, transparent 40%)` }}
        />
        <div className="relative">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/50">Vinnora Business Suite</p>
          <h2 className="mt-2 text-3xl font-semibold leading-tight">
            Only the apps you need.
            <br />
            Shaped to fit your business.
          </h2>
          <p className="mt-3 max-w-md text-white/70">Pick the apps your business runs on and pay only for those. Skip the ones you won&apos;t use, add more as you grow, and make every screen work your way. Built for India, with GST at its core.</p>
        </div>
        <ul className="relative mt-8 grid gap-2.5">
          {APP_KEYS.map((k) => {
            const a = APP_CATALOG[k];
            return (
              <li key={k} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-3.5 backdrop-blur">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg" style={{ background: ELEMENTS[a.element].gradient }}>
                  <ElementIcon element={a.element} className="h-4.5 w-4.5" />
                </span>
                <span>
                  <span className="font-medium">{a.name}</span> <span className="text-sm text-white/60">· {a.subtitle}</span>
                  <span className="block text-sm text-white/60">{a.pitch}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </aside>
    </div>
  );
}
