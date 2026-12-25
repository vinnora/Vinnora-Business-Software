import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { FieldPermissionGrid, ObjectAccessByProfile, SharingDefaultsForm, SharingRulesManager } from '@/components/setup/security-forms';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { describeObject } from '@/lib/metadata/describe';
import { fieldSecurityRows } from '@/lib/security/fields';
import { ADMIN_PROFILE, can, securityLists } from '@/lib/security/queries';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/access'>) => objectTitle(params, (o) => `Access · ${o.label}`, 'Access');

export default function ObjectAccessPage(props: PageProps<'/setup/objects/[object]/access'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <ObjectAccess {...props} />
    </Suspense>
  );
}

/** Everything about who reaches this object's records: profiles, sharing default, rules and fields. */
async function ObjectAccess({ params }: PageProps<'/setup/objects/[object]/access'>) {
  const { object } = await params;
  const cu = await requireDeveloperSetup();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const { profiles, roles, rules } = await securityLists(cu.org.id);
  const profs = profiles.map((p) => ({ id: p.id, name: p.name, locked: p.name === ADMIN_PROFILE }));
  const canProfiles = can(cu, 'manageProfiles');
  const canSharing = can(cu, 'customizeApplication');
  return (
    <div className="space-y-4">
      <ObjectAccessByProfile objectApi={obj.apiName} canEdit={canProfiles} rows={profiles.map((p) => ({ id: p.id, name: p.name, locked: p.name === ADMIN_PROFILE, perm: p.objectPermissions[obj.apiName] || {} }))} />
      <SharingDefaultsForm canEdit={canSharing} rows={[{ api: obj.apiName, label: obj.label, apps: '', value: obj.defaultSharing }]} />
      <SharingRulesManager canEdit={canSharing} fixedObject={obj.apiName} rules={rules.filter((r) => r.objectApiName === obj.apiName)} roles={roles} objects={[{ api: obj.apiName, label: obj.label }]} />
      <FieldPermissionGrid
        objectApi={obj.apiName}
        canEdit={canProfiles}
        profiles={profs}
        fields={fieldSecurityRows(obj)}
        initial={Object.fromEntries(profiles.map((p) => [p.id, p.fieldPermissions[obj.apiName] || {}]))}
      />
      <p className="text-xs text-muted">
        All objects at once: <Link href="/setup/sharing" className="text-el hover:underline">Sharing</Link> · <Link href="/setup/profiles" className="text-el hover:underline">Profiles</Link>
      </p>
    </div>
  );
}
