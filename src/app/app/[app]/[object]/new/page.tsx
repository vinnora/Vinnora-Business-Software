import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ObjectIcon } from '@/components/icons';
import { RecordForm } from '@/components/records/record-form';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { fallbackLayout, formSections } from '@/lib/data/layout-view';
import { recordName } from '@/lib/data/records';
import { describeObject, getRecordTypes, objectLayout } from '@/lib/metadata/describe';
import { isRelationship } from '@/lib/metadata/field-types';
import { objectTitle } from '@/lib/metadata/page-title';

export const generateMetadata = ({ params }: PageProps<'/app/[app]/[object]/new'>) => objectTitle(params, (o) => `New ${o.label}`);

export default function NewRecordPage(props: PageProps<'/app/[app]/[object]/new'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <NewRecord {...props} />
    </Suspense>
  );
}

async function NewRecord({ params, searchParams }: PageProps<'/app/[app]/[object]/new'>) {
  const { app, object } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  if (!objectAccess(cu, obj.apiName).create) return <p className="card p-8 text-center text-muted">You can&apos;t create {obj.pluralLabel.toLowerCase()}.</p>;

  // Record type: ask first when there is a choice.
  const rts = (await getRecordTypes(cu.org.id, obj.id)).filter((r) => r.isActive);
  const chosenRt = rts.find((r) => r.id === sp.rt) || (rts.length === 1 ? rts[0] : undefined);
  if (rts.length > 1 && !chosenRt) {
    const keep = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === 'string'));
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <h1 className="text-xl font-semibold">New {obj.label}: choose a record type</h1>
        <div className="card divide-y divide-line">
          {[...rts].sort((a, b) => Number(b.isDefault) - Number(a.isDefault)).map((r) => {
            keep.set('rt', r.id);
            return (
              <Link key={r.id} href={`/app/${app}/${obj.apiName}/new?${keep}`} className="block px-5 py-3 hover:bg-el-tint/40">
                <div className="font-medium text-el">
                  {r.label} {r.isDefault && <span className="ml-1 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">Default</span>}
                </div>
                {r.description && <div className="text-sm text-muted">{r.description}</div>}
              </Link>
            );
          })}
        </div>
      </div>
    );
  }

  const layout = (await objectLayout(cu.org.id, obj.id)) || fallbackLayout(obj);
  // Pre-fill from the URL (?customer=<id>&stage=…), e.g. "New" on a related list.
  const values: Record<string, unknown> = {};
  const refNames: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) {
    const f = obj.byApi[k];
    if (!f || typeof v !== 'string' || f.isSystem) continue;
    values[k] = v;
    if (isRelationship(f.type) && f.settings.referenceTo) {
      const n = await recordName(cu, f.settings.referenceTo, v);
      if (n) refNames[k] = n;
    }
  }
  const returnTo = typeof sp.returnTo === 'string' && sp.returnTo.startsWith(`/app/${app}/`) ? sp.returnTo : undefined;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-el text-white phone:hidden">
          <ObjectIcon name={obj.icon} className="h-5 w-5" />
        </span>
        <div>
          <p className="text-xs uppercase tracking-wide text-muted phone:hidden">{obj.label}</p>
          <h1 className="text-xl font-semibold">
            New {obj.label}
            {chosenRt && <span className="ml-2 text-sm font-normal text-muted">({chosenRt.label})</span>}
          </h1>
        </div>
      </div>
      <RecordForm
        app={app}
        object={obj.apiName}
        objectLabel={obj.label}
        id={null}
        sections={formSections(cu, obj, layout, true, chosenRt?.picklistValues)}
        recordTypeId={chosenRt?.id}
        values={values}
        refNames={refNames}
        returnTo={returnTo}
        cancelHref={returnTo || `/app/${app}/${obj.apiName}`}
      />
    </div>
  );
}
