import Link from 'next/link';
import { Suspense } from 'react';
import { NewProfileForm } from '@/components/setup/security-forms';
import { requireDeveloperSetup } from '@/lib/auth/current';
import { can, securityLists } from '@/lib/security/queries';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Profiles' };

export default function ProfilesPage() {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Profiles />
    </Suspense>
  );
}

async function Profiles() {
  const cu = await requireDeveloperSetup();
  const { users, profiles } = await securityLists(cu.org.id);
  const count = (id: string) => users.filter((u) => u.isActive && u.profileId === id).length;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Profiles</h1>
        <p className="text-sm text-muted">A profile is what a group of users may do: overall permissions, the apps they open, and their access to each object and field.</p>
      </div>
      {can(cu, 'manageProfiles') && <NewProfileForm profiles={profiles} />}
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5">Profile</th>
              <th className="px-4 py-2.5">Description</th>
              <th className="px-4 py-2.5 text-right">Active users</th>
              <th className="px-4 py-2.5">Type</th>
            </tr>
          </thead>
          <tbody>
            {profiles.map((p) => (
              <tr key={p.id} className="border-b border-line last:border-0 hover:bg-gray-50">
                <td className="px-4 py-2">
                  <Link href={`/setup/profiles/${p.id}`} className="font-medium text-el hover:underline">
                    {p.name}
                  </Link>
                </td>
                <td className="px-4 py-2 text-gray-600">{p.description || '—'}</td>
                <td className="px-4 py-2 text-right tabular-nums">{count(p.id)}</td>
                <td className="px-4 py-2">
                  <span className={`rounded px-2 py-0.5 text-xs ${p.isSystem ? 'bg-gray-100 text-gray-700' : 'bg-violet-50 text-violet-700'}`}>{p.isSystem ? 'Standard' : 'Custom'}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
