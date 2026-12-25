import { and, eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { DuplicateRuleForm } from '@/components/setup/duplicate-rule-form';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { duplicateRules } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/duplicate-rules/[id]'>) => objectTitle(params, (o) => `Duplicate Rule · ${o.label}`, 'Duplicate Rule');

export default function DuplicateRulePage(props: PageProps<'/setup/objects/[object]/duplicate-rules/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Rule {...props} />
    </Suspense>
  );
}

/** Field types a duplicate rule can compare (kept in step with saveDuplicateRule). */
const MATCHABLE = new Set(['text', 'email', 'phone', 'url', 'gstin', 'pan', 'pincode', 'number', 'picklist', 'lookup', 'masterdetail', 'date', 'textarea', 'autonumber']);

async function Rule({ params }: PageProps<'/setup/objects/[object]/duplicate-rules/[id]'>) {
  const { object, id } = await params;
  const cu = await requireDeveloperSetup();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const db = await getDb();
  const [rule] = id === 'new' || !/^[0-9a-f-]{36}$/i.test(id) ? [] : await db.select().from(duplicateRules).where(and(eq(duplicateRules.id, id), eq(duplicateRules.objectId, obj.id))).limit(1);
  if (id !== 'new' && !rule) notFound();
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">{rule ? `Edit ${rule.name}` : 'New Duplicate Rule'}</h2>
      <DuplicateRuleForm
        objectApi={obj.apiName}
        pluralLabel={obj.pluralLabel}
        id={rule?.id ?? null}
        initial={{ name: rule?.name ?? '', isActive: rule?.isActive ?? true, action: rule?.action === 'block' ? 'block' : 'warn', conditions: rule?.conditions ?? [] }}
        fields={obj.fields.filter((f) => MATCHABLE.has(f.type) && !['createdById', 'updatedById'].includes(f.apiName)).map((f) => ({ apiName: f.apiName, label: f.label, type: f.type }))}
      />
    </div>
  );
}
