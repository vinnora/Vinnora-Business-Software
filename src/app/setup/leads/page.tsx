import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { and, asc, eq } from 'drizzle-orm';
import { LeadSettingsForm } from '@/components/setup/lead-settings-form';
import { settingOutsideApp } from '@/components/setup/app-gate';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Enquiry Settings' };

export default function LeadsSettingsPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Leads />
    </Suspense>
  );
}

async function Leads() {
  const cu = await requireSetupAccess();
  const elsewhere = await settingOutsideApp(cu, '/setup/leads');
  if (elsewhere) return elsewhere;
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  const db = await getDb();
  const people = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(eq(users.orgId, cu.org.id), eq(users.isActive, true)))
    .orderBy(asc(users.name));
  const s = cu.org.settings ?? {};
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Enquiries</h1>
        <p className="text-sm text-muted">How new enquiries are scored and who they go to.</p>
      </div>
      <LeadSettingsForm
        people={people}
        initial={{
          scoring: s.leadScoring?.enabled !== false,
          routing: Boolean(s.leadRouting?.enabled),
          userIds: s.leadRouting?.userIds ?? [],
          scope: s.leadRouting?.scope ?? 'external',
        }}
      />
    </div>
  );
}
