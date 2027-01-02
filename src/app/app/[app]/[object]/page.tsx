import { ViewSwitch } from '@/components/shell/view-switch';
import { ColumnPicker } from '@/components/records/column-picker';
import { Pangolin } from '@/components/mascot/pangolin-mood';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Columns3, Copy, Plus, Search, Table2, TriangleAlert } from 'lucide-react';
import { ObjectIcon } from '@/components/icons';
import { KanbanBoard } from '@/components/records/kanban-board';
import { RecordGrid, type GridColumn } from '@/components/records/record-grid';
import { PhoneList } from '@/components/records/phone-list';
import { PhoneRedirect } from '@/components/mobile/phone-redirect';
import { RememberList } from '@/components/records/back-button';
import { ViewPicker } from '@/components/records/view-picker';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { columnFields, displayField, editableField, inlineEditable } from '@/lib/data/layout-view';
import { canQueryField, listAllRecords, listRecords } from '@/lib/data/records';
import { isNumeric } from '@/lib/metadata/field-types';
import { describeObject, getListViews, type ObjectDef } from '@/lib/metadata/describe';
import { sequenceGaps } from '@/lib/finance/sequence';
import type { Metadata } from 'next';

export async function generateMetadata({ params }: PageProps<'/app/[app]/[object]'>): Promise<Metadata> {
  const { object } = await params;
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  return { title: obj?.pluralLabel ?? 'Records' };
}

export default function ObjectListPage(props: PageProps<'/app/[app]/[object]'>) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <ListView {...props} />
    </Suspense>
  );
}

function ListSkeleton() {
  return <div className="card h-96 animate-pulse" />;
}

const PAGE_SIZES = [25, 50, 100, 200];
const BOARD_LIMIT = 2000;
const UNSORTABLE = ['formula', 'rollup', 'multipicklist', 'encrypted', 'geolocation'];

/** Finance documents whose list has quick filters by status. */
const STATUS_CHIPS = new Set(['Invoice', 'VendorBill', 'CreditNote', 'Payment', 'VendorPayment', 'ExpenseClaim', 'Expense', 'Deposit', 'CapturedDocument', 'SalesOrder', 'PurchaseOrder', 'Quotation']);

/** Objects that move through stages, so a board (Kanban) view earns its place. Others list as a table only. */
const BOARD_OBJECTS = new Set(['Enquiry', 'Deal', 'Ticket', 'JobCard', 'WorkOrder', 'MfgOperation', 'EngineeringChange', 'QualityAlert', 'MaintenanceRequest', 'RepairOrder', 'PurchaseTender', 'PurchaseOrder', 'Applicant', 'Vehicle', 'LeaveRequest', 'Appraisal', 'Shift', 'EmployeeContract', 'ProjectTask', 'Appointment', 'Project', 'ChatConversation']);

/** Dropdown fields a board can be built on; none for objects without a board. */
const boardFields = (cu: CU, obj: ObjectDef) => (BOARD_OBJECTS.has(obj.apiName) ? obj.fields : []).filter((f) => f.type === 'picklist' && f.settings.values?.length && canQueryField(cu, obj, f.apiName));

