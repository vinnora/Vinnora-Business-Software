import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ObjectForm } from '@/components/setup/object-form';
import { isDeveloper, requireSetupAccess } from '@/lib/auth/current';
import { describeObject } from '@/lib/metadata/describe';
import { listApps } from '@/lib/metadata/queries';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/setup/objects/[object]'>) => objectTitle(params, (o) => `${o.label}`, 'Object');

export default function ObjectDetailsPage(props: PageProps<'/setup/objects/[object]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Details {...props} />
    </Suspense>
  );
}

async function Details({ params }: PageProps<'/setup/objects/[object]'>) {
  const { object } = await params;
  const cu = await requireSetupAccess();
  // Subscribers arrange the page and rename fields; the object itself is a developer control.
  if (!isDeveloper(cu)) redirect(`/setup/objects/${encodeURIComponent(object)}/layouts`);
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const apps = await listApps(cu.org.id);
  return (
    <ObjectForm
      apps={apps.map((a) => ({ apiName: a.apiName, label: a.label }))}
      initial={{
        apiName: obj.apiName,
        isCustom: obj.isCustom,
        label: obj.label,
        pluralLabel: obj.pluralLabel,
        description: obj.description || '',
        nameFieldLabel: obj.nameFieldLabel,
        nameFieldType: obj.nameFieldType === 'autonumber' ? 'autonumber' : 'text',
        autoNumberFormat: obj.autoNumberFormat || '',
        icon: obj.icon,
        defaultSharing: obj.defaultSharing as 'private',
        allowActivities: obj.allowActivities,
        allowReports: obj.allowReports,
        allowSearch: obj.allowSearch,
        trackHistory: obj.trackHistory,
      }}
    />
  );
}
