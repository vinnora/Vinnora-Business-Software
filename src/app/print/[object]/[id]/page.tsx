import type { Metadata } from 'next';
import { Suspense } from 'react';
import { DocumentView } from '@/components/print/document-view';
import { requireUser } from '@/lib/auth/current';

export const metadata: Metadata = { title: 'Print' };

export default function PrintPage(props: PageProps<'/print/[object]/[id]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-[80vh] w-full max-w-[210mm] animate-pulse rounded bg-gray-100" />}>
      <Print {...props} />
    </Suspense>
  );
}

async function Print({ params, searchParams }: PageProps<'/print/[object]/[id]'>) {
  const { object, id } = await params;
  const sp = await searchParams;
  const app = typeof sp.app === 'string' && /^[a-z0-9_-]{1,40}$/i.test(sp.app) ? sp.app : 'crm';
  const cu = await requireUser();
  return <DocumentView cu={cu} object={object} id={id} backHref={`/app/${app}/${object}/${id}`} />;
}
