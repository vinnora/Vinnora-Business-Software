import { Suspense } from 'react';
import { CompanyForm } from '@/components/profile/forms';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { STATES } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Company Details' };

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
        <h1 className="text-2xl font-semibold">Company Details</h1>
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
          logo: o.settings?.logo ?? '',
          payment: {
            upiId: o.settings?.payment?.upiId ?? '',
            payeeName: o.settings?.payment?.payeeName ?? '',
            bankName: o.settings?.payment?.bankName ?? '',
            accountName: o.settings?.payment?.accountName ?? '',
            accountNumber: o.settings?.payment?.accountNumber ?? '',
            ifsc: o.settings?.payment?.ifsc ?? '',
            branch: o.settings?.payment?.branch ?? '',
          },
        }}
      />
    </div>
  );
}
