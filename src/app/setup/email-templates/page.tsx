import { subscribedApps } from '@/lib/pricing';
import Link from 'next/link';
import { Suspense } from 'react';
import { ArrowRight, Mail } from 'lucide-react';
import { objectInApp } from '@/lib/app-scope';
import { canOpenApp, requireSetupAccess } from '@/lib/auth/current';
import { rawRecords, str } from '@/lib/finance/system';
import { listApps, listObjects } from '@/lib/metadata/queries';
import { EMAIL_SAMPLES, EMAIL_TEMPLATE_OBJECTS } from '@/lib/templates/email-samples';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Email Templates' };

export default function EmailTemplatesPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <EmailTemplates />
    </Suspense>
  );
}

/**
 * Email templates are common to every app: one place listing them all by record, each leading to that
 * object's Templates tab with its ready-made templates and sender / recipient settings.
 */
async function EmailTemplates() {
  const cu = await requireSetupAccess();
  const [objs, apps, mine] = await Promise.all([listObjects(cu.org.id), listApps(cu.org.id), rawRecords(cu.org.id, 'EmailTemplate', undefined, 1000)]);
  const open = apps.filter((a) => canOpenApp(cu, a.apiName));
  // Only records some app of this workspace shows.
  const rows = EMAIL_TEMPLATE_OBJECTS.map((api) => objs.find((o) => o.apiName === api))
    .filter((o): o is NonNullable<typeof o> => Boolean(o) && open.some((a) => objectInApp(a, o!, subscribedApps(cu.org.subscription))))
    .map((o) => ({ obj: o, templates: mine.filter((t) => t.data.relatedObject === o.apiName), ready: EMAIL_SAMPLES[o.apiName]?.length ?? 0 }));

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">Email Templates</h1>
        <p className="text-muted">
          Ready emails for the Send email button on any record, in every app. Each template sets who it comes from (sender name, send-from address, reply-to) and who it goes to (the record&apos;s contact, the customer, the owner or fixed addresses, with CC and BCC).
        </p>
      </div>
      <ul className="card divide-y divide-line">
        {rows.map(({ obj, templates, ready }) => (
          <li key={obj.apiName}>
            <Link href={`/setup/objects/${obj.apiName}/templates`} className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50">
              <Mail className="h-4 w-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{obj.pluralLabel}</span>
                <span className="block truncate text-xs text-muted">
                  {templates.length ? templates.map((t) => `${t.name}${t.data.isActive === false ? ' (inactive)' : ''}`).join(', ') : 'No templates yet'}
                  {templates.some((t) => str(t.data.sendTo) === 'Fixed Address') ? ' · some to fixed addresses' : ''}
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted">
                {templates.length} yours{ready ? ` · ${ready} ready-made` : ''}
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
