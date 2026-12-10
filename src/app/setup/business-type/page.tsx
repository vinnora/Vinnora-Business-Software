import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { BusinessTypeForm } from '@/components/setup/business-type-form';
import { settingOutsideApp } from '@/components/setup/app-gate';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'What You Sell' };

export default function BusinessTypePage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <BusinessType />
    </Suspense>
  );
}

async function BusinessType() {
  const cu = await requireSetupAccess();
  const elsewhere = await settingOutsideApp(cu, '/setup/business-type');
  if (elsewhere) return elsewhere;
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">What You Sell</h1>
        <p className="text-sm text-muted">Goods or services. This sets your deal stages, units, HSN or SAC codes and the ready terms on quotations.</p>
      </div>
      <BusinessTypeForm current={cu.org.settings?.businessType ?? null} />
    </div>
  );
}
