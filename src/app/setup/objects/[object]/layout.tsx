import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ObjectIcon } from '@/components/icons';
import { objectOutsideApp } from '@/components/setup/app-gate';
import { ObjectBackLink, ObjectTabs } from '@/components/setup/object-subnav';
import { isDeveloper, requireSetupAccess } from '@/lib/auth/current';
import { elementOf } from '@/lib/elements';
import { describeObject } from '@/lib/metadata/describe';

export default function ObjectSetupLayout({ children, params }: LayoutProps<'/setup/objects/[object]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Frame params={params}>{children}</Frame>
    </Suspense>
  );
}

/** Object header with a back link and section tabs; the page uses the full width below. */
async function Frame({ children, params }: { children: React.ReactNode; params: Promise<{ object: string }> }) {
  const { object } = await params;
  if (object === 'new') return <>{children}</>;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const el = elementOf(obj.element);
  const base = `/setup/objects/${obj.apiName}`;
  const developer = isDeveloper(cu);
  // Only objects of the app being set up; another app's objects are changed from that app.
  const elsewhere = await objectOutsideApp(cu, obj, base);
  if (elsewhere)
    return (
      <div className="space-y-4">
        <ObjectBackLink base={base} developer={developer} />
        {elsewhere}
      </div>
    );
  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <ObjectBackLink base={base} developer={developer} />
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-lg text-white" style={{ background: el.primary }}>
            <ObjectIcon name={obj.icon} className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-xl font-semibold">{obj.label}</h1>
            {developer ? (
              <p className="font-mono text-xs text-muted">
                {obj.apiName} · {obj.isCustom ? 'Custom object' : 'Standard object'}
              </p>
            ) : (
              <p className="text-xs text-muted">How {obj.pluralLabel.toLowerCase()} look to your team</p>
            )}
          </div>
        </div>
        <ObjectTabs base={base} developer={developer} />
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
