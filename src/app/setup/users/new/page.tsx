import Link from 'next/link';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { UserForm } from '@/components/setup/security-forms';
import { requireSetupAccess } from '@/lib/auth/current';
import { can, securityLists } from '@/lib/security/queries';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'New User' };

export default function NewUserPage() {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <NewUser />
    </Suspense>
  );
}

async function NewUser() {
  const cu = await requireSetupAccess();
  const { users, profiles, roles } = await securityLists(cu.org.id);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href="/setup/users" className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> Users
      </Link>
      <h1 className="text-2xl font-semibold">New User</h1>
      <UserForm user={null} profiles={profiles} roles={roles} people={users.filter((u) => u.isActive)} canEdit={can(cu, 'manageUsers')} />
    </div>
  );
}
