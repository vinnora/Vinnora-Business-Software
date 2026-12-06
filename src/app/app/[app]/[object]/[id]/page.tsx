import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ArrowRightLeft, FileDown, LayoutPanelTop, Pencil, Plus } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';
import { DeleteRecordButton } from '@/components/records/delete-button';
import { ProformaButton } from '@/components/records/proforma-button';
import { FieldValue } from '@/components/records/field-value';
import { RecordActivity } from '@/components/records/record-activity';
import { StageTracker } from '@/components/records/stage-tracker';
import { WhatsAppMenu } from '@/components/records/whatsapp-menu';
import { LayoutEditor } from '@/components/setup/layout-editor';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { fieldAccess, objectAccess } from '@/lib/data/access';
import { listComments, listFiles } from '@/lib/data/collab';
import { isPrintable } from '@/lib/crm/documents';
import { getTimeline } from '@/lib/crm/timeline';
import { sharePath, siteOrigin } from '@/lib/crm/share-link';
import { whatsappFor } from '@/lib/crm/whatsapp-templates';
import { getHistory } from '@/lib/data/history';
import { columnFields, detailSections, displayField, fallbackLayout, inlineEditable } from '@/lib/data/layout-view';
import { getRecord, listRecords, RecordError } from '@/lib/data/records';
import { describeObject, objectLayout } from '@/lib/metadata/describe';
import { layoutFields, relatedOptions } from '@/lib/setup/layout-data';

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

