import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { ResetPasswordForm, ResetTwoStepForm, UserForm } from '@/components/setup/security-forms';
import { isDeveloper, requireSetupAccess } from '@/lib/auth/current';
import { can, securityLists } from '@/lib/security/queries';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'User' };

export default function UserPage(props: PageProps<'/setup/users/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <UserDetail {...props} />
    </Suspense>
  );
}

async function UserDetail({ params }: PageProps<'/setup/users/[id]'>) {
  const { id } = await params;
  const cu = await requireSetupAccess();
  const { users, profiles, roles } = await securityLists(cu.org.id);
  const user = users.find((u) => u.id === id);
  if (!user) notFound();
  const profile = profiles.find((p) => p.id === user.profileId);
  const canEdit = can(cu, 'manageUsers');
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href="/setup/users" className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> Users
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{user.name}</h1>
        {profile && (
          <p className="text-sm text-muted">
            Profile:{' '}
            {isDeveloper(cu) ? (
              <Link href={`/setup/profiles/${profile.id}`} className="text-el hover:underline">
                {profile.name}
              </Link>
            ) : (
              profile.name
            )}
          </p>
        )}
      </div>
      <UserForm user={user} profiles={profiles} roles={roles} people={users.filter((u) => u.isActive)} canEdit={canEdit} />
      <ResetPasswordForm userId={user.id} canEdit={canEdit} />
      {id !== cu.user.id && <ResetTwoStepForm userId={user.id} on={user.twoStep} canEdit={canEdit} />}
    </div>
  );
}
