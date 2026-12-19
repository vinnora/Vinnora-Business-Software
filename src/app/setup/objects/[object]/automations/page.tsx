import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Plus, Sparkles, Zap } from 'lucide-react';
import { AutomationToggle } from '@/components/setup/automation-toggle';
import { CustomiseButton, TemplateToggle } from '@/components/setup/ready-made';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { ACTION_LABEL, OPERATOR_LABEL, TRIGGERS } from '@/lib/automation/catalog';
import { AUTOMATION_TEMPLATES, templatesFor } from '@/lib/automation/templates';
import { getDb } from '@/lib/db';
import { automationRuns, automations, type AutomationAction, type FilterCondition } from '@/lib/db/schema';
import { industryOf } from '@/lib/industries';
import { describeObject } from '@/lib/metadata/describe';
import { RunStatus } from './run-status';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/automations'>) => objectTitle(params, (o) => `Automations · ${o.label}`, 'Automations');

export default function AutomationsPage(props: PageProps<'/setup/objects/[object]/automations'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Automations {...props} />
    </Suspense>
  );
}

/** Read-only state for people who can view Settings but not change it. */
function StatePill({ on }: { on: boolean }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${on ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{on ? 'Active' : 'Inactive'}</span>;
}

async function Automations({ params }: PageProps<'/setup/objects/[object]/automations'>) {
  const { object } = await params;
  const cu = await requireDeveloperSetup();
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
  const industry = industryOf(cu.org.industry);
  const byTemplate = new Map(list.filter((a) => a.templateKey).map((a) => [a.templateKey!, a]));
  const templates = templatesFor(AUTOMATION_TEMPLATES, obj.apiName, cu.org.industry);
  const own = list.filter((a) => !a.templateKey);

  const whenText = (trigger: string, conditions: FilterCondition[]) => {
    const label = TRIGGERS.find((t) => t.value === trigger)?.label(objLower) ?? trigger;
    const conds = conditions.map((c) => `${obj.byApi[c.field]?.label ?? c.field} ${OPERATOR_LABEL[c.operator] ?? c.operator}${c.value !== undefined ? ` “${c.value}”` : ''}`).join(' and ');
    return (
      <>
        <span className="font-medium">When</span> {label.charAt(0).toLowerCase() + label.slice(1)}
        {conds && (
          <>
            {' '}
            <span className="font-medium">and</span> {conds}
          </>
        )}
      </>
    );
  };
  const chips = (actions: AutomationAction[]) => (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {actions.map((x, i) => (
        <span key={i} className="rounded bg-el-tint px-1.5 py-0.5 text-xs text-el-dark">
          {ACTION_LABEL[x.type]}
        </span>
      ))}
    </div>
  );
  const lastRunText = (id: string | undefined) => {
    const run = id ? lastRun.get(id) : undefined;
    return run ? (
      <span className="text-xs text-muted">
        Last run <RunStatus status={run.status} />
      </span>
    ) : (
      <span className="text-xs text-muted">Not run yet</span>
    );
  };

  return (
    <div className="space-y-6">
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

      {templates.length > 0 && (
        <section className="space-y-2">
          <div>
            <h3 className="flex items-center gap-1.5 font-semibold">
              <Sparkles className="h-4 w-4 text-el" /> Ready-made automations
            </h3>
            <p className="text-sm text-muted">Common processes, ready to use. Switch on the ones your business follows; choose Customise to change the wording or recipients first.</p>
          </div>
          <div className="card divide-y divide-line">
            {templates.map((t) => {
              const row = byTemplate.get(t.key);
              const on = Boolean(row?.isActive);
              return (
                <div key={t.key} className="flex items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {row ? (
                        <Link href={`${base}/${row.id}`} className="font-medium text-el hover:underline">
                          {row.name}
                        </Link>
                      ) : (
                        <span className="font-medium">{t.name}</span>
                      )}
                      {t.recommended && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">Recommended for {industry?.label}</span>}
                    </div>
                    <p className="mt-0.5 text-sm text-gray-700">{t.description}</p>
                    <div className="mt-0.5 text-xs text-gray-600">{whenText(row?.trigger ?? t.trigger, row?.conditions ?? t.conditions)}</div>
                    {chips(row?.actions ?? t.actions)}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    {canEdit ? <TemplateToggle kind="automation" objectApi={obj.apiName} templateKey={t.key} isActive={on} label={t.name} /> : <StatePill on={on} />}
                    {canEdit && <CustomiseButton kind="automation" objectApi={obj.apiName} templateKey={t.key} base={base} />}
                    {row && lastRunText(row.id)}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="space-y-2">
        {templates.length > 0 && <h3 className="font-semibold">Your automations</h3>}
        {own.length === 0 ? (
          <div className="card p-8 text-center">
            <Zap className="mx-auto h-8 w-8 text-el" />
            <p className="mt-2 font-medium">No automations of your own yet</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted">
              For example: when a new {objLower} is created, email the customer a thank-you note and create a follow-up for the owner due tomorrow.
            </p>
            {canEdit && (
              <Link href={`${base}/new`} className="btn-primary mt-4 inline-flex">
                <Plus className="h-4 w-4" /> Create an automation
              </Link>
            )}
          </div>
        ) : (
          <div className="card divide-y divide-line">
            {own.map((a) => (
              <div key={a.id} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <Link href={`${base}/${a.id}`} className="font-medium text-el hover:underline">
                    {a.name}
                  </Link>
                  <div className="mt-0.5 text-xs text-gray-600">{whenText(a.trigger, a.conditions)}</div>
                  {chips(a.actions)}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  {canEdit ? <AutomationToggle objectApi={obj.apiName} id={a.id} isActive={a.isActive} label={a.name} /> : <StatePill on={a.isActive} />}
                  {lastRunText(a.id)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
