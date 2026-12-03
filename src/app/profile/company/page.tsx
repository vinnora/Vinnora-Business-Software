import { Suspense } from 'react';
import { CompanyForm } from '@/components/profile/forms';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { STATES } from '@/lib/india';

export default function CompanyPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Company />
    </Suspense>
  );
}

async function Company() {
  const cu = await requireUser();
  const o = cu.org;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Company</h1>
        <p className="text-sm text-muted">Business details used across the CRM, quotations and invoices.</p>
      </div>
      <CompanyForm
        readOnly={!hasSystemPermission(cu, 'customizeApplication')}
        initial={{
          name: o.name,
          legalName: o.legalName ?? '',
          gstin: o.gstin ?? '',
          pan: o.pan ?? '',
          state: STATES.find((s) => s.code === o.stateCode)?.name ?? '',
          address: o.address ?? '',
          city: o.city ?? '',
          pincode: o.pincode ?? '',
          fiscalYearStartMonth: o.fiscalYearStartMonth,
          timezone: o.timezone,
        }}
      />
    </div>
  );
}