async function ListView({ params, searchParams }: PageProps<'/app/[app]/[object]'>) {
  const { app, object } = await params;
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : undefined);

  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  if (!obj) notFound();
  const access = objectAccess(cu, obj.apiName);
  if (!access.read) {
    return <p className="card p-8 text-center text-muted">You don&apos;t have access to {obj.pluralLabel}.</p>;
  }

  const views = await getListViews(cu.org.id, obj.id, cu.user.id);
  const view = views.find((v) => v.id === one('view')) || views[0];
  // A list view (or an old link) may use a field this person can't see: it is left out for them.
  const visible = (field: string | null | undefined) => (field && canQueryField(cu, obj, field) ? field : undefined);
  const viewFilters = (view?.filters || []).filter((f) => visible(f.field));
  const sortField = visible(one('sort')) || visible(view?.sortField) || 'updatedAt';
  const sortDir = (one('dir') as 'asc' | 'desc') || (view?.sortDir as 'asc' | 'desc') || 'desc';
  const page = Math.max(1, Number(one('page')) || 1);
  const size = PAGE_SIZES.includes(Number(one('size'))) ? Number(one('size')) : 25;
  const q = one('q') || '';
  const pickable = boardFields(cu, obj);
  const mode = one('mode') === 'board' && pickable.length ? 'board' : 'table';
  const statusField = STATUS_CHIPS.has(obj.apiName) && obj.byApi.status?.type === 'picklist' && visible('status') ? obj.byApi.status : undefined;
  const statusValues = (statusField?.settings.values ?? []).map((x) => x.value);
  const status = statusValues.includes(one('status') ?? '') ? one('status') : undefined;

  const base = `/app/${app}/${obj.apiName}`;
  const appHref = `/app/${app}`;
  const qs = (patch: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const merged = {
      view: view?.id,
      q: q || undefined,
      pf: one('pf'),
      pid: one('pid'),
      sort: one('sort'),
      dir: one('dir'),
      size: size !== 25 ? String(size) : undefined,
      mode: mode === 'board' ? 'board' : undefined,
      by: one('by'),
      sum: one('sum'),
      page: page > 1 ? String(page) : undefined,
      status,
      ...patch,
    };
    for (const [k, v] of Object.entries(merged)) if (v !== undefined && v !== '') p.set(k, String(v));
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };
  const listOpts = {
    scope: (view?.scope as 'all' | 'mine' | 'recent') || 'all',
    filters: [...viewFilters, ...(status ? [{ field: 'status', operator: 'equals' as const, value: status }] : [])],
    search: q,
    sortField,
    sortDir,
    parentField: visible(one('pf')),
    parentId: one('pid'),
  };
  const cols = columnFields(cu, obj, view?.columns?.length ? view.columns : ['name', 'ownerId', 'updatedAt']);
  // Colours would show what a hidden field holds.
  const formatRules = (view?.formatRules || []).filter((r) => visible(r.when.field));
  const gaps = await sequenceGaps(cu.org.id, obj);
  // Anything narrowing the list besides the search box: a status chip, the list view's own filters, or a parent record.
  const filtered = Boolean(status || one('pid') || viewFilters.length || (view?.scope && view.scope !== 'all'));
  const plainView = views.find((v) => (!v.scope || v.scope === 'all') && !v.filters?.length);
  const clearHref = `${base}?${new URLSearchParams({ ...(plainView ? { view: plainView.id } : {}), ...(mode === 'board' ? { mode: 'board' } : {}) })}`.replace(/\?$/, '');

  return (
    <div className="space-y-4">
      <RememberList listHref={base} href={qs({})} />
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-el text-white phone:hidden">
          <ObjectIcon name={obj.icon} className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-muted">{obj.pluralLabel}</p>
          <ViewPicker views={views.map((v) => ({ id: v.id, name: v.name }))} current={view?.id} baseHref={base} />
        </div>
        <ViewSwitch />
        {/* Phones: New beside the title, the search box below, and none of the desktop's tools. */}
        {access.create && (
          <Link href={`${base}/new`} className="btn-primary ml-auto desk:hidden">
            <Plus className="h-4 w-4" /> New
          </Link>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2 phone:w-full">
          <form method="get" action={base} className="relative phone:w-full" role="search">
            {view && <input type="hidden" name="view" value={view.id} />}
            {mode === 'board' && <input type="hidden" name="mode" value="board" />}
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input name="q" defaultValue={q} aria-label={`Search ${obj.pluralLabel.toLowerCase()}`} placeholder={`Search ${obj.pluralLabel.toLowerCase()}…`} className="field-input pl-9 desk:w-56" type="search" />
          </form>
          {pickable.length > 0 && (
            <div className="inline-flex rounded-md border border-line bg-white p-0.5 phone:hidden" role="group" aria-label="Display as">
              <Link href={qs({ mode: undefined, page: undefined })} aria-current={mode === 'table' ? 'page' : undefined} className={`inline-flex items-center gap-1 rounded px-2 py-1 text-sm ${mode === 'table' ? 'bg-el text-white' : 'text-gray-600 hover:bg-gray-100'}`} title="Table">
                <Table2 className="h-4 w-4" /> Table
              </Link>
              <Link href={qs({ mode: 'board', page: undefined })} aria-current={mode === 'board' ? 'page' : undefined} className={`inline-flex items-center gap-1 rounded px-2 py-1 text-sm ${mode === 'board' ? 'bg-el text-white' : 'text-gray-600 hover:bg-gray-100'}`} title="Board">
                <Columns3 className="h-4 w-4" /> Board
              </Link>
            </div>
          )}
          {obj.apiName === 'Survey' && (
            <Link href={`/app/${app}/surveys`} className="btn-secondary phone:hidden">
              Board & ready-made surveys
            </Link>
          )}
          {view && mode === 'table' && (
            <div className="phone:hidden">
              <ColumnPicker
                objectApi={obj.apiName}
                viewId={view.id}
                columns={cols.map((c) => c.apiName)}
                fields={columnFields(cu, obj, obj.fields.map((f) => f.apiName)).map((f) => ({ apiName: f.apiName, label: f.label, inlineEdit: f.settings.inlineEdit === true }))}
                baseHref={base}
                note={view.ownerId ? 'Changes your own list view.' : hasSystemPermission(cu, 'customizeApplication') ? 'Changes this list view for everyone.' : 'Saved as your own copy of this list view.'}
              />
            </div>
          )}
          <Link href={`${base}/duplicates`} className="btn-secondary phone:hidden" title={`Find ${obj.pluralLabel.toLowerCase()} that look like duplicates`}>
            <Copy className="h-4 w-4" /> Find duplicates
          </Link>
          {access.create && (
            <Link href={`${base}/new`} className="btn-primary phone:hidden">
              <Plus className="h-4 w-4" /> New
            </Link>
          )}
        </div>
        {gaps && (
          <p role="alert" className="phone:hidden flex w-full items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Gap in the {obj.label.toLowerCase()} number sequence: {gaps.count === 1 ? 'number' : `${gaps.count} numbers`} {gaps.missing.join(', ')}
              {gaps.count > gaps.missing.length ? '…' : ''} {gaps.count === 1 ? 'is' : 'are'} missing. GST rules expect consecutive numbers: if a numbered document was
              deleted, record the reason in your books, or cancel documents instead of deleting them.
            </span>
          </p>
        )}
      </div>

      {statusField && statusValues.length > 0 && (
        <nav aria-label={`Filter by ${statusField.label.toLowerCase()}`} className="flex flex-wrap gap-1.5 phone:-mx-4 phone:flex-nowrap phone:overflow-x-auto phone:px-4 phone:[scrollbar-width:none]">
          {[undefined, ...statusValues].map((s) => (
            <Link
              key={s ?? 'all'}
              href={qs({ status: s, page: undefined })}
              aria-current={status === s ? 'page' : undefined}
              className={`shrink-0 rounded-full px-3 py-1 text-xs phone:py-1.5 phone:text-sm ${status === s ? 'bg-el text-white' : 'bg-white text-gray-700 ring-1 ring-line hover:bg-gray-50'}`}
            >
              {s ?? 'All'}
            </Link>
          ))}
        </nav>
      )}

      {mode === 'board' ? (
        <>
          {/* The board is for larger screens: a phone goes to the same records as a list. */}
          <PhoneRedirect to={qs({ mode: undefined, by: undefined, sum: undefined, page: undefined })} />
          <div className="phone:hidden">
            <Board cu={cu} obj={obj} listOpts={listOpts} cols={cols} view={view} formatRules={formatRules} one={one} qs={qs} base={base} appHref={appHref} />
          </div>
        </>
      ) : (
        <Table
          cu={cu}
          obj={obj}
          listOpts={listOpts}
          cols={cols}
          page={page}
          size={size}
          sortField={sortField}
          sortDir={sortDir}
          formatRules={formatRules}
          qs={qs}
          base={base}
          appHref={appHref}
          q={q}
          filtered={filtered}
          clearHref={clearHref}
          canCreate={access.create}
        />
      )}
    </div>
  );
}

type CU = Awaited<ReturnType<typeof requireUser>>;
type ListOpts = Parameters<typeof listRecords>[2];
type Cols = ReturnType<typeof columnFields>;
type View = Awaited<ReturnType<typeof getListViews>>[number] | undefined;
type QS = (patch: Record<string, string | number | undefined>) => string;

async function Table({
  cu,
  obj,
  listOpts,
  cols,
  page,
  size,
  sortField,
  sortDir,
  formatRules,
  qs,
  base,
  appHref,
  q,
  filtered,
  clearHref,
  canCreate,
}: {
  cu: CU;
  obj: ObjectDef;
  listOpts: ListOpts;
  cols: Cols;
  page: number;
  size: number;
  sortField: string;
  sortDir: 'asc' | 'desc';
  formatRules: NonNullable<View>['formatRules'];
  qs: QS;
  base: string;
  appHref: string;
  q: string;
  filtered: boolean;
  clearHref: string;
  canCreate: boolean;
}) {
  const result = await listRecords(cu, obj.apiName, { ...listOpts, page, pageSize: size });
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const columns: GridColumn[] = cols.map((c) => {
    const active = sortField === c.apiName;
    return {
      ...editableField(c),
      // In-line editing is switched on field by field (Settings → the field → Allow in-line editing in lists).
      editable: inlineEditable(cu, obj, c) && c.settings.inlineEdit === true,
      sortHref: UNSORTABLE.includes(c.type) ? undefined : qs({ sort: c.apiName, dir: active && sortDir === 'asc' ? 'desc' : 'asc', page: undefined }),
      sorted: active ? sortDir : undefined,
    };
  });
  const bulkFields = obj.fields.filter((f) => f.apiName !== 'name' && inlineEditable(cu, obj, f)).map(editableField);

  const callFields = columnFields(cu, obj, ['mobile', 'phone']).filter((f) => f.type === 'phone');
  const emptyText = (
    <>
      <Pangolin mood={q || filtered ? 'curious' : 'sleeping'} size={110} className="mb-2" />
      <br />
      {q && filtered
        ? `No ${obj.pluralLabel.toLowerCase()} match “${q}” with these filters.`
        : q
          ? `No ${obj.pluralLabel.toLowerCase()} match “${q}”.`
          : filtered
            ? `No ${obj.pluralLabel.toLowerCase()} match these filters.`
            : `No ${obj.pluralLabel.toLowerCase()} yet.`}
      {(q || filtered) && (
        <>
          {' '}
          <Link href={clearHref} className="font-medium text-el hover:underline">
            Clear filters
          </Link>
        </>
      )}
      {canCreate && !q && !filtered && (
        <>
          {' '}
          <Link href={`${base}/new`} className="font-medium text-el hover:underline">
            Create the first one
          </Link>
          {obj.apiName === 'Survey' && (
            <>
              {' '}or{' '}
              <Link href={`${base.slice(0, base.lastIndexOf('/'))}/surveys`} className="font-medium text-el hover:underline">
                start from a ready-made survey
              </Link>
            </>
          )}
        </>
      )}
    </>
  );

  return (
    <>
      <PhoneList
        recordHref={base}
        fields={cols.map(displayField)}
        rows={result.records.map((r) => ({ id: r.id, values: r.values, refNames: r.refNames, call: callFields.map((f) => String(r.values[f.apiName] ?? '').replace(/[^\d+]/g, '')).find(Boolean) }))}
        emptyText={emptyText}
      />
      <div className="phone:hidden">
        <RecordGrid
          object={obj.apiName}
          objectLabel={obj.label}
          pluralLabel={obj.pluralLabel}
          recordHref={base}
          appHref={appHref}
          columns={columns}
          rows={result.records.map((r) => ({ id: r.id, values: r.values, refNames: r.refNames, canEdit: r.access.edit, canDelete: r.access.delete }))}
          bulkFields={bulkFields}
          formatRules={formatRules}
          emptyText={emptyText}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
        <span className="flex items-center gap-3">
          {result.total.toLocaleString('en-IN')} {result.total === 1 ? obj.label.toLowerCase() : obj.pluralLabel.toLowerCase()}
          <span className="inline-flex items-center gap-1 phone:hidden">
            Rows per page:
            {PAGE_SIZES.map((n) => (
              <Link key={n} href={qs({ size: n === 25 ? undefined : n, page: undefined })} className={`rounded px-1.5 ${n === size ? 'bg-el-tint font-medium text-el-dark' : 'hover:text-ink'}`} aria-current={n === size ? 'true' : undefined}>
                {n}
              </Link>
            ))}
          </span>
        </span>
        {pages > 1 && (
          <div className="flex items-center gap-2">
            {page > 1 && (
              <Link href={qs({ page: page - 1 })} className="btn-secondary">
                Previous
              </Link>
            )}
            <span>
              Page {page} of {pages}
            </span>
            {page < pages && (
              <Link href={qs({ page: page + 1 })} className="btn-secondary">
                Next
              </Link>
            )}
          </div>
        )}
      </div>
    </>
  );
}

async function Board({
  cu,
  obj,
  listOpts,
  cols,
  view,
  formatRules,
  one,
  qs,
  base,
  appHref,
}: {
  cu: CU;
  obj: ObjectDef;
  listOpts: ListOpts;
  cols: Cols;
  view: View;
  formatRules: NonNullable<View>['formatRules'];
  one: (k: string) => string | undefined;
  qs: QS;
  base: string;
  appHref: string;
}) {
  const pickable = boardFields(cu, obj);
  const field =
    pickable.find((f) => f.apiName === one('by')) ||
    pickable.find((f) => f.apiName === view?.kanbanField) ||
    pickable.find((f) => f.apiName === 'stage' || f.apiName === 'status') ||
    pickable[0];
  const numericFields = columnFields(cu, obj, obj.fields.filter((f) => isNumeric(f.type) || ((f.type === 'formula' || f.type === 'rollup') && isNumeric(f.settings.returnType || ''))).map((f) => f.apiName));
  const sumParam = one('sum');
  const sumField =
    sumParam === 'none'
      ? undefined
      : numericFields.find((f) => f.apiName === sumParam) || numericFields.find((f) => f.apiName === view?.kanbanSumField) || (sumParam ? undefined : cols.find((c) => c.type === 'currency'));
  const { records, total, truncated } = await listAllRecords(cu, obj.apiName, listOpts, BOARD_LIMIT);
  const cardFields = cols.filter((c) => c.apiName !== 'name' && c.apiName !== field.apiName).slice(0, 4);

  return (
    <div className="space-y-3">
      <form method="get" action={base} className="flex flex-wrap items-end gap-3 text-sm">
        {view && <input type="hidden" name="view" value={view.id} />}
        <input type="hidden" name="mode" value="board" />
        {one('q') && <input type="hidden" name="q" value={one('q')} />}
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Columns by</span>
          <select name="by" defaultValue={field.apiName} className="field-input !w-52">
            {pickable.map((f) => (
              <option key={f.apiName} value={f.apiName}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Total per column</span>
          <select name="sum" defaultValue={sumField?.apiName || 'none'} className="field-input !w-52">
            <option value="none">Count only</option>
            {numericFields.map((f) => (
              <option key={f.apiName} value={f.apiName}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <button className="btn-secondary">Apply</button>
        <span className="ml-auto text-muted">
          {truncated ? `Showing the first ${BOARD_LIMIT.toLocaleString('en-IN')} of ${total.toLocaleString('en-IN')}` : `${total.toLocaleString('en-IN')} ${total === 1 ? obj.label.toLowerCase() : obj.pluralLabel.toLowerCase()}`}
          {' · '}
          <Link href={qs({ mode: undefined })} className="text-el hover:underline">
            Back to table
          </Link>
        </span>
      </form>
      <KanbanBoard
        object={obj.apiName}
        recordHref={base}
        appHref={appHref}
        field={{ apiName: field.apiName, label: field.label }}
        lanes={(field.settings.values || []).filter((v) => v.isActive !== false).map((v) => ({ value: v.value, label: v.label || v.value, color: v.color }))}
        cards={records.map((r) => ({ id: r.id, values: r.values, refNames: r.refNames, canEdit: r.access.edit && inlineEditable(cu, obj, field) }))}
        cardFields={cardFields.map((f) => ({ ...displayField(f), label: f.label }))}
        sumField={sumField ? { ...displayField(sumField), label: sumField.label } : undefined}
        formatRules={formatRules}
      />
    </div>
  );
}
