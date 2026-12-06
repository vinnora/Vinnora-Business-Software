import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { DocumentView } from '@/components/print/document-view';
import { openShareToken } from '@/lib/crm/share-link';

export const metadata: Metadata = { title: 'Document', robots: { index: false, follow: false } };

/** What a customer sees from a WhatsApp link: the document, with Download PDF. No sign-in. */
export default function SharedDocumentPage(props: PageProps<'/d/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto my-10 h-[80vh] w-full max-w-[210mm] animate-pulse rounded bg-gray-100" />}>
      <Shared {...props} />
    </Suspense>
  );
}

async function Shared({ params }: PageProps<'/d/[token]'>) {
  const { token } = await params;
  // Rendered for each visit: the document can change after the link is sent.
  await connection();
  const doc = await openShareToken(token);
  if (!doc) notFound();
  return <DocumentView cu={doc.cu} object={doc.object} id={doc.id} backHref={null} />;
}
