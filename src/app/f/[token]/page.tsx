import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { WebEnquiryForm } from '@/components/web-form/web-enquiry-form';
import { formByToken, formFields } from '@/lib/crm/web-form';

export const metadata: Metadata = { title: 'Enquiry', robots: { index: false } };

/** Public enquiry form, linked from or embedded in the customer's website. */
export default function WebFormPage(props: PageProps<'/f/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto mt-10 h-96 w-full max-w-lg animate-pulse rounded-2xl bg-gray-100" />}>
      <WebForm {...props} />
    </Suspense>
  );
}

async function WebForm({ params }: PageProps<'/f/[token]'>) {
  const { token } = await params;
  const found = await formByToken(token);
  if (!found) notFound();
  const meta = await formFields(found.orgId, found.form.fields);
  if (!meta) notFound();
  return (
    <main className="flex flex-1 justify-center bg-gray-50 px-4 py-8">
      <div className="w-full max-w-lg">
        <WebEnquiryForm
          token={token}
          orgName={found.orgName}
          title={found.form.title}
          intro={found.form.intro}
          fields={meta.fields.map((f) => ({
            apiName: f.apiName,
            label: f.apiName === 'name' ? 'Your name' : f.label,
            type: f.type,
            required: f.apiName === 'name' || f.apiName === 'mobile',
            options: f.type === 'picklist' ? (f.settings.values || []).filter((v) => v.isActive !== false).map((v) => v.value) : undefined,
          }))}
        />
      </div>
    </main>
  );
}
