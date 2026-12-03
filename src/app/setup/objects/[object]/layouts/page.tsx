import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Plus } from 'lucide-react';
import { LayoutAssignments, LayoutRowActions } from '@/components/setup/layout-assignments';
import { requireSetupAccess } from '@/lib/auth/current';
import { formatDateTimeIN } from '@/lib/india';
import { describeObject } from '@/lib/metadata/describe';
import { layoutsWithAssignments } from '@/lib/setup/layout-data';

export default function LayoutsPage(props: PageProps<'/setup/objects/[object]/layouts'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Layouts {...props} />
    </Suspense>
  );
}

async function Layouts({ params }: PageProps<'/setup/objects/[object]/layouts'>) {
  const { object } = await params;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const data = await layoutsWithAssignments(cu.org.id, obj);
  const base = `/setup/objects/${obj.apiName}/layouts`;
  return (
    <div className="space-y-5">
      <div className="flex items-center">
        <div>
          <h2 className="text-lg font-semibold">Page Layouts</h2>
          <p className="text-sm text-muted">Which fields appear where, and what each profile sees.</p>
        </div>
        <Link href={`${base}/new`} className="btn-primary ml-auto">
          <Plus className="h-4 w-4" /> New Layout
        </Link>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5">Layout</th>
              <th className="px-4 py-2.5">Last Modified</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {data.layouts.map((l) => (
              <tr key={l.id} className="border-b border-line last:border-0">
                <td className="px-4 py-2">
                  <Link href={`${base}/${l.id}`} className="font-medium text-el hover:underline">
                    {l.name}
                  </Link>
                  {l.isDefault && <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs">Default</span>}
                </td>
                <td className="px-4 py-2 text-gray-600">{formatDateTimeIN(l.updatedAt)}</td>
                <td className="px-4 py-2 text-right">{!l.isDefault && <LayoutRowActions objectApi={obj.apiName} layoutId={l.id} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LayoutAssignments objectApi={obj.apiName} {...data} />
    </div>
  );
}
