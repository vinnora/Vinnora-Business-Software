import { Suspense } from 'react';
import { SharingDefaultsForm, SharingRulesManager } from '@/components/setup/security-forms';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { can, objectsWithApps, securityLists } from '@/lib/security/queries';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Sharing' };

export default function SharingPage() {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Sharing />
    </Suspense>
  );
}

async function Sharing() {
  const cu = await requireDeveloperSetup();
  const [{ roles, rules }, objs] = await Promise.all([securityLists(cu.org.id), objectsWithApps(cu.org.id)]);
  const canEdit = can(cu, 'customizeApplication');
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Sharing</h1>
        <p className="text-sm text-muted">
          Which records people reach. Start from the default for each object, then open up with the role hierarchy, sharing rules and the Share button on a record. Profiles still decide what they may do with them.
        </p>
      </div>
      <SharingDefaultsForm canEdit={canEdit} rows={objs.map((o) => ({ api: o.apiName, label: o.label, apps: o.apps, value: o.defaultSharing }))} />
      <SharingRulesManager canEdit={canEdit} rules={rules} roles={roles} objects={objs.map((o) => ({ api: o.apiName, label: o.label }))} />
    </div>
  );
}
