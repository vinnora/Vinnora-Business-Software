import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';
import { ObjectSubNav } from '@/components/setup/object-subnav';
import { requireSetupAccess } from '@/lib/auth/current';
import { elementOf } from '@/lib/elements';
import { describeObject } from '@/lib/metadata/describe';

export default function ObjectSetupLayout({ children, params }: LayoutProps<'/setup/objects/[object]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Frame params={params}>{children}</Frame>
    </Suspense>
  );
}

async function Frame({ children, params }: { children: React.ReactNode; params: Promise<{ object: string }> }) {
  const { object } = await params;
  if (object === 'new') return <>{children}</>;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const el = elementOf(obj.element);
  return (
    <div className="space-y-4">
      <Link href="/setup/objects" className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> Object Manager
      </Link>
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg text-white" style={{ background: el.primary }}>
          <ObjectIcon name={obj.icon} className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-xl font-semibold">{obj.label}</h1>
          <p className="font-mono text-xs text-muted">
            {obj.apiName} · {obj.isCustom ? 'Custom object' : 'Standard object'}
          </p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <ObjectSubNav base={`/setup/objects/${obj.apiName}`} />
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
