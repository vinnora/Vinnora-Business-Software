import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { ConvertForm } from '@/components/records/convert-form';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { getRecord, listRecords, RecordError, searchRecords } from '@/lib/data/records';
import { dateFromToday } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Convert Enquiry' };

export default function ConvertPage(props: PageProps<'/app/[app]/[object]/[id]/convert'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Convert {...props} />
    </Suspense>
  );
}

async function Convert({ params }: PageProps<'/app/[app]/[object]/[id]/convert'>) {
  const { app, object, id } = await params;
  if (object !== 'Enquiry') notFound();
  const cu = await requireUser();
  let record;
  try {
    record = (await getRecord(cu, 'Enquiry', id)).record;
  } catch (e) {
    if (e instanceof RecordError) notFound();
    throw e;
  }
  const appHref = `/app/${app}`;
  const self = `${appHref}/Enquiry/${id}`;
  if (record.values.isConverted === true) redirect(self);
  if (!record.access.edit) return <p className="card p-8 text-center text-muted">You can&apos;t convert this enquiry.</p>;
  const e = record.values;
  const company = String(e.company || '').trim();

  // Likely matches, so the same company or person isn't created twice.
  const customers = company && objectAccess(cu, 'Customer').read ? await searchRecords(cu, 'Customer', company, 5).catch(() => []) : [];
  const contactMatches = new Map<string, string>();
  if (objectAccess(cu, 'Contact').read) {
    for (const [field, value] of [
      ['email', e.email],
      ['mobile', e.mobile],
    ] as const) {
      if (typeof value !== 'string' || !value.trim()) continue;
      const { records } = await listRecords(cu, 'Contact', { filters: [{ field, operator: 'equals', value: value.trim() }], pageSize: 5 }).catch(() => ({ records: [] }));
      for (const r of records) contactMatches.set(r.id, String(r.values.name ?? ''));
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href={self} className="inline-flex items-center gap-1 text-sm text-el hover:underline">
        <ChevronLeft className="h-4 w-4" /> {String(e.name || 'Enquiry')}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">Convert Enquiry</h1>
        <p className="text-sm text-muted">Turn {String(e.name || 'this enquiry')} into a customer and contact, and start a deal. The enquiry is kept and marked Converted.</p>
      </div>
      <ConvertForm
        appHref={appHref}
        enquiryId={id}
        personName={String(e.name || '')}
        company={company || String(e.name || '')}
        customers={customers.map((c) => ({ id: c.id, name: c.name }))}
        contacts={[...contactMatches].map(([cid, name]) => ({ id: cid, name }))}
        canCreateDeal={objectAccess(cu, 'Deal').create}
        defaults={{
          dealName: `${company || String(e.name || '')} – ${String(e.requirement || 'New deal')}`.slice(0, 120),
          amount: e.expectedValue != null ? String(e.expectedValue) : '',
          closeDate: dateFromToday(cu.org.timezone, 30),
        }}
      />
    </div>
  );
}
