import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Plus, Zap } from 'lucide-react';
import { AutomationToggle } from '@/components/setup/automation-toggle';
import { requireSetupAccess } from '@/lib/auth/current';
import { ACTION_LABEL, OPERATOR_LABEL, TRIGGERS } from '@/lib/automation/catalog';
import { getDb } from '@/lib/db';
import { automationRuns, automations } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';
import { RunStatus } from './run-status';

export default function AutomationsPage(props: PageProps<'/setup/objects/[object]/automations'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Automations {...props} />
    </Suspense>
  );
}

async function Automations({ params }: PageProps<'/setup/objects/[object]/automations'>) {
  const { object } = await params;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const db = await getDb();
  const list = await db
    .select()
    .from(automations)
    .where(and(eq(automations.orgId, cu.org.id), eq(automations.objectId, obj.id)))
    .orderBy(asc(automations.name));

  // Latest run per automation.
  const lastRun = new Map<string, typeof automationRuns.$inferSelect>();
  if (list.length) {
    const runs = await db
      .select()
      .from(automationRuns)
      .where(inArray(automationRuns.automationId, list.map((a) => a.id)))
      .orderBy(desc(automationRuns.createdAt))
      .limit(200);
    for (const r of runs) if (!lastRun.has(r.automationId)) lastRun.set(r.automationId, r);
  }

  const base = `/setup/objects/${obj.apiName}/automations`;
  const objLower = obj.label.toLowerCase();
  const canEdit = Boolean(cu.profile?.systemPermissions?.customizeApplication);

  return (
    <div className="space-y-3">
      <div className="flex items-center">
        <div>
          <h2 className="text-lg font-semibold">Automations</h2>
          <p className="text-sm text-muted">Send emails and WhatsApp messages, update fields and create follow-ups automatically when {obj.pluralLabel.toLowerCase()} are saved.</p>
        </div>
        {canEdit && (
          <Link href={`${base}/new`} className="btn-primary ml-auto shrink-0">
            <Plus className="h-4 w-4" /> New Automation
          </Link>
        )}
      </div>
      {list.length === 0 ? (
        <div className="card p-8 text-center">
          <Zap className="mx-auto h-8 w-8 text-el" />
          <p className="mt-2 font-medium">No automations yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted">
            For example: when a new {objLower} is created, email the customer a thank-you note and create a follow-up for the owner due tomorrow.
          </p>
          {canEdit && (
            <Link href={`${base}/new`} className="btn-primary mt-4 inline-flex">
              <Plus className="h-4 w-4" /> Create your first automation
            </Link>
          )}
        </div>
      ) : (
        <div className="card divide-y divide-line">
          {list.map((a) => {
            const label = TRIGGERS.find((t) => t.value === a.trigger)?.label(objLower) ?? a.trigger;
            const trigger = label.charAt(0).toLowerCase() + label.slice(1);
            const conds = a.conditions.map((c) => `${obj.byApi[c.field]?.label ?? c.field} ${OPERATOR_LABEL[c.operator] ?? c.operator}${c.value !== undefined ? ` “${c.value}”` : ''}`).join(' and ');
            const run = lastRun.get(a.id);
            return (
              <div key={a.id} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Link href={`${base}/${a.id}`} className="font-medium text-el hover:underline">
                      {a.name}
                    </Link>
                    {!a.isActive && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-700">Off</span>}
                  </div>
                  <div className="mt-0.5 text-xs text-gray-600">
                    <span className="font-medium">When</span> {trigger}
                    {conds && (
                      <>
                        {' '}
                        <span className="font-medium">and</span> {conds}
                      </>
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {a.actions.map((x, i) => (
                      <span key={i} className="rounded bg-el-tint px-1.5 py-0.5 text-xs text-el-dark">
                        {ACTION_LABEL[x.type]}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  {canEdit && <AutomationToggle objectApi={obj.apiName} id={a.id} isActive={a.isActive} />}
                  {run ? (
                    <span className="text-xs text-muted">
                      Last run <RunStatus status={run.status} />
                    </span>
                  ) : (
                    <span className="text-xs text-muted">Not run yet</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
