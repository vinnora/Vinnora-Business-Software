import { and, eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ValidationRuleForm } from '@/components/setup/validation-rule-form';
import { requireSetupAccess } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { validationRules } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';

export default function ValidationRulePage(props: PageProps<'/setup/objects/[object]/validation-rules/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Rule {...props} />
    </Suspense>
  );
}

async function Rule({ params }: PageProps<'/setup/objects/[object]/validation-rules/[id]'>) {
  const { object, id } = await params;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const db = await getDb();
  const [rule] =
    id === 'new' || !/^[0-9a-f-]{36}$/i.test(id) ? [] : await db.select().from(validationRules).where(and(eq(validationRules.id, id), eq(validationRules.objectId, obj.id))).limit(1);
  if (id !== 'new' && !rule) notFound();
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">{rule ? `Edit ${rule.name}` : 'New Validation Rule'}</h2>
      <ValidationRuleForm
        objectApi={obj.apiName}
        id={rule?.id ?? null}
        initial={{ name: rule?.name ?? '', description: rule?.description ?? '', isActive: rule?.isActive ?? true, formula: rule?.formula ?? '', errorMessage: rule?.errorMessage ?? '', errorField: rule?.errorField ?? null }}
        fields={obj.fields.map((f) => ({ apiName: f.apiName, label: f.label }))}
      />
    </div>
  );
}
