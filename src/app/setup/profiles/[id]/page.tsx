import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { FieldPermissionGrid, ObjectPermissionGrid, ProfileSettingsForm } from '@/components/setup/security-forms';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { describeObject } from '@/lib/metadata/describe';
import { listApps } from '@/lib/metadata/queries';
import { SYSTEM_PERMISSIONS } from '@/lib/metadata/seed';
import { ADMIN_PROFILE, can, objectsWithApps, securityLists } from '@/lib/security/queries';
import { fieldSecurityRows } from '@/lib/security/fields';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Profile' };

export default function ProfilePage(props: PageProps<'/setup/profiles/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Profile {...props} />
    </Suspense>
  );
}

const TABS = [
  { key: 'settings', label: 'Overall & Apps' },
  { key: 'objects', label: 'Object Access' },
  { key: 'fields', label: 'Field Access' },
];

async function Profile({ params, searchParams }: PageProps<'/setup/profiles/[id]'>) {
  const { id } = await params;
  const sp = await searchParams;
  const tab = TABS.some((t) => t.key === sp.tab) ? String(sp.tab) : 'settings';
  const cu = await requireDeveloperSetup();
  const { profiles, users } = await securityLists(cu.org.id);
  const p = profiles.find((x) => x.id === id);
  if (!p) notFound();
  const locked = p.name === ADMIN_PROFILE;
  const canEdit = can(cu, 'manageProfiles');
  const base = `/setup/profiles/${p.id}`;
  const members = users.filter((u) => u.isActive && u.profileId === p.id);

  let body: React.ReactNode;
  if (tab === 'objects') {
    const objs = await objectsWithApps(cu.org.id);
    body = <ObjectPermissionGrid profileId={p.id} locked={locked} canEdit={canEdit} rows={objs.map((o) => ({ api: o.apiName, label: o.label, apps: o.apps, perm: p.objectPermissions[o.apiName] || {} }))} />;
  } else if (tab === 'fields') {
    const objs = (await objectsWithApps(cu.org.id)).filter((o) => locked || p.objectPermissions[o.apiName]?.read || p.systemPermissions?.viewAllData);
    const chosen = objs.find((o) => o.apiName === sp.object) ?? objs[0];
    const obj = chosen ? await describeObject(cu.org.id, chosen.apiName) : null;
    body = (
      <div className="space-y-3">
        <form className="flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="tab" value="fields" />
          <label htmlFor="fs-object" className="font-medium">
            Object
          </label>
          <select id="fs-object" name="object" defaultValue={chosen?.apiName} className="field-input !w-72">
            {objs.map((o) => (
              <option key={o.apiName} value={o.apiName}>
                {o.label}
              </option>
            ))}
          </select>
          <button className="btn-secondary">Show</button>
          <span className="text-xs text-muted">Objects this profile can read.</span>
        </form>
        {obj ? (
          <FieldPermissionGrid
            key={obj.apiName}
            objectApi={obj.apiName}
            canEdit={canEdit}
            profiles={[{ id: p.id, name: p.name, locked }]}
            fields={fieldSecurityRows(obj)}
            initial={{ [p.id]: p.fieldPermissions[obj.apiName] || {} }}
          />
        ) : (
          <p className="card p-6 text-sm text-muted">This profile can’t read any object yet. Give it object access first.</p>
        )}
      </div>
    );
  } else {
    const apps = (await listApps(cu.org.id)).map((a) => ({ apiName: a.apiName, label: a.label }));
    body = <ProfileSettingsForm profile={p} permissions={SYSTEM_PERMISSIONS} apps={apps} locked={locked} canEdit={canEdit} />;
  }

  return (
    <div className="space-y-4">
      <Link href="/setup/profiles" className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> Profiles
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{p.name}</h1>
        <p className="text-sm text-muted">
          {members.length ? `${members.length} active user${members.length > 1 ? 's' : ''}: ${members.slice(0, 6).map((u) => u.name).join(', ')}${members.length > 6 ? '…' : ''}` : 'No active users.'}
        </p>
      </div>
      <nav className="-mb-px flex gap-1 border-b border-line" aria-label="Profile settings">
        {TABS.map((t) => (
          <Link key={t.key} href={`${base}?tab=${t.key}`} aria-current={t.key === tab ? 'page' : undefined} className={`border-b-2 px-3 py-2.5 text-sm ${t.key === tab ? 'border-[var(--el-primary)] font-medium text-el-dark' : 'border-transparent text-gray-600 hover:border-gray-300'}`}>
            {t.label}
          </Link>
        ))}
      </nav>
      {body}
    </div>
  );
}
