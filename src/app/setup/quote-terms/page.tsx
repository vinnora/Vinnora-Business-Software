import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { QuoteTermsForm } from '@/components/setup/quote-terms-form';
import { settingOutsideApp } from '@/components/setup/app-gate';
import { hasSystemPermission, isDeveloper, requireSetupAccess } from '@/lib/auth/current';
import { defaultTermsFor, quoteTermsOf } from '@/lib/crm/quote-terms';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Quotation Terms' };

export default function QuoteTermsPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <QuoteTerms />
    </Suspense>
  );
}

async function QuoteTerms() {
  const cu = await requireSetupAccess();
  const elsewhere = await settingOutsideApp(cu, '/setup/quote-terms');
  if (elsewhere) return elsewhere;
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  const t = quoteTermsOf(cu.org.settings?.quoteTerms, cu.org.city, cu.org.settings?.businessType);
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Quotation Terms</h1>
        <p className="text-sm text-muted">Standard terms &amp; conditions filled into every new quotation. You can still edit them on each quotation.</p>
      </div>
      <QuoteTermsForm initial={t} suggested={defaultTermsFor(cu.org.settings?.businessType)} canEditChoices={isDeveloper(cu)} />
    </div>
  );
}
