import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Lock, Plus } from 'lucide-react';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { describeObject } from '@/lib/metadata/describe';
import { FIELD_TYPE_MAP, type FieldType } from '@/lib/metadata/field-types';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/fields'>) => objectTitle(params, (o) => `Fields · ${o.label}`, 'Fields');

export default function FieldsPage(props: PageProps<'/setup/objects/[object]/fields'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Fields {...props} />
    </Suspense>
  );
}

async function Fields({ params }: PageProps<'/setup/objects/[object]/fields'>) {
  const { object } = await params;
  const cu = await requireDeveloperSetup();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const base = `/setup/objects/${obj.apiName}/fields`;
  const typeText = (f: (typeof obj.fields)[number]) => {
    const t = FIELD_TYPE_MAP[f.type as FieldType]?.label || f.type;
    if (f.type === 'lookup' || f.type === 'masterdetail') return `${t} (${f.settings.referenceTo === 'User' ? 'User' : f.settings.referenceTo})`;
    if (f.type === 'text' || f.type === 'encrypted') return `${t} (${f.settings.length || 255})`;
    if (f.type === 'formula' || f.type === 'rollup') return `${t} (${f.settings.returnType || 'text'})`;
    if (f.type === 'number' || f.type === 'currency' || f.type === 'percent') return `${t} (${f.settings.scale ?? 0} decimals)`;
    return t;
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center">
        <div>
          <h2 className="text-lg font-semibold">Fields &amp; Relationships</h2>
          <p className="text-sm text-muted">{obj.fields.length} fields</p>
        </div>
        <Link href={`${base}/new`} className="btn-primary ml-auto">
          <Plus className="h-4 w-4" /> New Field
        </Link>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5">Field Label</th>
              <th className="px-4 py-2.5">API Name</th>
              <th className="px-4 py-2.5">Data Type</th>
              <th className="px-4 py-2.5">Required</th>
              <th className="px-4 py-2.5">Kind</th>
            </tr>
          </thead>
          <tbody>
            {obj.fields.map((f) => (
              <tr key={f.apiName} className="border-b border-line last:border-0 hover:bg-gray-50">
                <td className="px-4 py-2">
                  {f.isSystem ? (
                    <span className="inline-flex items-center gap-1.5 text-gray-700">
                      {f.label} <Lock className="h-3 w-3 text-gray-400" aria-label="System field" />
                    </span>
                  ) : (
                    <Link href={`${base}/${f.apiName}`} className="font-medium text-el hover:underline">
                      {f.label}
                    </Link>
                  )}
                </td>
                <td className="px-4 py-2 font-mono text-xs text-gray-600">{f.apiName}</td>
                <td className="px-4 py-2 text-gray-700">{typeText(f)}</td>
                <td className="px-4 py-2">{f.required ? 'Yes' : ''}</td>
                <td className="px-4 py-2 text-xs">
                  {f.isSystem ? (
                    <span className="text-gray-500">System</span>
                  ) : f.isCustom ? (
                    <span className="rounded bg-violet-50 px-1.5 py-0.5 text-violet-700">Custom</span>
                  ) : (
                    <span className="text-gray-500">Standard{f.isLocked ? ' (locked)' : ''}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
