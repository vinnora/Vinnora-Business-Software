'use client';

import Link from 'next/link';
import { useMemo, useRef, useState, useTransition } from 'react';
import { AlertTriangle, Check, CheckCircle2, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { parseImportFile, runImportBatch } from '@/lib/import/actions';
import { toCsv } from '@/lib/import/csv';
import { UndoImport } from './undo-import';
import { OWED, RECORD_ID, RECORD_TYPE, type HistoryKind, type ImportField, type ImportMode, type ImportRowResult } from '@/lib/import/types';

const BATCH = 100;
const STEPS = ['Upload file', 'Match columns', 'Options', 'Import'] as const;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

interface Parsed {
  fileName: string;
  headers: string[];
  rows: string[][];
  truncated: boolean;
}

/** Field for each column, by header text: label or api name, ignoring case and punctuation. */
function autoMap(headers: string[], fields: ImportField[], hasRecordTypes: boolean): string[] {
  const byKey = new Map<string, string>();
  for (const f of fields) {
    byKey.set(norm(f.label), f.apiName);
    byKey.set(norm(f.apiName), f.apiName);
  }
  for (const k of ['recordid', 'id', 'vinnoraid']) byKey.set(k, RECORD_ID);
  if (fields.some((f) => f.apiName === OWED)) {
    for (const k of ['outstanding', 'outstandingamount', 'balance', 'balancedue', 'balanceamount', 'pendingamount', 'pending', 'amountdue', 'due']) byKey.set(k, OWED);
    for (const k of ['number', 'invoiceno', 'invoicenumber', 'billno', 'billnumber', 'voucherno', 'refno']) if (!byKey.has(k)) byKey.set(k, 'name');
  }
  if (byKey.has(norm('ownerId'))) for (const k of ['owner', 'ownername', 'owneremail', 'assignedto']) byKey.set(k, 'ownerId');
  if (hasRecordTypes) for (const k of ['recordtype', 'type of record']) byKey.set(norm(k), RECORD_TYPE);
  const used = new Set<string>();
  return headers.map((h) => {
    const t = byKey.get(norm(h.replace(/\*$/, '')));
    if (!t || used.has(t)) return '';
    used.add(t);
    return t;
  });
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ImportWizard({
  object,
  label,
  pluralLabel,
  listHref,
  fields: ownFields,
  historyFields,
  history: historyKind,
  recordTypes,
  canCreate,
  canEdit,
}: {
  object: string;
  label: string;
  pluralLabel: string;
  listHref: string;
  fields: ImportField[];
  /** The fields offered for records of earlier software. */
  historyFields: ImportField[];
  history: HistoryKind;
  recordTypes: string[];
  canCreate: boolean;
  canEdit: boolean;
}) {
  const [step, setStep] = useState(0);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [mapping, setMapping] = useState<string[]>([]);
  const [mode, setMode] = useState<ImportMode>(canCreate ? 'create' : 'update');
  const [matchBy, setMatchBy] = useState('');
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsing, startParse] = useTransition();
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [results, setResults] = useState<ImportRowResult[]>([]);
  const [finished, setFinished] = useState(false);
  const [history, setHistory] = useState(false);
  const [trial, setTrial] = useState(false);
  const [importId, setImportId] = useState<string | undefined>();
  const fields = history ? historyFields : ownFields;
  const cancelled = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const fieldByApi = useMemo(() => new Map(fields.map((f) => [f.apiName, f])), [fields]);
  const targets = useMemo(
    () => [
      { value: RECORD_ID, label: 'Record ID (to find existing records)' },
      ...(recordTypes.length ? [{ value: RECORD_TYPE, label: 'Record Type (new records only)' }] : []),
      ...[...fields].sort((a, b) => (a.apiName === 'name' ? -1 : b.apiName === 'name' ? 1 : a.label.localeCompare(b.label))).map((f) => ({ value: f.apiName, label: `${f.label}${f.required ? ' *' : ''}` })),
    ],
    [fields, recordTypes.length],
  );
  const labelOf = (t: string) => targets.find((x) => x.value === t)?.label.replace(/ \*$/, '') ?? t;

  // Ways to find existing records: Record ID, the name, or a unique field, when mapped.
  const matchOptions = useMemo(() => {
    const opts: { value: string; label: string }[] = [];
    if (mapping.includes(RECORD_ID)) opts.push({ value: RECORD_ID, label: 'Record ID' });
    if (mapping.includes('name') && fieldByApi.has('name')) opts.push({ value: 'name', label: fieldByApi.get('name')!.label });
    for (const f of fields) if (f.unique && mapping.includes(f.apiName)) opts.push({ value: f.apiName, label: f.label });
    return opts;
  }, [mapping, fields, fieldByApi]);
  const effectiveMatch = matchOptions.some((o) => o.value === matchBy) ? matchBy : (matchOptions[0]?.value ?? '');

  const missingRequired = fields.filter((f) => f.required && !mapping.includes(f.apiName));

  function chooseFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    const fd = new FormData();
    fd.set('object', object);
    fd.set('file', file);
    startParse(async () => {
      const r = await parseImportFile(fd);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setParsed(r);
      setMapping(autoMap(r.headers, fields, recordTypes.length > 0));
      setStep(1);
    });
  }

  function setTarget(col: number, target: string) {
    // A field takes one column: choosing it here frees it elsewhere.
    setMapping((m) => m.map((t, i) => (i === col ? target : target && t === target ? '' : t)));
  }

  function setFrom(earlier: boolean) {
    setHistory(earlier);
    if (earlier) setMode('create');
    if (parsed) setMapping(autoMap(parsed.headers, earlier ? historyFields : ownFields, recordTypes.length > 0));
  }

  async function run(dryRun = false) {
    if (!parsed) return;
    setTrial(dryRun);
    setImportId(undefined);
    let importing: string | undefined;
    setRunning(true);
    setFinished(false);
    setResults([]);
    setDone(0);
    setError(null);
    cancelled.current = false;
    setStep(3);
    const all: ImportRowResult[] = [];
    for (let start = 0; start < parsed.rows.length; start += BATCH) {
      if (cancelled.current) break;
      const batch = parsed.rows.slice(start, start + BATCH);
      try {
        const r = await runImportBatch(object, mapping, batch, start + 2, { mode, matchBy: effectiveMatch, allowDuplicates, history, dryRun, importId: importing, fileName: parsed.fileName });
        if (!r.ok) {
          setError(r.error);
          break;
        }
        all.push(...r.results);
        importing = r.importId;
        setImportId(r.importId);
      } catch {
        setError(dryRun ? 'The connection was interrupted. Nothing was saved.' : 'The connection was interrupted. Rows imported so far are saved; download the errors to see what is left.');
        break;
      }
      setResults([...all]);
      setDone(Math.min(parsed.rows.length, start + batch.length));
    }
    setRunning(false);
    setFinished(true);
  }

  function downloadTemplate() {
    const cols = [...(recordTypes.length ? ['Record Type'] : []), ...[...fields].sort((a, b) => (a.apiName === 'name' ? -1 : b.apiName === 'name' ? 1 : 0)).map((f) => f.label)];
    download(`${pluralLabel}-import-template.csv`, toCsv([cols]));
  }

  function downloadErrors() {
    if (!parsed) return;
    const failed = results.filter((r) => r.status === 'failed');
    const rows = failed.map((r) => [...(parsed.rows[r.row - 2] || []), r.error || '']);
    const notRun = parsed.rows.slice(results.length).map((r) => [...r, 'Not imported (the import stopped)']);
    download(`${pluralLabel}-import-errors.csv`, toCsv([[...parsed.headers, 'Error'], ...rows, ...notRun]));
  }

  const created = results.filter((r) => r.status === 'created').length;
  const updated = results.filter((r) => r.status === 'updated').length;
  const failed = results.filter((r) => r.status === 'failed');
  const total = parsed?.rows.length ?? 0;

  return (
    <div className="space-y-4">
      <ol className="flex flex-wrap gap-2 text-sm" aria-label="Import steps">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? 'step' : undefined} className={`flex items-center gap-2 rounded-full border px-3 py-1 ${i === step ? 'border-[var(--el-primary)] bg-el-tint font-medium text-el-dark' : i < step ? 'border-line text-ink' : 'border-line text-muted'}`}>
            <span className={`grid h-5 w-5 place-items-center rounded-full text-xs ${i < step ? 'bg-el text-white' : i === step ? 'bg-el text-white' : 'bg-gray-100 text-gray-500'}`}>{i < step ? <Check className="h-3 w-3" /> : i + 1}</span>
            {s}
          </li>
        ))}
      </ol>

      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}

      {step === 0 && (
        <section className="card space-y-4 p-6">
          <div
            className={`grid place-items-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition ${dragging ? 'border-[var(--el-primary)] bg-el-tint' : 'border-line'}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              chooseFile(e.dataTransfer.files[0]);
            }}
          >
            <FileSpreadsheet className="h-10 w-10 text-el" />
            <p className="mt-3 font-medium">Drop an Excel or CSV file here</p>
            <p className="text-sm text-muted">.xlsx or .csv, up to 10 MB and 10,000 rows. The first row must hold the column names.</p>
            <input ref={fileInput} type="file" accept=".csv,.xlsx,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={(e) => chooseFile(e.target.files?.[0])} aria-label="Choose a file to import" />
            <button type="button" className="btn-primary mt-4" disabled={parsing} onClick={() => fileInput.current?.click()}>
              <Upload className="h-4 w-4" /> {parsing ? 'Reading file…' : 'Choose file'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
            <button type="button" className="btn-secondary" onClick={downloadTemplate}>
              <Download className="h-4 w-4" /> Download a template
            </button>
            <span>
              Tip: to update existing {pluralLabel.toLowerCase()}, export them first; the export includes a Record ID column.
            </span>
          </div>
        </section>
      )}

      {step === 1 && parsed && (
        <section className="card overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
            <FileSpreadsheet className="h-4 w-4 text-el" />
            <span className="font-medium">{parsed.fileName}</span>
            <span className="text-sm text-muted">
              {parsed.rows.length.toLocaleString('en-IN')} rows · {parsed.headers.length} columns
            </span>
            {parsed.truncated && <span className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-700">Only the first 10,000 rows will be imported</span>}
          </div>
          {historyKind && canCreate && (
            <label className="flex items-start gap-2 border-b border-line px-5 py-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--el-primary)]" checked={history} onChange={(e) => setFrom(e.target.checked)} />
              <span>
                These are from my earlier software
                <span className="block text-xs text-muted">
                  {historyKind === 'owed'
                    ? 'Keeps their numbers and dates and brings over only what is still unpaid. They are not posted to the ledgers or reported for GST again: enter their total in your opening balances.'
                    : 'Keeps their own numbers, and sends no messages and runs no automations for them.'}
                </span>
              </span>
            </label>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-gray-50/80 text-left text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th scope="col" className="px-4 py-2 font-semibold">Column in file</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Sample values</th>
                  <th scope="col" className="px-4 py-2 font-semibold">Import into</th>
                </tr>
              </thead>
              <tbody>
                {parsed.headers.map((h, i) => {
                  const samples = parsed.rows
                    .map((r) => r[i])
                    .filter((v) => v && v.trim())
                    .slice(0, 3);
                  return (
                    <tr key={i} className="border-b border-line last:border-0">
                      <td className="px-4 py-2 font-medium">{h}</td>
                      <td className="max-w-xs px-4 py-2 text-muted">
                        <span className="line-clamp-2">{samples.length ? samples.join(' · ') : <em>empty</em>}</span>
                      </td>
                      <td className="px-4 py-2">
                        <select className="field-input !w-72" value={mapping[i] || ''} onChange={(e) => setTarget(i, e.target.value)} aria-label={`Import column ${h} into`}>
                          <option value="">— Don&apos;t import —</option>
                          {targets.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="space-y-2 border-t border-line px-5 py-3">
            {missingRequired.length > 0 && canCreate && (
              <p className="flex items-start gap-2 text-sm text-amber-700">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                Required for new records and not matched: {missingRequired.map((f) => f.label).join(', ')}. New rows without them will fail.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary" onClick={() => setStep(0)}>
                Back
              </button>
              <button type="button" className="btn-primary" disabled={!mapping.some((m) => m && m !== RECORD_ID)} onClick={() => setStep(2)}>
                Next
              </button>
            </div>
          </div>
        </section>
      )}

      {step === 2 && parsed && (
        <section className="card space-y-5 p-5">
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-semibold">What should the import do?</legend>
            {(
              [
                ['create', `Create new ${pluralLabel.toLowerCase()}`, 'Every row becomes a new record.', canCreate],
                ['update', `Update existing ${pluralLabel.toLowerCase()}`, 'Rows that match no record are reported, not added.', canEdit && !history],
                ['upsert', 'Update existing, create the rest', 'Matching rows update the record; other rows become new records.', canCreate && canEdit && !history],
              ] as const
            ).map(([v, l, d, ok]) => (
              <label key={v} className={`flex items-start gap-3 rounded-lg border px-3 py-2 ${mode === v ? 'border-[var(--el-primary)] bg-el-tint/50' : 'border-line'} ${ok ? 'cursor-pointer' : 'opacity-50'}`}>
                <input type="radio" name="mode" className="mt-1 accent-[var(--el-primary)]" checked={mode === v} disabled={!ok} onChange={() => setMode(v)} />
                <span>
                  <span className="block text-sm font-medium">{l}</span>
                  <span className="block text-xs text-muted">{d}</span>
                </span>
              </label>
            ))}
          </fieldset>

          {mode !== 'create' && (
            <label className="block">
              <span className="mb-1 block text-sm font-semibold">Find existing {pluralLabel.toLowerCase()} by</span>
              {matchOptions.length ? (
                <select className="field-input !w-72" value={effectiveMatch} onChange={(e) => setMatchBy(e.target.value)}>
                  {matchOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-sm text-red-700">Match a column to Record ID, {fieldByApi.get('name')?.label ?? 'the name'} or a unique field first.</p>
              )}
              <span className="mt-1 block text-xs text-muted">Blank cells never clear existing values.</span>
            </label>
          )}

          {mode !== 'update' && !history && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--el-primary)]" checked={allowDuplicates} onChange={(e) => setAllowDuplicates(e.target.checked)} />
              <span>
                Create even if a possible duplicate exists
                <span className="block text-xs text-muted">Duplicate rules that block saving still apply.</span>
              </span>
            </label>
          )}

          <div className="rounded-lg bg-gray-50 px-4 py-3 text-sm">
            {parsed.rows.length.toLocaleString('en-IN')} rows · columns imported: {mapping.filter(Boolean).map(labelOf).join(', ')}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => setStep(1)}>
              Back
            </button>
            <button type="button" className="btn-secondary" disabled={mode !== 'create' && !matchOptions.length} onClick={() => run(true)}>
              Check first
            </button>
            <button type="button" className="btn-primary" disabled={mode !== 'create' && !matchOptions.length} onClick={() => run()}>
              Import {parsed.rows.length.toLocaleString('en-IN')} rows
            </button>
          </div>
        </section>
      )}

      {step === 3 && parsed && (
        <section className="card space-y-4 p-5">
          <div>
            <div className="mb-1 flex justify-between text-sm">
              <span className="font-medium">{trial ? (running ? 'Checking…' : finished && !error ? 'Check finished. Nothing has been saved.' : 'Check stopped. Nothing has been saved.') : running ? 'Importing…' : finished && !error ? 'Import finished' : 'Import stopped'}</span>
              <span className="tabular-nums text-muted">
                {done.toLocaleString('en-IN')} of {total.toLocaleString('en-IN')}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-gray-100" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
              <div className="h-full bg-el transition-all" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
            </div>
          </div>

          <dl className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-lg bg-emerald-50 px-3 py-3">
              <dt className="text-xs text-emerald-700">{trial ? 'Would be created' : 'Created'}</dt>
              <dd className="text-2xl font-semibold tabular-nums text-emerald-800">{created.toLocaleString('en-IN')}</dd>
            </div>
            <div className="rounded-lg bg-blue-50 px-3 py-3">
              <dt className="text-xs text-blue-700">{trial ? 'Would be updated' : 'Updated'}</dt>
              <dd className="text-2xl font-semibold tabular-nums text-blue-800">{updated.toLocaleString('en-IN')}</dd>
            </div>
            <div className="rounded-lg bg-red-50 px-3 py-3">
              <dt className="text-xs text-red-700">{trial ? 'Would fail' : 'Failed'}</dt>
              <dd className="text-2xl font-semibold tabular-nums text-red-800">{failed.length.toLocaleString('en-IN')}</dd>
            </div>
          </dl>

          {failed.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-line">
              <div className="max-h-80 overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 border-b border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-semibold">Row</th>
                      <th scope="col" className="px-3 py-2 font-semibold">{parsed.headers[0]}</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Problem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {failed.slice(0, 500).map((r) => (
                      <tr key={r.row} className="border-b border-line last:border-0">
                        <td className="px-3 py-1.5 tabular-nums text-muted">{r.row}</td>
                        <td className="max-w-[12rem] truncate px-3 py-1.5">{parsed.rows[r.row - 2]?.[0]}</td>
                        <td className="px-3 py-1.5 text-red-700">{r.error}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {failed.length > 500 && <p className="border-t border-line px-3 py-2 text-xs text-muted">Showing the first 500. Download the errors for the full list.</p>}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {running ? (
              <button type="button" className="btn-secondary" onClick={() => (cancelled.current = true)}>
                <X className="h-4 w-4" /> Stop after this batch
              </button>
            ) : (
              <>
                {trial ? (
                  <>
                    <button type="button" className="btn-primary" disabled={!created && !updated} onClick={() => run()}>
                      Import {total.toLocaleString('en-IN')} rows now
                    </button>
                    <button type="button" className="btn-secondary" onClick={() => setStep(1)}>
                      Back
                    </button>
                  </>
                ) : (
                  <Link href={listHref} className="btn-primary">
                    <CheckCircle2 className="h-4 w-4" /> View {pluralLabel}
                  </Link>
                )}
                {(failed.length > 0 || results.length < total) && (
                  <button type="button" className="btn-secondary" onClick={downloadErrors}>
                    <Download className="h-4 w-4" /> Download errors as CSV
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setParsed(null);
                    setResults([]);
                    setFinished(false);
                    setError(null);
                    setStep(0);
                  }}
                >
                  Import another file
                </button>
              </>
            )}
          </div>
          {!running && !trial && importId && created > 0 && <UndoImport key={importId} importId={importId} count={created} what={pluralLabel.toLowerCase()} />}
          {!running && !trial && failed.length > 0 && <p className="text-xs text-muted">Fix the rows in the downloaded file (it keeps your columns and adds an Error column) and import it again. Each {label.toLowerCase()} that was created is already saved.</p>}
        </section>
      )}
    </div>
  );
}
