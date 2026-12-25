import { and, desc, eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { AutomationForm } from '@/components/setup/automation-form';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { ACTION_LABEL } from '@/lib/automation/catalog';
import { automationFormData } from '@/lib/automation/form-data';
import { getDb } from '@/lib/db';
import { automationRuns, automations } from '@/lib/db/schema';
import { formatDateTimeIN } from '@/lib/india';
import { describeObject } from '@/lib/metadata/describe';
import { RunStatus } from '../run-status';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/automations/[id]'>) => objectTitle(params, (o) => `Automation · ${o.label}`, 'Automation');

export default function AutomationPage(props: PageProps<'/setup/objects/[object]/automations/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Automation {...props} />
    </Suspense>
  );
}

async function Automation({ params }: PageProps<'/setup/objects/[object]/automations/[id]'>) {
  const { object, id } = await params;
  const cu = await requireDeveloperSetup();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const db = await getDb();
  const [row] =
    id === 'new' || !/^[0-9a-f-]{36}$/i.test(id)
      ? []
      : await db
          .select()
          .from(automations)
          .where(and(eq(automations.id, id), eq(automations.objectId, obj.id), eq(automations.orgId, cu.org.id)))
          .limit(1);
  if (id !== 'new' && !row) notFound();
  const data = await automationFormData(cu.org.id, obj);
  const runs = row ? await db.select().from(automationRuns).where(eq(automationRuns.automationId, row.id)).orderBy(desc(automationRuns.createdAt)).limit(20) : [];

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">{row ? row.name : 'New Automation'}</h2>
      <AutomationForm
        id={row?.id ?? null}
        data={data}
        initial={{
          name: row?.name ?? '',
          isActive: row?.isActive ?? true,
          trigger: (row?.trigger as 'created' | 'updated' | 'createdOrUpdated') ?? 'created',
          conditions: row?.conditions ?? [],
          onlyWhenNewlyMet: row?.onlyWhenNewlyMet ?? true,
          actions: row?.actions ?? [],
        }}
      />

      {row && (
        <section className="card">
          <div className="border-b border-line px-4 py-3">
            <h3 className="font-semibold">Recent runs</h3>
            <p className="text-xs text-muted">The last 20 times this automation ran, and what each action did.</p>
          </div>
          {runs.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted">Not run yet. It will run the next time a {obj.label.toLowerCase()} matches.</p>
          ) : (
            <ul className="divide-y divide-line">
              {runs.map((r) => (
                <li key={r.id} className="px-4 py-2.5 text-sm">
                  <div className="flex items-center gap-2">
                    <RunStatus status={r.status} />
                    <span className="font-medium">{r.recordName || 'Record'}</span>
                    <span className="ml-auto text-xs text-muted">{formatDateTimeIN(r.createdAt.toISOString())}</span>
                  </div>
                  <ul className="mt-1 space-y-0.5 pl-1">
                    {r.steps.map((s, i) => (
                      <li key={i} className="text-xs text-gray-600">
                        <span className={s.status === 'failed' ? 'text-red-600' : s.status === 'skipped' ? 'text-amber-700' : 'text-emerald-700'}>●</span> {ACTION_LABEL[s.action]}: {s.message}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
