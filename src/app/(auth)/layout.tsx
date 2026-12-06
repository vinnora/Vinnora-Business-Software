import { ElementIcon } from '@/components/icons';
import { ELEMENTS } from '@/lib/elements';

const HIGHLIGHTS = [
  ['Sales', 'Enquiries, deals, GST quotations, orders, invoices and payments.'],
  ['Service', 'Tickets with SLAs, AMCs, job cards, field visits and installed products.'],
  ['Automations', 'Ready-made emails and alerts for your industry, switched on with one click.'],
];

/** Sign-in frame: form on the left, Vinnora CRM in the Fire theme on the right. */
export default function AuthLayout({ children }: LayoutProps<'/'>) {
  const fire = ELEMENTS.fire;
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
          style={{ background: `radial-gradient(circle at 20% 20%, ${fire.primary}66, transparent 40%), radial-gradient(circle at 80% 85%, ${fire.primary}44, transparent 40%)` }}
        />
        <div className="relative">
          <span className="grid h-12 w-12 place-items-center rounded-xl" style={{ background: fire.gradient }}>
            <ElementIcon element="fire" className="h-6 w-6" />
          </span>
          <h2 className="mt-5 text-3xl font-semibold leading-tight">
            Vinnora CRM.
            <br />
            Enquiry to after-sales, in one place.
          </h2>
          <p className="mt-3 max-w-md text-white/70">Built for how Indian businesses sell and serve, with GST at its core.</p>
        </div>
        <ul className="relative mt-10 grid gap-3">
          {HIGHLIGHTS.map(([title, text]) => (
            <li key={title} className="rounded-xl border border-white/10 bg-white/5 p-4 backdrop-blur">
              <div className="font-medium">{title}</div>
              <div className="text-sm text-white/60">{text}</div>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
