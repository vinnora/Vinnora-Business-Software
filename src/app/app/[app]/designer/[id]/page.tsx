import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { rawRecord, str } from '@/lib/finance/system';
import { canMarket, mkt } from '@/lib/marketing/common';
import { parseBlocks } from '@/lib/marketing/email-design';
import { saveEmailDesign, testCampaign } from '@/lib/marketing/actions';
import { EmailDesigner } from '@/components/marketing/controls';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Email Designer' };

/** The drag-and-drop email designer of an email campaign. */
export default function DesignerPage(props: PageProps<'/app/[app]/designer/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-[80vh] animate-pulse" />}>
      <Designer {...props} />
    </Suspense>
  );
}

async function Designer({ params }: PageProps<'/app/[app]/designer/[id]'>) {
  const { app, id } = await params;
  const cu = await requireUser();
  if (!objectAccess(cu, 'EmailCampaign').read) notFound();
  const c = await rawRecord(cu.org.id, 'EmailCampaign', id);
  if (!c) notFound();
  const editable = canMarket(cu) && objectAccess(cu, 'EmailCampaign').edit && (['Draft', 'Scheduled'].includes(str(c.data.status)) || c.data.isTemplate === true);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs text-muted">
            <Link href={`/app/${app}/EmailCampaign/${c.id}`} className="underline">
              {c.name}
            </Link>{' '}
            · {str(c.data.status)}
          </p>
          <h1 className="text-2xl font-semibold">Email Designer</h1>
        </div>
        {!editable && <p className="text-sm text-amber-700">Sent emails can’t be changed: copy the campaign to reuse the design.</p>}
      </div>
      <EmailDesigner
        id={c.id}
        name={c.name}
        initial={{ blocks: parseBlocks(c.data.blocks), theme: str(c.data.theme) || 'Clean', subject: str(c.data.subject), previewText: str(c.data.previewText) }}
        footer={mkt(cu.org.settings).footer ?? ''}
        readOnly={!editable}
        save={saveEmailDesign}
        test={testCampaign}
        defaultTestTo={str(c.data.testEmails) || cu.user.email || ''}
      />
    </div>
  );
}
