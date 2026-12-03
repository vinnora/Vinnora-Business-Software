import Link from 'next/link';
import { Suspense } from 'react';
import { Box, History, LayoutTemplate, ShieldCheck, Tags, TextCursorInput, Zap, type LucideIcon } from 'lucide-react';
import { requireSetupAccess } from '@/lib/auth/current';
import { recentSettings, type SettingKind } from '@/lib/setup/recent';

const KINDS: Record<SettingKind, { label: string; icon: LucideIcon }> = {
  object: { label: 'Object', icon: Box },
  field: { label: 'Field', icon: TextCursorInput },
  layout: { label: 'Page Layout', icon: LayoutTemplate },
  recordType: { label: 'Record Type', icon: Tags },
  validationRule: { label: 'Alert Rule', icon: ShieldCheck },
  automation: { label: 'Automation', icon: Zap },
};

export default function SetupHome() {
  return (
    <Suspense fallback={<div className="card h-48 animate-pulse" />}>
      <Home />
    </Suspense>
  );
}

function timeAgo(d: Date, now = Date.now()) {
  const s = Math.max(0, Math.round((now - d.getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`;
  const days = Math.round(h / 24);
  if (days < 30) return `${days} day${days > 1 ? 's' : ''} ago`;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

async function Home() {
  const cu = await requireSetupAccess();
  const items = await recentSettings(cu.org);
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-muted">Shape the CRM around how {cu.org.name} works.</p>
      </div>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-muted" />
          <h2 className="font-semibold">Recently created &amp; updated</h2>
        </div>
        {items.length === 0 ? (
          <div className="card p-8 text-center">
            <p className="font-medium">No changes yet</p>
            <p className="mt-1 text-sm text-muted">Fields, layouts, rules and automations you create or edit will show up here for quick access.</p>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((i) => {
              const k = KINDS[i.kind];
              return (
                <Link key={`${i.kind}:${i.href}`} href={i.href} className="card group flex flex-col p-4 transition hover:shadow-md">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted">
                    <span className="grid h-7 w-7 place-items-center rounded-md bg-el-tint text-el-dark">
                      <k.icon className="h-4 w-4" aria-hidden />
                    </span>
                    {k.label}
                  </div>
                  <div className="mt-2 truncate font-semibold group-hover:text-el">{i.title}</div>
                  <div className="truncate text-sm text-muted">{i.objectLabel ? `on ${i.objectLabel}` : 'Object'}</div>
                  <div className="mt-3 text-xs text-gray-500">
                    <span className={i.action === 'Created' ? 'text-emerald-700' : 'text-sky-700'}>{i.action}</span> · {timeAgo(i.at)}
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
