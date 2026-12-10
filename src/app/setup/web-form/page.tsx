import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { WebFormSettings } from '@/components/setup/web-form-settings';
import { settingOutsideApp } from '@/components/setup/app-gate';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { formableFields } from '@/lib/crm/web-form';
import { WEB_FORM_DEFAULT_FIELDS, WEB_FORM_REQUIRED } from '@/lib/crm/web-form-fields';
import { describeObject } from '@/lib/metadata/describe';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Web Enquiry Form' };

export default function WebFormSettingsPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Settings />
    </Suspense>
  );
}

async function Settings() {
  const cu = await requireSetupAccess();
  const elsewhere = await settingOutsideApp(cu, '/setup/web-form');
  if (elsewhere) return elsewhere;
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  const enquiry = await describeObject(cu.org.id, 'Enquiry');
  if (!enquiry) return <p className="card p-8 text-center text-muted">The Enquiry object is missing.</p>;
  const h = await headers();
  const host = h.get('x-forwarded-host') || h.get('host') || 'localhost:3000';
  const proto = h.get('x-forwarded-proto') || (host.startsWith('localhost') ? 'http' : 'https');
  const wf = cu.org.settings?.webForm;
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Web Enquiry Form</h1>
        <p className="text-sm text-muted">A contact form for your website. Every submission becomes an enquiry: it is scored, routed and runs your enquiry automations (a welcome email, for example).</p>
      </div>
      <WebFormSettings
        address={wf?.token ? `${proto}://${host}/f/${wf.token}` : null}
        fields={formableFields(enquiry.fields).map((f) => ({ apiName: f.apiName, label: f.apiName === 'name' ? 'Name' : f.label, locked: WEB_FORM_REQUIRED.includes(f.apiName) }))}
        initial={{
          enabled: Boolean(wf?.enabled),
          title: wf?.title ?? `Enquire with ${cu.org.name}`,
          intro: wf?.intro ?? 'Tell us what you need and we will call you back.',
          fields: wf?.fields ?? WEB_FORM_DEFAULT_FIELDS,
          thankYou: wf?.thankYou ?? 'Thank you! We will get back to you shortly.',
        }}
      />
    </div>
  );
}
