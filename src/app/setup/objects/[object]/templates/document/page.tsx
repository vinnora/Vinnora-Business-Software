import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { DocTemplateEditor } from '@/components/templates/doc-template-editor';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { financeOf } from '@/lib/finance/settings';
import { describeObject } from '@/lib/metadata/describe';
import { appSubscribed } from '@/lib/pricing';
import { DOC_PLURAL, DOC_TEMPLATE_APP, draftFromSample, type DocDraft } from '@/lib/templates/documents';
import { currentSetupApp } from '@/lib/setup/current-app';
import { companyDetails } from '@/lib/templates/page-data';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]/templates/document'>) => objectTitle(params, (o) => `${o.label} Template`, 'Template');

export default function DocumentTemplatePage(props: PageProps<'/setup/objects/[object]/templates/document'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Editor {...props} />
    </Suspense>
  );
}

/** Customise a printed template: ?sample=<ready-made key> starts a new one, ?id=<saved id> edits one. */
async function Editor({ params, searchParams }: PageProps<'/setup/objects/[object]/templates/document'>) {
  const { object } = await params;
  const sp = await searchParams;
  const cu = await requireSetupAccess();
  const obj = await describeObject(cu.org.id, object);
  const docApp = obj ? DOC_TEMPLATE_APP[obj.apiName] : undefined;
  if (!obj || !docApp) notFound();
  const back = `/setup/objects/${obj.apiName}/templates`;
  // App specific: only from the settings of the app the document belongs to.
  if (!hasSystemPermission(cu, 'customizeApplication') || !appSubscribed(cu.org.subscription, docApp) || (await currentSetupApp(cu))?.apiName !== docApp) redirect(back);

  const docs = cu.org.settings?.documents;
  const saved = typeof sp.id === 'string' ? docs?.templates?.find((t) => t.id === sp.id && t.object === obj.apiName) : undefined;
  const fromSample = typeof sp.sample === 'string' ? draftFromSample(obj.apiName, sp.sample, financeOf(cu.org.settings).template) : null;
  const draft: DocDraft | null = saved ? (({ id: _i, updatedAt: _u, ...rest }) => (void _i, void _u, rest))(saved) : fromSample;
  if (!draft) redirect(back);

  return (
    <div className="space-y-4">
      <div>
        <Link href={back} className="inline-flex items-center gap-1 text-sm text-el hover:underline">
          <ChevronLeft className="h-4 w-4" /> Templates
        </Link>
        <h2 className="mt-1 text-lg font-semibold">{saved ? `Edit “${saved.name}”` : `New ${obj.label.toLowerCase()} template from “${draft.name}”`}</h2>
      </div>
      <DocTemplateEditor
        object={obj.apiName}
        plural={DOC_PLURAL[obj.apiName] ?? obj.pluralLabel.toLowerCase()}
        initial={draft}
        id={saved?.id}
        name={saved ? saved.name : `My ${draft.name}`}
        company={companyDetails(cu.org)}
        backHref={back}
        active={Boolean(saved && docs?.active?.[obj.apiName] === saved.id)}
      />
    </div>
  );
}
