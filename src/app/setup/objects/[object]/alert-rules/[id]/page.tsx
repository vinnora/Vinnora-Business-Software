import { and, eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { AlertRuleForm } from '@/components/setup/alert-rule-form';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { validationRules } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/alert-rules/[id]'>) => objectTitle(params, (o) => `Alert Rule · ${o.label}`, 'Alert Rule');

export default function AlertRulePage(props: PageProps<'/setup/objects/[object]/alert-rules/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Rule {...props} />
    </Suspense>
  );
}

async function Rule({ params }: PageProps<'/setup/objects/[object]/alert-rules/[id]'>) {
  const { object, id } = await params;
  const cu = await requireDeveloperSetup();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const db = await getDb();
  const [rule] =
    id === 'new' || !/^[0-9a-f-]{36}$/i.test(id) ? [] : await db.select().from(validationRules).where(and(eq(validationRules.id, id), eq(validationRules.objectId, obj.id))).limit(1);
  if (id !== 'new' && !rule) notFound();
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">{rule ? `Edit ${rule.name}` : 'New Alert Rule'}</h2>
      <AlertRuleForm
        objectApi={obj.apiName}
        id={rule?.id ?? null}
        initial={{ name: rule?.name ?? '', description: rule?.description ?? '', isActive: rule?.isActive ?? true, messageType: rule?.messageType === 'success' ? 'success' : 'error', display: rule?.display === 'toast' ? 'toast' : 'banner', formula: rule?.formula ?? '', errorMessage: rule?.errorMessage ?? '', errorField: rule?.errorField ?? null }}
        fields={obj.fields.map((f) => ({ apiName: f.apiName, label: f.label }))}
      />
    </div>
  );
}