async function RecordDetail({ params, searchParams }: PageProps<'/app/[app]/[object]/[id]'>) {
  const { app, object, id } = await params;
  const sp = await searchParams;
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
  const { record } = found;
  const layout = (await objectLayout(cu.org.id, obj.id)) || fallbackLayout(obj);
  const sections = detailSections(cu, obj, layout);
  const highlights = columnFields(cu, obj, layout.highlights || []);
  const appHref = `/app/${app}`;
  const self = `${appHref}/${obj.apiName}/${record.id}`;
  const docUrl = isPrintable(obj.apiName) ? `${await siteOrigin()}${sharePath(obj.apiName, record.id)}` : undefined;
  const wa = await whatsappFor(cu, obj.apiName, record, docUrl);
  const canCustomize = hasSystemPermission(cu, 'customizeApplication');
  const editingLayout = canCustomize && sp.edit === 'layout';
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
          <div className="flex flex-wrap gap-2">
            {wa && <WhatsAppMenu target={wa} />}
            {obj.apiName === 'Quotation' && objectAccess(cu, 'Invoice').create && <ProformaButton appHref={appHref} quotationId={record.id} />}
            {isPrintable(obj.apiName) && (
              <Link href={`/print/${obj.apiName}/${record.id}?app=${app}`} className="btn-secondary">
                <FileDown className="h-4 w-4" /> PDF
              </Link>
            )}
            {obj.apiName === 'Enquiry' && record.access.edit && record.values.isConverted !== true && (
              <Link href={`${self}/convert`} className="btn-primary">
                <ArrowRightLeft className="h-4 w-4" /> Convert
              </Link>
            )}
            {record.access.edit && (
              <Link href={`${self}/edit`} className="btn-secondary">
                <Pencil className="h-4 w-4" /> Edit
              </Link>
            )}
            {record.access.delete && <DeleteRecordButton app={app} object={obj.apiName} id={record.id} label={obj.label} />}
            {canCustomize && !editingLayout && (
              <Link href={`${self}?edit=layout`} className="btn-secondary" title={`Arrange the fields on every ${obj.label.toLowerCase()} page`}>
                <LayoutPanelTop className="h-4 w-4" /> Edit page
              </Link>
            )}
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

      {editingLayout ? (
        <LayoutEditor
          objectApi={obj.apiName}
          objectLabel={obj.label}
          doneHref={self}
          initial={layout}
          fields={layoutFields(obj)}
          related={await relatedOptions(cu, obj)}
          previews={Object.fromEntries(
            obj.fields
              .filter((f) => f.isSystem || fieldAccess(cu, obj.apiName, f.apiName).read)
              .map((f) => [f.apiName, <FieldValue key={f.apiName} field={displayField(f)} value={record.values[f.apiName]} refName={record.refNames[f.apiName]} />]),
          )}
        />
      ) : (
        <>
          {stageField && (
            <StageTracker
              steps={(stageField.settings.values || []).filter((v) => v.isActive !== false).map((v) => v.value)}
              current={String(record.values[stageField.apiName] ?? '')}
              lostValues={CLOSED_LOST}
              label={stageField.label}
              edit={
                // A converted enquiry's status belongs to the conversion; Converted itself goes through the convert screen.
                record.access.edit && inlineEditable(cu, obj, stageField) && !(obj.apiName === 'Enquiry' && record.values.isConverted === true)
                  ? { object: obj.apiName, id: record.id, field: stageField.apiName, links: obj.apiName === 'Enquiry' ? { Converted: `${self}/convert` } : undefined }
                  : undefined
              }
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

            {/* Activity and related lists */}
            <div className="space-y-4">
              <Suspense fallback={<div className="card h-40 animate-pulse" />}>
                <Activity appHref={appHref} objectApi={obj.apiName} recordId={record.id} canEdit={record.access.edit} />
              </Suspense>
              {layout.relatedLists.map((rl) => (
                <Suspense key={`${rl.object}.${rl.field}`} fallback={<div className="card h-32 animate-pulse" />}>
                  <RelatedList appHref={appHref} parentId={record.id} childApi={rl.object} field={rl.field} columns={rl.columns} returnTo={self} />
                </Suspense>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

async function Activity({ appHref, objectApi, recordId, canEdit }: { appHref: string; objectApi: string; recordId: string; canEdit: boolean }) {
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, objectApi);
  if (!obj) return null;
  const [comments, files, history, timeline] = await Promise.all([listComments(cu, recordId), listFiles(cu, recordId), getHistory(cu, obj, recordId), getTimeline(cu, appHref, obj.apiName, recordId)]);
  const fields = Object.fromEntries(obj.fields.filter((f) => f.isSystem || fieldAccess(cu, obj.apiName, f.apiName).read).map((f) => [f.apiName, { ...displayField(f), label: f.label }]));
  return (
    <RecordActivity
      object={obj.apiName}
      objectLabel={obj.label}
      recordId={recordId}
      canEdit={canEdit}
      canModerate={objectAccess(cu, obj.apiName).modifyAll}
      currentUserId={cu.user.id}
      comments={comments}
      files={files}
      history={history}
      historyEnabled={obj.trackHistory}
      historySettingsHref={hasSystemPermission(cu, 'customizeApplication') ? `/setup/objects/${obj.apiName}` : undefined}
      fields={fields}
      appHref={appHref}
      timeline={timeline}
      canLog={objectAccess(cu, 'FollowUp').create && obj.apiName !== 'FollowUp' && obj.apiName !== 'Meeting'}
    />
  );
}

async function RelatedList({ appHref, parentId, childApi, field, columns, returnTo }: { appHref: string; parentId: string; childApi: string; field: string; columns: string[]; returnTo: string }) {
  const cu = await requireUser();
  const child = await describeObject(cu.org.id, childApi);
  if (!child || !child.byApi[field] || !objectAccess(cu, childApi).read) return null;
  const { records, total } = await listRecords(cu, childApi, {
    parentField: field,
    parentId,
    pageSize: 5,
    sortField: 'createdAt',
    sortDir: 'desc',
  });
  const rel = child.byApi[field];
  const title = rel.settings.relationshipLabel || child.pluralLabel;
  const cols = columnFields(
    cu,
    child,
    columns.length
      ? columns
      : [
          'name',
          ...child.fields
            .filter((f) => !f.isSystem && f.apiName !== field && ['picklist', 'currency', 'date'].includes(f.type))
            .slice(0, 2)
            .map((f) => f.apiName),
        ],
  );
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
