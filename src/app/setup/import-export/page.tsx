import Link from 'next/link';
import { Suspense } from 'react';
import { Download, Upload } from 'lucide-react';
import { ImportWizard } from '@/components/import/import-wizard';
import { ExportForm } from '@/components/setup/export-form';
import { ObjectSelect } from '@/components/setup/object-select';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { columnFields } from '@/lib/data/layout-view';
import { listRecords } from '@/lib/data/records';
import { historyKind, importableFields, toImportField } from '@/lib/import/run';
import { pastImports } from '@/lib/import/undo';
import { UndoImport } from '@/components/import/undo-import';
import { describeObject, getRecordTypes } from '@/lib/metadata/describe';
import { listApps, listObjects } from '@/lib/metadata/queries';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Import / Export' };

export default function ImportExportPage(props: PageProps<'/setup/import-export'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <ImportExport {...props} />
    </Suspense>
  );
}

/** One place to bring records in from, or take them out to, Excel and CSV files, for any object. */
async function ImportExport({ searchParams }: PageProps<'/setup/import-export'>) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const cu = await requireSetupAccess();
  const tabs = [
    { key: 'import', label: 'Import', icon: Upload, permission: 'importData' },
    { key: 'export', label: 'Export', icon: Download, permission: 'exportReports' },
  ].filter((t) => hasSystemPermission(cu, t.permission));
  if (!tabs.length) return <p className="card p-8 text-center text-sm text-muted">You don&apos;t have permission to import or export data.</p>;
  const tab = tabs.find((t) => t.key === one('tab'))?.key ?? tabs[0].key;
  const [[app], objs] = await Promise.all([listApps(cu.org.id), listObjects(cu.org.id)]);

  // Objects this user may import into (create or update) or export from (read).
  const usable = objs
    .filter((o) => {
      const a = objectAccess(cu, o.apiName);
      return tab === 'import' ? a.create || a.edit : a.read;
    })
    .map((o) => ({ apiName: o.apiName, label: o.pluralLabel }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const chosen = usable.find((o) => o.apiName === one('object'));
  const obj = chosen ? await describeObject(cu.org.id, chosen.apiName) : null;
  const past = tab === 'import' ? await pastImports(cu) : [];
  const href = (t: string) => `/setup/import-export?${new URLSearchParams({ tab: t, ...(chosen ? { object: chosen.apiName } : {}) })}`;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Import / Export</h1>
        <p className="text-sm text-muted">Bring records in from an Excel or CSV file, or download them, for any object.</p>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <nav className="inline-flex rounded-lg bg-gray-100 p-1" aria-label="Import or export">
          {tabs.map((t) => (
            <Link key={t.key} href={href(t.key)} aria-current={tab === t.key ? 'page' : undefined} className={`inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-sm ${tab === t.key ? 'bg-white font-semibold shadow' : 'text-gray-600 hover:text-gray-900'}`}>
              <t.icon className="h-4 w-4" /> {t.label}
            </Link>
          ))}
        </nav>
        <ObjectSelect tab={tab} objects={usable} value={chosen?.apiName ?? ''} />
      </div>

      {!obj ? (
        <p className="card p-8 text-center text-sm text-muted">
          {usable.length ? `Choose the object to ${tab} above.` : `You don't have access to ${tab} any object.`}
        </p>
      ) : tab === 'import' ? (
        <ImportWizard
          key={obj.apiName}
          object={obj.apiName}
          label={obj.label}
          pluralLabel={obj.pluralLabel}
          listHref={app ? `/app/${app.apiName}/${obj.apiName}` : '/'}
          fields={importableFields(cu, obj).map(toImportField)}
          historyFields={importableFields(cu, obj, true).map(toImportField)}
          history={historyKind(obj.apiName)}
          recordTypes={(await getRecordTypes(cu.org.id, obj.id)).filter((r) => r.isActive).map((r) => r.label)}
          canCreate={objectAccess(cu, obj.apiName).create}
          canEdit={objectAccess(cu, obj.apiName).edit}
        />
      ) : (
        <ExportForm
          key={obj.apiName}
          object={obj.apiName}
          pluralLabel={obj.pluralLabel}
          fields={columnFields(
            cu,
            obj,
            obj.fields.map((f) => f.apiName),
          ).map((f) => ({ apiName: f.apiName, label: f.label }))}
          total={(await listRecords(cu, obj.apiName, { pageSize: 1 })).total}
        />
      )}

      {past.length > 0 && (
        <section className="card p-5 text-sm">
          <h2 className="font-semibold">Recent imports</h2>
          <p className="text-muted">Undoing one moves the records it created to the recycle bin. Records it updated stay as they are.</p>
          <ul className="mt-3 divide-y divide-line">
            {past.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>
                  <b>{p.label}</b>: {p.created.toLocaleString('en-IN')} created
                  <span className="block text-xs text-muted">{[p.fileName, p.by, p.on].filter(Boolean).join(' · ')}</span>
                </span>
                {p.undone ? <span className="text-muted">Undone</span> : <UndoImport importId={p.id} count={p.created} what={p.label.toLowerCase()} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
