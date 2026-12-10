import Link from 'next/link';
import { Suspense } from 'react';
import { Plus } from 'lucide-react';
import { requireSetupAccess } from '@/lib/auth/current';
import { can, securityLists } from '@/lib/security/queries';
import { formatDateTimeIN } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Users' };

export default function UsersPage(props: PageProps<'/setup/users'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <UsersList {...props} />
    </Suspense>
  );
}

const when = (d: Date | null) => (d ? formatDateTimeIN(d) : 'Never');

async function UsersList({ searchParams }: PageProps<'/setup/users'>) {
  const cu = await requireSetupAccess();
  const sp = await searchParams;
  const showAll = sp.show === 'all';
  const { users, profiles, roles } = await securityLists(cu.org.id);
  const profileName = new Map(profiles.map((p) => [p.id, p.name]));
  const roleName = new Map(roles.map((r) => [r.id, r.name]));
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const rows = users.filter((u) => showAll || u.isActive);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Users</h1>
          <p className="text-sm text-muted">People who can sign in. The profile says what they may do; the role says whose records they reach.</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Link href={showAll ? '/setup/users' : '/setup/users?show=all'} className="btn-secondary">
            {showAll ? 'Active only' : 'Show inactive too'}
          </Link>
          {can(cu, 'manageUsers') && (
            <Link href="/setup/users/new" className="btn-primary">
              <Plus className="h-4 w-4" /> New User
            </Link>
          )}
        </div>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5">Name</th>
              <th className="px-4 py-2.5">Email</th>
              <th className="px-4 py-2.5">Profile</th>
              <th className="px-4 py-2.5">Role</th>
              <th className="px-4 py-2.5">Manager</th>
              <th className="px-4 py-2.5">Last sign-in</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id} className={`border-b border-line last:border-0 hover:bg-gray-50 ${u.isActive ? '' : 'text-muted'}`}>
                <td className="px-4 py-2">
                  <Link href={`/setup/users/${u.id}`} className="font-medium text-el hover:underline">
                    {u.name}
                  </Link>
                  {!u.isActive && <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs">Inactive</span>}
                  {u.title && <span className="block text-xs text-muted">{u.title}</span>}
                </td>
                <td className="px-4 py-2">{u.email}</td>
                <td className="px-4 py-2">{(u.profileId && profileName.get(u.profileId)) || '—'}</td>
                <td className="px-4 py-2">{(u.roleId && roleName.get(u.roleId)) || '—'}</td>
                <td className="px-4 py-2">{(u.managerId && userName.get(u.managerId)) || '—'}</td>
                <td className="px-4 py-2 text-gray-600">{when(u.lastLoginAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
