import { Suspense } from 'react';
import { MyProfileForm, PasswordForm } from '@/components/profile/forms';
import { requireUser } from '@/lib/auth/current';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Personal Information' };

export default function MyProfilePage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <MyProfile />
    </Suspense>
  );
}

async function MyProfile() {
  const cu = await requireUser();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Personal Information</h1>
        <p className="text-sm text-muted">
          {cu.profile?.name ? `${cu.profile.name} at ${cu.org.name}` : cu.org.name}
        </p>
      </div>
      <MyProfileForm initial={{ name: cu.user.name, email: cu.user.email, phone: cu.user.phone ?? '', title: cu.user.title ?? '' }} />
      <PasswordForm />
    </div>
  );
}
