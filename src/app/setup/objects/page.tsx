import Link from 'next/link';
import { Suspense } from 'react';
import { Plus } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';
import { ObjectFilter } from '@/components/setup/object-filter';
import { requireSetupAccess } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { fields } from '@/lib/db/schema';
import { elementOf } from '@/lib/elements';
import { listObjects } from '@/lib/metadata/queries';
import { eq, sql } from 'drizzle-orm';

export default function ObjectManagerPage(props: PageProps<'/setup/objects'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <ObjectManager {...props} />
    </Suspense>
  );
}

async function ObjectManager({ searchParams }: PageProps<'/setup/objects'>) {
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q.trim().toLowerCase() : '';
  const cu = await requireSetupAccess();
  const objs = await listObjects(cu.org.id);
  const db = await getDb();
  const counts = await db
    .select({ objectId: fields.objectId, custom: sql<number>`count(*) filter (where ${fields.isCustom})::int`, total: sql<number>`count(*)::int` })
    .from(fields)
    .where(eq(fields.orgId, cu.org.id))
    .groupBy(fields.objectId);
  const byObj = new Map(counts.map((c) => [c.objectId, c]));
  const rows = objs.filter((o) => !q || `${o.label} ${o.pluralLabel} ${o.apiName} ${elementOf(o.element).cloud}`.toLowerCase().includes(q));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Object Manager</h1>
          <p className="text-sm text-muted">Every object can be customised, including the standard ones.</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <ObjectFilter defaultValue={q} />
          <Link href="/setup/objects/new" className="btn-primary">
            <Plus className="h-4 w-4" /> New Custom Object
          </Link>
        </div>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5">Label</th>
              <th className="px-4 py-2.5">API Name</th>
              <th className="px-4 py-2.5">Cloud</th>
              <th className="px-4 py-2.5">Type</th>
              <th className="px-4 py-2.5 text-right">Fields</th>
              <th className="px-4 py-2.5">Sharing</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => {
              const c = byObj.get(o.id);
              const el = elementOf(o.element);
              return (
                <tr key={o.id} className="border-b border-line last:border-0 hover:bg-gray-50">
                  <td className="px-4 py-2">
                    <Link href={`/setup/objects/${o.apiName}`} className="inline-flex items-center gap-2 font-medium text-el hover:underline">
                      <span className="grid h-6 w-6 place-items-center rounded text-white" style={{ background: el.primary }}>
                        <ObjectIcon name={o.icon} className="h-3.5 w-3.5" />
                      </span>
                      {o.label}
                    </Link>
                  </td>
                  <td className="px-4 py-2 font-mono text-xs text-gray-600">{o.apiName}</td>
                  <td className="px-4 py-2 text-gray-600">{o.element === 'core' ? (o.isCustom ? '—' : 'All clouds') : el.cloud}</td>
                  <td className="px-4 py-2">
                    <span className={`rounded px-2 py-0.5 text-xs ${o.isCustom ? 'bg-violet-50 text-violet-700' : 'bg-gray-100 text-gray-700'}`}>{o.isCustom ? 'Custom' : 'Standard'}</span>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums text-gray-600">
                    {(c?.total ?? 0) + 6}
                    {c?.custom ? <span className="text-violet-700"> ({c.custom} custom)</span> : null}
                  </td>
                  <td className="px-4 py-2 text-gray-600">{o.defaultSharing === 'private' ? 'Private' : o.defaultSharing === 'read' ? 'Public Read Only' : 'Public Read/Write'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
