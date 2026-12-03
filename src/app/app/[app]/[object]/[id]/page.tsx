import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';
import { DeleteRecordButton } from '@/components/records/delete-button';
import { FieldValue } from '@/components/records/field-value';
import { StageTracker } from '@/components/records/stage-tracker';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { columnFields, detailSections, displayField, fallbackLayout } from '@/lib/data/layout-view';
import { getRecord, listRecords, RecordError } from '@/lib/data/records';
import { describeObject, resolveLayout } from '@/lib/metadata/describe';

export default function RecordPage(props: PageProps<'/app/[app]/[object]/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <RecordDetail {...props} />
    </Suspense>
  );
}

/** Dropdown that drives the stage tracker, if the object has one. */
const STAGE_FIELDS = ['stage', 'status'];
const CLOSED_LOST = ['Lost', 'Cancelled', 'Rejected', 'Expired', 'Terminated', 'Not Interested', 'Aborted', 'Failed', 'Bounced', 'Scrapped'];

async function RecordDetail({ params }: PageProps<'/app/[app]/[object]/[id]'>) {
  const { app, object, id } = await params;
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  let found;
  try {
    found = await getRecord(cu, obj.apiName, id);
  } catch (e) {
    if (e instanceof RecordError) notFound();
    throw e;
  }
  const { record, row } = found;
  const layout = (await resolveLayout(cu.org.id, obj.id, cu.profile?.id ?? null, row.recordTypeId)) || fallbackLayout(obj);
  const sections = detailSections(cu, obj, layout);
  const highlights = columnFields(cu, obj, layout.highlights || []);
  const appHref = `/app/${app}`;
  const self = `${appHref}/${obj.apiName}/${record.id}`;
  const stageField = STAGE_FIELDS.map((s) => obj.byApi[s]).find((f) => f?.type === 'picklist' && f.settings.values?.length);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-start gap-3 p-5">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-el text-white">
            <ObjectIcon name={obj.icon} className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs uppercase tracking-wide text-muted">{obj.label}</p>
            <h1 className="truncate text-2xl font-semibold">{String(record.values.name || '(no name)')}</h1>
          </div>
          <div className="flex gap-2">
            {record.access.edit && (
              <Link href={`${self}/edit`} className="btn-secondary">
                <Pencil className="h-4 w-4" /> Edit
              </Link>
            )}
            {record.access.delete && <DeleteRecordButton app={app} object={obj.apiName} id={record.id} label={obj.label} />}
          </div>
        </div>
        {highlights.length > 0 && (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line bg-el-tint/40 px-5 py-3 sm:grid-cols-4">
            {highlights.map((f) => (
              <div key={f.apiName} className="min-w-0">
                <dt className="text-xs text-muted">{f.label}</dt>
                <dd className="truncate text-sm font-medium">
                  <FieldValue field={displayField(f)} value={record.values[f.apiName]} refName={record.refNames[f.apiName]} appHref={appHref} />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {stageField && (
        <StageTracker
          steps={(stageField.settings.values || []).filter((v) => v.isActive !== false).map((v) => v.value)}
          current={String(record.values[stageField.apiName] ?? '')}
          lostValues={CLOSED_LOST}
          label={stageField.label}
        />
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        {/* Details */}
        <div className="space-y-4">
          {sections.map((s) => (
            <section key={s.id} className="card">
              <h2 className="border-b border-line px-5 py-2.5 text-sm font-semibold">{s.label}</h2>
              <div className={`grid gap-x-8 px-5 py-3 ${s.columns === 2 ? 'md:grid-cols-2' : ''}`}>
                {s.fields.map((col, i) => (
                  <dl key={i}>
                    {col.map((f) => (
                      <div key={f.apiName} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-3 border-b border-dashed border-line py-2 last:border-0">
                        <dt className="text-xs text-muted">{f.label}</dt>
                        <dd className="min-w-0 break-words text-sm">
                          <FieldValue field={displayField(f)} value={record.values[f.apiName]} refName={record.refNames[f.apiName]} appHref={appHref} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                ))}
              </div>
            </section>
          ))}
        </div>

        {/* Related lists */}
        <div className="space-y-4">
          {layout.relatedLists.map((rl) => (
            <Suspense key={`${rl.object}.${rl.field}`} fallback={<div className="card h-32 animate-pulse" />}>
              <RelatedList appHref={appHref} parentId={record.id} childApi={rl.object} field={rl.field} columns={rl.columns} returnTo={self} />
            </Suspense>
          ))}
        </div>
      </div>
    </div>
  );
}

async function RelatedList({
  appHref,
  parentId,
  childApi,
  field,
  columns,
  returnTo,
}: {
  appHref: string;
  parentId: string;
  childApi: string;
  field: string;
  columns: string[];
  returnTo: string;
}) {
  const cu = await requireUser();
  const child = await describeObject(cu.org.id, childApi);
  if (!child || !child.byApi[field] || !objectAccess(cu, childApi).read) return null;
  const { records, total } = await listRecords(cu, childApi, { parentField: field, parentId, pageSize: 5, sortField: 'createdAt', sortDir: 'desc' });
  const rel = child.byApi[field];
  const title = rel.settings.relationshipLabel || child.pluralLabel;
  const cols = columnFields(cu, child, columns.length ? columns : ['name', ...child.fields.filter((f) => !f.isSystem && f.apiName !== field && ['picklist', 'currency', 'date'].includes(f.type)).slice(0, 2).map((f) => f.apiName)]);
  const childBase = `${appHref}/${child.apiName}`;

  return (
    <section className="card">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <ObjectIcon name={child.icon} className="h-4 w-4 text-el" />
        <h2 className="text-sm font-semibold">
          {title} <span className="font-normal text-muted">({total})</span>
        </h2>
        {objectAccess(cu, childApi).create && (
          <Link href={`${childBase}/new?${field}=${parentId}&returnTo=${encodeURIComponent(returnTo)}`} className="btn-ghost ml-auto !px-2 !py-1 text-xs">
            <Plus className="h-3.5 w-3.5" /> New
          </Link>
        )}
      </div>
      {records.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted">None yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {records.map((r) => (
            <li key={r.id} className="px-4 py-2.5">
              <Link href={`${childBase}/${r.id}`} className="text-sm font-medium text-el hover:underline">
                {String(r.values.name || '(no name)')}
              </Link>
              <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
                {cols
                  .filter((c) => c.apiName !== 'name')
                  .map((c) => (
                    <span key={c.apiName} className="inline-flex items-center gap-1">
                      {c.label}: <FieldValue field={displayField(c)} value={r.values[c.apiName]} refName={r.refNames[c.apiName]} />
                    </span>
                  ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {total > records.length && (
        <Link href={`${childBase}?pf=${field}&pid=${parentId}`} className="block border-t border-line px-4 py-2 text-center text-xs text-el hover:underline">
          View all
        </Link>
      )}
    </section>
  );
}
