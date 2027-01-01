/** Layout pieces shared by the People pages (My Space, People, Time Off, Payroll). Server components. */
import Link from 'next/link';
import { desktopOnlyView } from '@/lib/shell/phone';
import { ViewSwitch } from '@/components/shell/view-switch';

export const TH = 'px-4 py-2 text-left text-xs font-medium text-muted';
export const THR = 'px-4 py-2 text-right text-xs font-medium text-muted';
export const TD = 'px-4 py-1.5';
export const TDR = 'px-4 py-1.5 text-right tabular-nums';
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export function Section({ title, hint, children, action }: { title: string; hint?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <div>
          <h2 className="font-semibold">{title}</h2>
          {hint && <p className="text-xs text-muted">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="overflow-x-auto">{children}</div>
    </section>
  );
}

export function Tile({ label, value, hint, href, warn }: { label: string; value: string | number; hint?: string; href?: string; warn?: boolean }) {
  const body = (
    <>
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${warn ? 'text-red-700' : ''}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </>
  );
  return href ? (
    <Link href={href} className="card block p-4 hover:ring-1 hover:ring-el">
      {body}
    </Link>
  ) : (
    <div className="card p-4">{body}</div>
  );
}

export const Empty = ({ text }: { text: string }) => <p className="px-5 py-4 text-sm text-muted">{text}</p>;

export function Tabs({ base, views, current, label }: { base: string; views: readonly (readonly [string, string])[]; current: string; label: string }) {
  return (
    <nav className="flex flex-wrap gap-1 border-b border-line phone:flex-nowrap phone:overflow-x-auto phone:[scrollbar-width:none]" aria-label={label}>
      {views.map(([k, text]) => (
        <Link key={k} href={`${base}?view=${k}`} aria-current={current === k ? 'page' : undefined} className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm ${desktopOnlyView(base, k) ? 'phone:hidden' : ''} ${current === k ? 'border-el font-medium text-el' : 'border-transparent text-muted hover:text-gray-900'}`}>
          {text}
        </Link>
      ))}
    </nav>
  );
}

/** `facts`: the text says something about this record, so phones show it too; otherwise it explains the page and they leave it out. */
export function Head({ title, text, action, facts }: { title: string; text: string; action?: React.ReactNode; facts?: boolean }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2">
        <div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className={`text-sm text-muted ${facts ? '' : 'phone:hidden'}`}>{text}</p>
        </div>
        <ViewSwitch />
      </div>
      {action}
    </div>
  );
}

export function Bar({ pct, colour }: { pct: number; colour?: string }) {
  return (
    <div className="h-2 rounded bg-gray-100">
      <div className="h-2 rounded bg-el" style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: colour || undefined }} />
    </div>
  );
}
