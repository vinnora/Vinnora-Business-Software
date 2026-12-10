import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import { DocTemplateGallery, EmailSampleList } from '@/components/templates/template-gallery';
import { appTitle, isAppKey } from '@/lib/app-catalog';
import { requireSetupAccess } from '@/lib/auth/current';
import { rawRecords, str } from '@/lib/finance/system';
import { financeOf } from '@/lib/finance/settings';
import { describeObject } from '@/lib/metadata/describe';
import { appSubscribed } from '@/lib/pricing';
import { DOC_PLURAL, DOC_TEMPLATE_APP } from '@/lib/templates/documents';
import { EMAIL_SAMPLES, EMAIL_TEMPLATE_OBJECTS } from '@/lib/templates/email-samples';
import { currentSetupApp } from '@/lib/setup/current-app';
import { companyDetails, recordApp } from '@/lib/templates/page-data';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/templates'>) => objectTitle(params, (o) => `${o.label} Templates`, 'Templates');

export default function TemplatesPage(props: PageProps<'/setup/objects/[object]/templates'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Templates {...props} />
    </Suspense>
  );
}

/**
 * The object's ready-made templates. Printed document templates belong to one app (invoices to
 * Finance…) and show only in that app's settings; email templates are common to every app.
 */
async function Templates({ params }: PageProps<'/setup/objects/[object]/templates'>) {
  const { object } = await params;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const base = `/setup/objects/${obj.apiName}/templates`;
  const scope = (await currentSetupApp(cu))?.apiName ?? null;
  const docApp = DOC_TEMPLATE_APP[obj.apiName];
  const hasEmail = EMAIL_TEMPLATE_OBJECTS.includes(obj.apiName);
  const settings = cu.org.settings ?? {};

  const emailApp = hasEmail ? await recordApp(cu, (await describeObject(cu.org.id, 'EmailTemplate'))!, scope) : null;
  const mine = hasEmail
    ? (await rawRecords(cu.org.id, 'EmailTemplate', undefined, 500)).filter((t) => t.data.relatedObject === obj.apiName).sort((a, b) => a.name.localeCompare(b.name))
    : [];

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-lg font-semibold">Templates</h2>
        <p className="text-sm text-muted">Ready-made {docApp ? 'documents and emails' : 'emails'} for {obj.pluralLabel.toLowerCase()}. Preview, customise and save your own.</p>
      </div>

      {docApp && (
        <section className="space-y-3">
          <div>
            <h2 className="font-semibold">Printed {obj.label.toLowerCase()} templates</h2>
            <p className="text-sm text-muted">The look of every {obj.label.toLowerCase()} you print, download as PDF or share with a link. Part of {appTitle(docApp)}.</p>
          </div>
          {!appSubscribed(cu.org.subscription, docApp) ? (
            <p className="card p-4 text-sm text-muted">{obj.label} templates come with the {appTitle(docApp)} app, which is not in your plan.</p>
          ) : scope !== docApp ? (
            <div className="card flex flex-wrap items-center gap-3 p-4 text-sm">
              <p className="min-w-0 flex-1 text-muted">
                {obj.label} templates are {appTitle(docApp)} settings{scope ? `, not ${isAppKey(scope) ? appTitle(scope) : scope}` : ''}.
              </p>
              {/* Full page load: the Settings menu and header change app too. */}
              <a href={`${base}?app=${docApp}`} className="btn-secondary">
                Switch to {appTitle(docApp)} <ArrowRight className="h-4 w-4" />
              </a>
            </div>
          ) : (
            <DocTemplateGallery
              object={obj.apiName}
              plural={DOC_PLURAL[obj.apiName] ?? obj.pluralLabel.toLowerCase()}
              saved={(settings.documents?.templates ?? []).filter((t) => t.object === obj.apiName)}
              activeId={settings.documents?.active?.[obj.apiName] ?? ''}
              company={companyDetails(cu.org)}
              base={base}
              standard={financeOf(settings).template}
            />
          )}
        </section>
      )}

      {hasEmail && (
        <section className="space-y-3">
          <div>
            <h2 className="font-semibold">Email templates</h2>
            <p className="text-sm text-muted">
              For the Send email button on {obj.pluralLabel.toLowerCase()}, in every app. Each template sets its sender (name, send-from address, reply-to) and recipients (the record&apos;s contact, the customer, the owner or fixed addresses, with CC and BCC).
            </p>
          </div>
          <EmailSampleList object={obj.apiName} samples={EMAIL_SAMPLES[obj.apiName] ?? []} added={mine.map((t) => t.name)} recordHref={emailApp ? `/app/${emailApp}/EmailTemplate` : ''} />
          <div className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
              <h3 className="text-sm font-semibold">Your {obj.label.toLowerCase()} email templates</h3>
              {emailApp && (
                <Link href={`/app/${emailApp}/EmailTemplate/new?relatedObject=${obj.apiName}&returnTo=${encodeURIComponent(`/app/${emailApp}/EmailTemplate`)}`} className="btn-secondary !py-1 text-xs">
                  <Plus className="h-3.5 w-3.5" /> New email template
                </Link>
              )}
            </div>
            {mine.length === 0 ? (
              <p className="p-4 text-sm text-muted">None yet. Add a ready-made one above or create your own.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-left text-xs text-muted">
                  <tr>
                    <th className="px-4 py-2 font-medium">Name</th>
                    <th className="px-4 py-2 font-medium">Subject</th>
                    <th className="px-4 py-2 font-medium">From</th>
                    <th className="px-4 py-2 font-medium">To</th>
                    <th className="px-4 py-2 font-medium">Active</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {mine.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-2">
                        {emailApp ? (
                          <Link href={`/app/${emailApp}/EmailTemplate/${t.id}`} className="font-medium text-el hover:underline">
                            {t.name}
                          </Link>
                        ) : (
                          t.name
                        )}
                      </td>
                      <td className="max-w-xs truncate px-4 py-2 text-gray-700">{str(t.data.subject)}</td>
                      <td className="px-4 py-2 text-gray-700">{str(t.data.fromName) || 'The sender'}{str(t.data.fromAddress) ? ` <${str(t.data.fromAddress)}>` : ''}</td>
                      <td className="px-4 py-2 text-gray-700">
                        {str(t.data.sendTo) || 'Record Contact'}
                        {str(t.data.cc) ? ' · CC' : ''}
                      </td>
                      <td className="px-4 py-2">{t.data.isActive === false ? 'No' : 'Yes'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {!docApp && !hasEmail && <p className="card p-6 text-sm text-muted">{obj.pluralLabel} have no templates yet.</p>}
    </div>
  );
}
