import { subscribedApps } from '@/lib/pricing';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Fragment, Suspense } from 'react';
import { ArrowRightLeft, Eye, EyeOff, ExternalLink, FileCode2, FileDown, LayoutPanelTop, Pencil, Phone, Plus } from 'lucide-react';
import { setRelatedListHidden } from '@/lib/prefs/actions';
import { EmailDocumentButton } from '@/components/finance/email-document-button';
import { ObjectIcon } from '@/components/icons';
import { DesktopNote } from '@/components/mobile/desktop-only';
import { MoreActions, PhoneFold } from '@/components/mobile/more-actions';
import { BackButton } from '@/components/records/back-button';
import { DeleteRecordButton } from '@/components/records/delete-button';
import { ProformaButton } from '@/components/records/proforma-button';
import { FieldValue } from '@/components/records/field-value';
import { RecordActivity } from '@/components/records/record-activity';
import { StageTracker } from '@/components/records/stage-tracker';
import { WhatsAppMenu } from '@/components/records/whatsapp-menu';
import { SalesButtons, SalesPanels } from '@/components/sales/record-extras';
import { InventoryButtons, InventoryPanels } from '@/components/inventory/record-extras';
import { MfgButtons, MfgPanels } from '@/components/manufacturing/record-extras';
import { PurchaseButtons, PurchasePanels } from '@/components/purchase/record-extras';
import { HrButtons, HrPanels } from '@/components/hr/record-extras';
import { MarketingButtons, MarketingPanels } from '@/components/marketing/record-extras';
import { ServiceButtons, ServicePanels } from '@/components/service/record-extras';
import { LayoutEditor } from '@/components/setup/layout-editor';
import { activeDocTemplate, DOC_TEMPLATE_APP, hasDocTemplates } from '@/lib/templates/documents';
import { ShareButton } from '@/components/records/share-button';
import { hasSystemPermission, isDeveloper, requireUser } from '@/lib/auth/current';
import { fieldAccess, objectAccess, shareLevel } from '@/lib/data/access';
import { listComments, listFiles } from '@/lib/data/collab';
import { isPrintable } from '@/lib/crm/documents';
import { getTimeline } from '@/lib/crm/timeline';
import { portalPath, sharePath, siteOrigin } from '@/lib/crm/share-link';
import { financeOf } from '@/lib/finance/settings';
import { currencyOf } from '@/lib/finance/system';
import { whatsappFor } from '@/lib/crm/whatsapp-templates';
import { getHistory } from '@/lib/data/history';
import { columnFields, detailSections, displayField, fallbackLayout, formSections, inlineEditable, rowMajor } from '@/lib/data/layout-view';
import { canQueryField, getRecord, listRecords, RecordError } from '@/lib/data/records';
import { describeObject, getRecordTypes, objectLayout, type FieldDef } from '@/lib/metadata/describe';
import { RecordForm } from '@/components/records/record-form';
import { getApp } from '@/lib/metadata/queries';
import { objectInApp } from '@/lib/app-scope';
import { layoutFields, linkOptions, relatedOptions } from '@/lib/setup/layout-data';
import { objectWidgets, widgetsOf } from '@/lib/layout-widgets';
import { RouteMap } from '@/components/fleet/route-map';
import type { LayoutWidget } from '@/lib/db/schema';
import type { Metadata } from 'next';

export async function generateMetadata({ params }: PageProps<'/app/[app]/[object]/[id]'>): Promise<Metadata> {
  const { object, id } = await params;
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) return { title: 'Record' };
  try {
    const { record } = await getRecord(cu, obj.apiName, id);
    return { title: `${String(record.values.name || '(no name)')} · ${obj.label}` };
  } catch {
    return { title: obj.label };
  }
}

export default function RecordPage(props: PageProps<'/app/[app]/[object]/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <RecordDetail {...props} />
    </Suspense>
  );
}

/** Phones leave out the fields with nothing in them. */
const shown = (v: unknown) => v !== null && v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && !v.length);

