import { Suspense } from 'react';
import { PasswordForm } from '@/components/profile/forms';
import { DevicesForm, TwoStepForm } from '@/components/profile/security-forms';
import { requireUser } from '@/lib/auth/current';
import { deviceName, devicesOf } from '@/lib/auth/devices';
import { readSession } from '@/lib/auth/session';
import { DEFAULT_SESSION_HOURS } from '@/lib/auth/sharing';
import { twoStepOf } from '@/lib/auth/two-step';
import { twoStepRequired } from '@/lib/auth/two-step-rule';
import { formatDateIN, formatDateTimeIN } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Sign-in & Security' };

export default function SecurityPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Security />
    </Suspense>
  );
}

async function Security() {
  const cu = await requireUser({ whileLocked: true });
  const [here, on, devices] = await Promise.all([readSession(), twoStepOf(cu.user.id), devicesOf(cu.user.id, cu.org.settings?.security?.sessionHours ?? DEFAULT_SESSION_HOURS)]);
  const tz = cu.org.timezone;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Sign-in &amp; Security</h1>
        <p className="text-sm text-muted">Your password, two-step sign-in and the devices you use.</p>
      </div>
      <TwoStepForm on={on && { recoveryLeft: on.recoveryLeft, since: formatDateIN(on.since, tz) }} required={twoStepRequired(cu.profile?.systemPermissions, cu.org)} />
      <DevicesForm
        devices={devices.map((d) => ({
          id: d.id,
          name: deviceName(d.device),
          here: d.id === here?.id,
          detail: [`Signed in ${formatDateTimeIN(d.createdAt, tz)}`, `last used ${formatDateTimeIN(d.lastSeenAt, tz)}`, d.ip].filter(Boolean).join(' · '),
        }))}
      />
      <PasswordForm />
    </div>
  );
}
