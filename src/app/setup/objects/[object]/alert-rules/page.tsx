import { and, asc, eq } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import { AlertRuleToggle, CustomiseButton, TemplateToggle } from '@/components/setup/ready-made';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { ALERT_TEMPLATES, templatesFor } from '@/lib/automation/templates';
import { getDb } from '@/lib/db';
import { validationRules } from '@/lib/db/schema';
import { industryOf } from '@/lib/industries';
import { describeObject } from '@/lib/metadata/describe';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/alert-rules'>) => objectTitle(params, (o) => `Alert Rules · ${o.label}`, 'Alert Rules');

export default function AlertRulesPage(props: PageProps<'/setup/objects/[object]/alert-rules'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Rules {...props} />
    </Suspense>
  );
}

function TypeBadges({ messageType, display }: { messageType: string; display: string }) {
  return (
    <>
      <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${messageType === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{messageType === 'success' ? 'Success' : 'Error'}</span>
      <span className="text-xs text-muted">{display === 'toast' ? 'Toast' : 'Message at top'}</span>
    </>
  );
}

function StatePill({ on }: { on: boolean }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${on ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{on ? 'Active' : 'Inactive'}</span>;
}

async function Rules({ params }: PageProps<'/setup/objects/[object]/alert-rules'>) {
  const { object } = await params;
  const cu = await requireDeveloperSetup();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const db = await getDb();
  const rules = await db
    .select()
    .from(validationRules)
    .where(and(eq(validationRules.objectId, obj.id), eq(validationRules.orgId, cu.org.id)))
    .orderBy(asc(validationRules.name));
  const base = `/setup/objects/${obj.apiName}/alert-rules`;
  const canEdit = Boolean(cu.profile?.systemPermissions?.customizeApplication);
  const industry = industryOf(cu.org.industry);
  const byTemplate = new Map(rules.filter((r) => r.templateKey).map((r) => [r.templateKey!, r]));
  const templates = templatesFor(ALERT_TEMPLATES, obj.apiName, cu.org.industry);
  const own = rules.filter((r) => !r.templateKey);

  return (
    <div className="space-y-6">
      <div className="flex items-center">
        <div>
          <h2 className="text-lg font-semibold">Alert Rules</h2>
          <p className="text-sm text-muted">Show an error that stops the save when data is wrong, or a success message after saving.</p>
        </div>
        {canEdit && (
          <Link href={`${base}/new`} className="btn-primary ml-auto shrink-0">
            <Plus className="h-4 w-4" /> New Rule
          </Link>
        )}
      </div>

      {templates.length > 0 && (
        <section className="space-y-2">
          <div>
            <h3 className="flex items-center gap-1.5 font-semibold">
              <Sparkles className="h-4 w-4 text-el" /> Ready-made alert rules
            </h3>
            <p className="text-sm text-muted">Checks most businesses use, including Indian tax rules. Switch on the ones you need.</p>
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
                      <TypeBadges messageType={row?.messageType ?? t.messageType} display={row?.display ?? t.display} />
                      {t.recommended && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">Recommended for {industry?.label}</span>}
                    </div>
                    <p className="mt-0.5 text-sm text-gray-700">{t.description}</p>
                    <div className="text-xs text-muted">“{row?.errorMessage ?? t.message}”</div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    {canEdit ? <TemplateToggle kind="alert" objectApi={obj.apiName} templateKey={t.key} isActive={on} label={t.name} /> : <StatePill on={on} />}
                    {canEdit && <CustomiseButton kind="alert" objectApi={obj.apiName} templateKey={t.key} base={base} />}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="space-y-2">
        {templates.length > 0 && <h3 className="font-semibold">Your alert rules</h3>}
        {own.length === 0 ? (
          <p className="card p-8 text-center text-sm text-muted">No alert rules of your own yet.</p>
        ) : (
          <div className="card divide-y divide-line">
            {own.map((r) => (
              <div key={r.id} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Link href={`${base}/${r.id}`} className="font-medium text-el hover:underline">
                      {r.name}
                    </Link>
                    <TypeBadges messageType={r.messageType} display={r.display} />
                  </div>
                  <div className="mt-1 truncate font-mono text-xs text-gray-600">{r.formula}</div>
                  <div className="text-xs text-muted">“{r.errorMessage}”</div>
                </div>
                <div className="shrink-0">{canEdit ? <AlertRuleToggle objectApi={obj.apiName} id={r.id} isActive={r.isActive} label={r.name} /> : <StatePill on={r.isActive} />}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