/** Dropdown that drives the stage tracker, if the object has one. */
const STAGE_FIELDS = ['stage', 'status'];
const RELATED_LIMIT = 6;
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
  const { record, row } = found;
  const layout = (await objectLayout(cu.org.id, obj.id)) || fallbackLayout(obj);
  const sections = detailSections(cu, obj, layout);
  // Related lists this user chose to hide on records of this object.
  const hiddenLists = cu.user.preferences?.hiddenRelatedLists?.[obj.apiName] ?? [];
  const shownLists = layout.relatedLists.filter((rl) => !hiddenLists.includes(`${rl.object}.${rl.field}`));
  // Each related list is its own set of queries; a record with dozens of them loads the first few and links the rest.
  const listLimit = sp.related === 'all' ? Infinity : RELATED_LIMIT;
  const highlights = columnFields(cu, obj, layout.highlights || []);
  // Amounts on a document in another currency are in that currency, except those kept in rupees.
  const code = obj.byApi.exchangeRate ? await currencyOf(cu.org.id, record.values) : 'INR';
  const display = (f: FieldDef) => (code === 'INR' || f.label.includes('₹') ? displayField(f) : { ...displayField(f), settings: { ...f.settings, currency: code } });
  const call = columnFields(cu, obj, ['mobile', 'phone']).filter((f) => f.type === 'phone').map((f) => String(record.values[f.apiName] ?? '').replace(/[^\d+]/g, '')).find(Boolean);
  const appHref = `/app/${app}`;
  const self = `${appHref}/${obj.apiName}/${record.id}`;
  const docUrl = isPrintable(obj.apiName) ? `${await siteOrigin()}${sharePath(obj.apiName, record.id)}` : undefined;
  const wa = await whatsappFor(cu, obj.apiName, record, docUrl);
  const canCustomize = hasSystemPermission(cu, 'customizeApplication');
  const editingLayout = canCustomize && sp.edit === 'layout';
  // Edit in place: the details turn into the form, and the rest of the page stays where it is.
  const editing = !editingLayout && record.access.edit && sp.edit === 'record';
  const editSections = editing ? formSections(cu, obj, layout, false, (await getRecordTypes(cu.org.id, obj.id)).find((r) => r.id === row.recordTypeId)?.picklistValues) : [];
  const stageField = STAGE_FIELDS.map((s) => obj.byApi[s]).find((f) => f?.type === 'picklist' && f.settings.values?.length);
  const widgets = widgetsOf(layout, obj.apiName);
  const renderWidget = (w: LayoutWidget): React.ReactNode => {
    switch (w.type) {
      case 'appPanels':
        return (
          <Fragment key={w.id}>
            <Suspense fallback={null}>
              <SalesPanels cu={cu} object={obj.apiName} record={record} appHref={appHref} />
            </Suspense>
            <Suspense fallback={null}>
              <InventoryPanels cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              <MfgPanels cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              <PurchasePanels cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              <HrPanels cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              <MarketingPanels cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              <ServicePanels cu={cu} object={obj.apiName} record={record} appHref={appHref} />
            </Suspense>
          </Fragment>
        );
      case 'path':
        return stageField ? (
          <StageTracker
            key={w.id}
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
        ) : null;
      case 'activity':
        return (
          <Suspense key={w.id} fallback={<div className="card h-40 animate-pulse" />}>
            <Activity appHref={appHref} objectApi={obj.apiName} recordId={record.id} canEdit={record.access.edit} />
          </Suspense>
        );
      case 'routeMap':
        return objectWidgets(obj.apiName).includes('routeMap') ? <RouteMap key={w.id} values={record.values} editHref={record.access.edit ? `${self}?edit=record` : undefined} /> : null;
      case 'relatedRecord': {
        const f = obj.byApi[w.field];
        const target = f?.settings.referenceTo;
        const id = record.values[w.field];
        if (!f || !target || !fieldAccess(cu, obj.apiName, w.field).read) return null;
        return (
          <Suspense key={w.id} fallback={<div className="card h-32 animate-pulse" />}>
            <LinkedRecordCard appHref={appHref} title={w.title || f.label} objectApi={target} id={typeof id === 'string' ? id : ''} fields={w.fields} />
          </Suspense>
        );
      }
      case 'text':
        return (
          <section key={w.id} className="card">
            {w.title && <h2 className="border-b border-line px-4 py-2.5 text-sm font-semibold">{w.title}</h2>}
            <p className="whitespace-pre-line px-4 py-3 text-sm text-gray-700">{w.body}</p>
          </section>
        );
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      {/* No overflow-hidden here: the action buttons open pop-ups; the band below rounds its own corners. */}
      <div className="card">
        <div className="flex flex-wrap items-start gap-3 p-5 phone:gap-2 phone:p-4">
          <BackButton listHref={`${appHref}/${obj.apiName}`} listLabel={obj.pluralLabel} />
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-el text-white phone:hidden">
            <ObjectIcon name={obj.icon} className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs uppercase tracking-wide text-muted">{obj.label}</p>
            <h1 className="truncate text-2xl font-semibold phone:whitespace-normal phone:break-words phone:text-xl">{String(record.values.name || '(no name)')}</h1>
          </div>
          {/* Phones: call, message and edit at hand, everything else behind More. */}
          <div className={`flex flex-wrap gap-2 phone:w-full phone:[&>a]:px-2.5 phone:[&>button]:px-2.5 ${editing ? 'phone:hidden' : ''}`}>
            {call && (
              <a href={`tel:${call}`} className="btn-primary desk:hidden">
                <Phone className="h-4 w-4" /> Call
              </a>
            )}
            {wa && <WhatsAppMenu target={wa} />}
            <MoreActions>
              <SalesButtons cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              <InventoryButtons cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              <MfgButtons cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              <PurchaseButtons cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              <HrButtons cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              <MarketingButtons cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              <ServiceButtons cu={cu} object={obj.apiName} record={record} appHref={appHref} />
              {obj.apiName === 'Quotation' && objectAccess(cu, 'Invoice').create && <ProformaButton appHref={appHref} quotationId={record.id} />}
              {obj.apiName === 'Customer' && financeOf(cu.org.settings).portal.enabled && (
                <a href={portalPath(record.id)} target="_blank" rel="noreferrer" className="btn-secondary" title="The customer's own page: quotations, orders and invoices with pay links. Copy the address to share it.">
                  <ExternalLink className="h-4 w-4" /> Portal
                </a>
              )}
              {obj.apiName === 'Invoice' && Number(record.values.balanceDue) > 0 && record.values.status !== 'Draft' && record.values.status !== 'Cancelled' && (
                <a href={`${sharePath('Invoice', record.id)}/pay`} target="_blank" rel="noreferrer" className="btn-secondary" title="The page where the customer pays with any UPI app. Copy the address to share it.">
                  <ExternalLink className="h-4 w-4" /> Pay link
                </a>
              )}
              {(obj.apiName === 'PaymentBatch' || (obj.apiName === 'VendorPayment' && record.values.mode === 'Cheque')) && (
                <Link href={`${appHref}/cheques?${obj.apiName === 'PaymentBatch' ? 'batch' : 'ids'}=${record.id}`} className="btn-secondary phone:hidden">
                  <FileDown className="h-4 w-4" /> {obj.apiName === 'PaymentBatch' ? 'Print cheques' : 'Print cheque'}
                </Link>
              )}
              {isPrintable(obj.apiName) && (
                <Link href={`/print/${obj.apiName}/${record.id}?app=${app}`} className="btn-secondary" title={`Prints with the ${activeDocTemplate(cu.org.settings, obj.apiName)?.name ?? 'standard'} template`}>
                  <FileDown className="h-4 w-4" /> PDF
                </Link>
              )}
              {hasDocTemplates(obj.apiName) && (
                // The template every document of this kind prints with, chosen org-wide in Settings.
                <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-2.5 py-1 text-xs text-gray-600 phone:hidden" title="The active template, used for every print, PDF and customer link">
                  Template: <b className="font-medium text-gray-800">{activeDocTemplate(cu.org.settings, obj.apiName)?.name ?? 'Standard'}</b>
                  {canCustomize && DOC_TEMPLATE_APP[obj.apiName] === app && (
                    <Link href={`/setup/objects/${obj.apiName}/templates?app=${app}`} className="text-el hover:underline">
                      Change
                    </Link>
                  )}
                </span>
              )}
              {isPrintable(obj.apiName) && !(obj.apiName === 'Invoice' && (record.values.status === 'Draft' || record.values.status === 'Cancelled')) && (
                <EmailDocumentButton object={obj.apiName} id={record.id} appHref={appHref} label={obj.label} />
              )}
              {obj.apiName === 'Invoice' && record.values.status !== 'Draft' && record.values.status !== 'Cancelled' && record.values.invoiceType !== 'Proforma' && (
                <>
                  <a href={`/api/einvoice/${record.id}?format=gst`} className="btn-secondary phone:hidden" title="GST e-invoice JSON (INV-01 v1.1) to upload to the Invoice Registration Portal">
                    <FileCode2 className="h-4 w-4" /> e-Invoice
                  </a>
                  <a href={`/api/einvoice/${record.id}?format=ubl`} className="btn-secondary phone:hidden" title="UBL XML (Peppol BIS Billing 3.0) for customers abroad">
                    <FileCode2 className="h-4 w-4" /> UBL
                  </a>
                </>
              )}
              {obj.apiName === 'CreditNote' && record.values.noteType !== 'Vendor Debit Note' && ['Issued', 'Refunded'].includes(String(record.values.status)) && (
                <a href={`/api/einvoice/${record.id}?format=gst&object=CreditNote`} className="btn-secondary phone:hidden" title="GST e-invoice JSON (INV-01 v1.1) of this credit note, to upload to the Invoice Registration Portal">
                  <FileCode2 className="h-4 w-4" /> e-Invoice
                </a>
              )}
              {record.access.delete && (
                <span className="desk:order-1">
                  <DeleteRecordButton app={app} object={obj.apiName} id={record.id} label={obj.label} />
                </span>
              )}
              {(shareLevel(cu, obj, { id: record.id, ownerId: String(record.values.ownerId ?? '') || null }) === 'owner' || objectAccess(cu, obj.apiName).modifyAll) && (
                <span className="desk:order-1">
                  <ShareButton object={obj.apiName} id={record.id} label={obj.label} />
                </span>
              )}
            </MoreActions>
            {obj.apiName === 'Enquiry' && record.access.edit && record.values.isConverted !== true && (
              <Link href={`${self}/convert`} className="btn-primary">
                <ArrowRightLeft className="h-4 w-4" /> Convert
              </Link>
            )}
            {record.access.edit && !editing && (
              // Editing takes the place of the record in the browser's history, so its Back never lands on the form.
              <Link href={`${self}?edit=record`} replace scroll={false} className="btn-secondary">
                <Pencil className="h-4 w-4" /> Edit
              </Link>
            )}
            {canCustomize && !editingLayout && (
              <Link href={`${self}?edit=layout`} replace className="btn-secondary desk:order-1 phone:hidden" title={`Arrange the fields on every ${obj.label.toLowerCase()} page`}>
                <LayoutPanelTop className="h-4 w-4" /> Edit page
              </Link>
            )}
          </div>
        </div>
        {highlights.length > 0 && (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-b-[inherit] border-t border-line bg-el-tint/40 px-5 py-3 sm:grid-cols-4 phone:px-4">
            {highlights.map((f) => (
              <div key={f.apiName} className="min-w-0">
                <dt className="text-xs text-muted">{f.label}</dt>
                <dd className="truncate text-sm font-medium">
                  <FieldValue field={display(f)} value={record.values[f.apiName]} refName={record.refNames[f.apiName]} appHref={appHref} />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {editingLayout ? (
        <>
          <DesktopNote backHref={self} backLabel={`Back to the ${obj.label.toLowerCase()}`} />
          <div className="phone:hidden">
            <LayoutEditor
              objectApi={obj.apiName}
              objectLabel={obj.label}
              doneHref={self}
              initial={layout}
              fields={layoutFields(obj)}
              related={await relatedOptions(cu, obj)}
              links={await linkOptions(cu, obj)}
              previews={Object.fromEntries(
                obj.fields
                  .filter((f) => f.isSystem || fieldAccess(cu, obj.apiName, f.apiName).read)
                  .map((f) => [f.apiName, <FieldValue key={f.apiName} field={displayField(f)} value={record.values[f.apiName]} refName={record.refNames[f.apiName]} />]),
              )}
            />
          </div>
        </>
      ) : (
        <>
          {/* Widgets the admin placed on the page (Edit page → Widgets), in their order. */}
          <div className={`space-y-4 empty:hidden ${editing ? 'phone:hidden' : ''}`}>{widgets.filter((w) => w.column === 'top').map(renderWidget)}</div>

          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            {/* Details */}
            <div className="space-y-4">
              {editing && <RecordForm inline app={app} object={obj.apiName} objectLabel={obj.label} id={record.id} sections={editSections} values={record.values} refNames={record.refNames} cancelHref={self} />}
              {!editing && sections.map((s) => (
                <section key={s.id} className={`card ${s.id !== 'system' && s.fields.flat().some((f) => shown(record.values[f.apiName])) ? '' : 'phone:hidden'}`}>
                  <h2 className="border-b border-line px-5 py-2.5 text-sm font-semibold phone:px-4">{s.label}</h2>
                  <dl className={`grid gap-x-8 px-5 py-3 phone:px-4 ${s.columns === 2 ? 'md:grid-cols-2' : ''}`}>
                    {rowMajor(s.fields).map((f) => f.type === 'spacer' ? <div key={f.apiName} aria-hidden className="hidden md:block" /> : (
                      <div key={f.apiName} className={`grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-3 border-b border-dashed border-line py-2 ${shown(record.values[f.apiName]) ? '' : 'phone:hidden'}`}>
                        <dt className="text-xs text-muted">{f.label}</dt>
                        <dd className="min-w-0 break-words text-sm">
                          <FieldValue field={display(f)} value={record.values[f.apiName]} refName={record.refNames[f.apiName]} appHref={appHref} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
              <div className={`space-y-4 empty:hidden ${editing ? 'phone:hidden' : ''}`}>{widgets.filter((w) => w.column === 'main').map(renderWidget)}</div>
            </div>

            {/* Side widgets and related lists: stay in view on the right; each user hides the lists they don't need. */}
            <div className={`${editing ? 'phone:hidden' : ''} space-y-4 lg:sticky lg:top-[calc(var(--shell-h,0px)+1.25rem)] lg:max-h-[calc(100vh-var(--shell-h,0px)-2.5rem)] lg:overflow-y-auto lg:pb-2 [scrollbar-width:thin]`}>
              {widgets.filter((w) => w.column === 'side').map(renderWidget)}
              {shownLists.slice(0, listLimit).map((rl) => (
                <Suspense key={`${rl.object}.${rl.field}`} fallback={<div className="card h-32 animate-pulse" />}>
                  <RelatedList appHref={appHref} parentId={record.id} parentApi={obj.apiName} childApi={rl.object} field={rl.field} columns={rl.columns} returnTo={self} />
                </Suspense>
              ))}
              {shownLists.length > listLimit && (
                <Suspense fallback={<div className="card h-24 animate-pulse" />}>
                  <MoreRelated appHref={appHref} parentId={record.id} lists={shownLists.slice(listLimit)} expandHref={`${self}?related=all`} />
                </Suspense>
              )}
              <div className="phone:hidden">
                <HiddenLists parentApi={obj.apiName} lists={layout.relatedLists.filter((rl) => hiddenLists.includes(`${rl.object}.${rl.field}`))} returnTo={self} />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** A card of the record a Link field points to, with the chosen fields and a link to open it. */
async function LinkedRecordCard({ appHref, title, objectApi, id, fields }: { appHref: string; title: string; objectApi: string; id: string; fields: string[] }) {
  const cu = await requireUser();
  const target = await describeObject(cu.org.id, objectApi);
  if (!target) return null;
  const head = (
    <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
      <ObjectIcon name={target.icon} className="h-4 w-4 text-el" />
      <h2 className="text-sm font-semibold">{title}</h2>
    </div>
  );
  if (!id) return <section className="card">{head}<p className="px-4 py-3 text-sm text-muted">Not set.</p></section>;
  let rec;
  try {
    rec = (await getRecord(cu, objectApi, id)).record;
  } catch {
    return <section className="card">{head}<p className="px-4 py-3 text-sm text-muted">You don&apos;t have access to this {target.label.toLowerCase()}.</p></section>;
  }
  const cols = columnFields(cu, target, fields.length ? fields : (target.fields.filter((f) => !f.isSystem).slice(0, 4).map((f) => f.apiName)));
  return (
    <section className="card">
      {head}
      <div className="px-4 py-2">
        <Link href={`${appHref}/${objectApi}/${rec.id}`} className="font-medium text-el hover:underline">
          {String(rec.values.name || '(no name)')}
        </Link>
        <dl className="mt-1">
          {cols.filter((f) => f.apiName !== 'name').map((f) => (
            <div key={f.apiName} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-3 border-b border-dashed border-line py-1.5 last:border-0">
              <dt className="text-xs text-muted">{f.label}</dt>
              <dd className="min-w-0 break-words text-sm">
                <FieldValue field={displayField(f)} value={rec.values[f.apiName]} refName={rec.refNames[f.apiName]} appHref={appHref} />
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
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
      historySettingsHref={hasSystemPermission(cu, 'customizeApplication') && isDeveloper(cu) ? `/setup/objects/${obj.apiName}` : undefined}
      fields={fields}
      appHref={appHref}
      timeline={timeline}
      canLog={objectAccess(cu, 'FollowUp').create && obj.apiName !== 'FollowUp' && obj.apiName !== 'Meeting'}
    />
  );
}

async function RelatedList({ appHref, parentId, parentApi, childApi, field, columns, returnTo }: { appHref: string; parentId: string; parentApi: string; childApi: string; field: string; columns: string[]; returnTo: string }) {
  const cu = await requireUser();
  const [child, app] = await Promise.all([describeObject(cu.org.id, childApi), getApp(cu.org.id, appHref.split('/')[2] ?? '')]);
  if (!child || !child.byApi[field] || !objectAccess(cu, childApi).read || !canQueryField(cu, child, field)) return null;
  // Records of objects this app doesn't show stay in the app that does (see app-scope).
  if (app && !objectInApp(app, child, subscribedApps(cu.org.subscription))) return null;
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
    <PhoneFold
      heading={
        <>
          <ObjectIcon name={child.icon} className="h-4 w-4 text-el" />
          <h2 className="text-sm font-semibold">
            {title} <span className="font-normal text-muted">({total})</span>
          </h2>
        </>
      }
      actions={
        <>
          {objectAccess(cu, childApi).create && (
            <Link href={`${childBase}/new?${field}=${parentId}&returnTo=${encodeURIComponent(returnTo)}`} className="btn-ghost !px-2 !py-1 text-xs">
              <Plus className="h-3.5 w-3.5" /> New
            </Link>
          )}
          <form className="phone:hidden" action={setRelatedListHidden.bind(null, parentApi, `${childApi}.${field}`, true, returnTo)}>
            <button className="grid h-7 w-7 place-items-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-700" title={`Hide ${title} on every record like this (only for you)`} aria-label={`Hide ${title}`}>
              <EyeOff className="h-3.5 w-3.5" />
            </button>
          </form>
        </>
      }
    >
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
    </PhoneFold>
  );
}

/** Related lists past the first few: one link each to the filtered list, without loading their records. */
async function MoreRelated({ appHref, parentId, lists, expandHref }: { appHref: string; parentId: string; lists: { object: string; field: string }[]; expandHref: string }) {
  const cu = await requireUser();
  const app = await getApp(cu.org.id, appHref.split('/')[2] ?? '');
  const links = (
    await Promise.all(
      lists.map(async (rl) => {
        const child = await describeObject(cu.org.id, rl.object);
        if (!child || !child.byApi[rl.field] || !objectAccess(cu, rl.object).read) return null;
        if (app && !objectInApp(app, child, subscribedApps(cu.org.subscription))) return null;
        return { key: `${rl.object}.${rl.field}`, icon: child.icon, label: child.byApi[rl.field].settings.relationshipLabel || child.pluralLabel, href: `${appHref}/${child.apiName}?pf=${rl.field}&pid=${parentId}` };
      }),
    )
  ).filter((l) => l !== null);
  if (!links.length) return null;
  return (
    <PhoneFold
      heading={<h2 className="text-sm font-semibold">More related ({links.length})</h2>}
      actions={
        <Link href={expandHref} className="text-xs text-el hover:underline phone:hidden" scroll={false}>
          Show all here
        </Link>
      }
    >
      <ul className="grid gap-0.5 px-2 py-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
        {links.map((l) => (
          <li key={l.key}>
            <Link href={l.href} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-gray-700 hover:bg-gray-50 hover:text-el">
              <ObjectIcon name={l.icon} className="h-4 w-4 shrink-0 text-el" />
              <span className="truncate">{l.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </PhoneFold>
  );
}

/** The related lists this user hid on this kind of record, each with a button to show it again. */
async function HiddenLists({ parentApi, lists, returnTo }: { parentApi: string; lists: { object: string; field: string }[]; returnTo: string }) {
  if (!lists.length) return null;
  const cu = await requireUser();
  const named = await Promise.all(
    lists.map(async (rl) => {
      const child = await describeObject(cu.org.id, rl.object);
      return { key: `${rl.object}.${rl.field}`, label: child?.byApi[rl.field]?.settings.relationshipLabel || child?.pluralLabel || rl.object };
    }),
  );
  return (
    <section className="rounded-xl border border-dashed border-line px-4 py-3">
      <h2 className="text-xs font-medium text-muted">Hidden by you ({named.length})</h2>
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {named.map((n) => (
          <li key={n.key}>
            <form action={setRelatedListHidden.bind(null, parentApi, n.key, false, returnTo)}>
              <button className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-xs text-gray-700 hover:border-gray-400" title={`Show ${n.label} again`}>
                <Eye className="h-3.5 w-3.5" /> {n.label}
              </button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}
