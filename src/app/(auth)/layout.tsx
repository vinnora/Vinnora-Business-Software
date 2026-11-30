import { ElementIcon } from '@/components/icons';
import { CLOUD_ELEMENTS, ELEMENTS } from '@/lib/elements';

/** Sign-in / sign-up frame: form on the left, the five elements on the right. */
export default function AuthLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="min-h-screen grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-20 bg-white">
        <div className="mb-10 flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-slate-900 text-white font-bold">V</span>
          <span className="text-lg font-semibold tracking-tight">Vinnora</span>
        </div>
        <div className="w-full max-w-md">{children}</div>
      </div>
      <aside className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-slate-950 p-12 text-white">
        <div
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            background:
              'radial-gradient(circle at 15% 20%, #E4572E55, transparent 35%), radial-gradient(circle at 85% 25%, #0A7BC255, transparent 35%), radial-gradient(circle at 30% 85%, #8A6A2F55, transparent 35%), radial-gradient(circle at 80% 80%, #5B4FD655, transparent 35%), radial-gradient(circle at 55% 50%, #0F9F8F44, transparent 40%)',
          }}
        />
        <div className="relative">
          <p className="text-xs uppercase tracking-[0.3em] text-white/60">Pancha Mahabhuta</p>
          <h2 className="mt-3 text-3xl font-semibold leading-tight">
            Five elements.
            <br />
            One complete business.
          </h2>
          <p className="mt-3 max-w-md text-white/70">
            From the first enquiry to manufacturing, delivery, service and repeat sales — built for how Indian businesses work, with GST
            at its core.
          </p>
        </div>
        <ul className="relative mt-10 grid gap-3">
          {CLOUD_ELEMENTS.map((k) => {
            const e = ELEMENTS[k];
            return (
              <li key={k} className="flex items-center gap-4 rounded-xl border border-white/10 bg-white/5 p-4 backdrop-blur">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg" style={{ background: e.gradient }}>
                  <ElementIcon element={k} className="h-5 w-5" />
                </span>
                <div>
                  <div className="font-medium">
                    {e.name} {e.cloud} <span className="text-white/50 text-sm">· {e.meaning}</span>
                  </div>
                  <div className="text-sm text-white/60">{e.tagline}</div>
                </div>
              </li>
            );
          })}
        </ul>
      </aside>
    </div>
  );
}
