import { Suspense } from 'react';
import { RoleManager } from '@/components/setup/security-forms';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { can, securityLists } from '@/lib/security/queries';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Roles' };

export default function RolesPage() {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Roles />
    </Suspense>
  );
}

async function Roles() {
  const cu = await requireDeveloperSetup();
  const { users, roles } = await securityLists(cu.org.id);
  const members: Record<string, string[]> = {};
  for (const u of users) if (u.isActive && u.roleId) (members[u.roleId] ||= []).push(u.name);
  const noRole = users.filter((u) => u.isActive && !u.roleId).length;
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Roles</h1>
        <p className="text-sm text-muted">Your organisation chart for records. Give each user a role from Settings → Users.</p>
      </div>
      <RoleManager roles={roles} members={members} canEdit={can(cu, 'manageUsers') || can(cu, 'customizeApplication')} />
      {noRole > 0 && roles.length > 0 && <p className="text-xs text-muted">{noRole} active user{noRole > 1 ? 's have' : ' has'} no role: they reach only their own records and what is shared with them.</p>}
    </div>
  );
}
