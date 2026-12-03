import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ArrowUpRight, Pencil, Plus } from 'lucide-react';
import { ElementIcon } from '@/components/icons';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { elementOf } from '@/lib/elements';
import { listApps, listObjects } from '@/lib/metadata/queries';

export default function AppManagerPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <AppManager />
    </Suspense>
  );
}

const MAX_CHIPS = 6;

async function AppManager() {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/profile');
  const [apps, objs] = await Promise.all([listApps(cu.org.id), listObjects(cu.org.id)]);
  const label = new Map(objs.map((o) => [o.apiName, o.pluralLabel]));
  const tabName = (k: string) => (k === 'home' ? 'Home' : k === 'reports' ? 'Reports' : (label.get(k) ?? k));
  const custom = apps.filter((a) => !a.isStandard).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-semibold">App Manager</h1>
          <p className="text-sm text-muted">
            {apps.length} apps ({custom} custom). Rename them, pick a theme and choose the tabs inside each one.
          </p>
        </div>
        <Link href="/profile/apps/new" className="btn-primary ml-auto">
          <Plus className="h-4 w-4" /> Create New App
        </Link>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {apps.map((a) => {
          const e = elementOf(a.element);
          const tabs = a.navItems.filter((k) => k !== 'home' && k !== 'reports');
          return (
            <article key={a.id} className="card relative flex flex-col overflow-hidden">
              <div className="h-1.5" style={{ background: e.gradient }} />
              <div className="flex flex-1 flex-col p-5">
                <div className="flex items-start gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white" style={{ background: e.gradient }}>
                    <ElementIcon element={a.element} className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h2 className="truncate font-semibold">{a.label}</h2>
                      <span className="rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ background: e.tint, color: e.dark }}>
                        {e.name}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${a.isStandard ? 'bg-gray-100 text-gray-600' : 'bg-indigo-50 text-indigo-700'}`}>
                        {a.isStandard ? 'Standard' : 'Custom'}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-sm text-muted">{a.description || 'No description yet.'}</p>
                  </div>
                </div>

                <div className="mb-4 mt-4">
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{tabs.length ? `${tabs.length} object tab${tabs.length > 1 ? 's' : ''}` : 'No object tabs yet'}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {tabs.slice(0, MAX_CHIPS).map((k) => (
                      <span key={k} className="rounded-md border border-line bg-gray-50 px-2 py-0.5 text-xs text-gray-700">
                        {tabName(k)}
                      </span>
                    ))}
                    {tabs.length > MAX_CHIPS && (
                      <span className="rounded-md px-2 py-0.5 text-xs text-muted" title={tabs.slice(MAX_CHIPS).map(tabName).join(', ')}>
                        +{tabs.length - MAX_CHIPS} more
                      </span>
                    )}
                    {!tabs.length && <span className="text-xs text-muted">Add objects to start using this app.</span>}
                  </div>
                </div>

                <div className="mt-auto flex items-center gap-2 border-t border-line pt-3">
                  <Link href={`/profile/apps/${a.apiName}`} className="btn-secondary !py-1.5">
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </Link>
                  <Link href={`/app/${a.apiName}`} className="ml-auto inline-flex items-center gap-1 text-sm font-medium hover:underline" style={{ color: e.primary }}>
                    Open app <ArrowUpRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>
            </article>
          );
        })}

        <Link
          href="/profile/apps/new"
          className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line p-6 text-center text-muted transition hover:border-slate-400 hover:bg-white hover:text-ink"
        >
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-gray-100">
            <Plus className="h-5 w-5" />
          </span>
          <span className="font-medium">Create New App</span>
          <span className="max-w-xs text-xs">A name, a colour and who can open it. Add objects afterwards.</span>
        </Link>
      </div>
    </div>
  );
}
